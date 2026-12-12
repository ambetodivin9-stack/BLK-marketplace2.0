const express = require('express');
const cors = require('cors');
const admin = require('firebase-admin');
const axios = require('axios');
const FormData = require('form-data');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
let compression = null;
try { compression = require('compression'); } catch (e) { console.warn('Module compression absent (facultatif).'); }
let webpush = null;
try { webpush = require('web-push'); } catch (e) { console.warn('Module web-push absent : les notifications push sont désactivées (ajoute "web-push" dans package.json).'); }

const app = express();
const PORT = process.env.PORT || 10000;

// Render est derrière un proxy : sans ça, tous les utilisateurs partagent la même limite de requêtes.
app.set('trust proxy', 1);

// ==================== CORS ====================
const DEFAULT_ORIGINS = ['https://blk-marketplace2-0.vercel.app', 'https://blk-marketplace20.vercel.app'];
const envOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
const allowedOrigins = envOrigins.length > 0 ? envOrigins : DEFAULT_ORIGINS;
app.use(cors({ origin: allowedOrigins }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  if (req.method !== 'GET' || /^\/api\/(wallet|orders|auth|users)/.test(req.path)) res.setHeader('Cache-Control', 'no-store');
  next();
});
if (compression) app.use(compression());
app.use(express.json({ limit: '10mb', verify: (req, res, buf) => { req.rawBody = buf; } }));

// Mémoire de la liste des articles (évite de relire toute la base à chaque ouverture de l'app)
let articlesCache = { at: 0, data: null };
function invalidateArticlesCache() { articlesCache = { at: 0, data: null }; }

// ==================== FICHIERS STATIQUES (PWA) ====================
// Sert public/index.html, public/manifest.json, public/sw.js, les icônes, etc.
app.use(express.static(path.join(__dirname, 'public')));

// ==================== RATE LIMITING ====================
// Sur les réseaux mobiles, beaucoup de personnes partagent la même adresse IP :
// on compte donc par compte (e-mail / jeton) et non par IP seule.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  skipSuccessfulRequests: true, // seules les connexions ratées comptent
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => 'auth:' + String((req.body && req.body.email) || '').trim().toLowerCase() + '|' + req.ip,
  message: { success: false, message: 'Trop de tentatives, réessaie dans quelques minutes.' }
});
const globalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.headers.authorization ? 'tok:' + String(req.headers.authorization).slice(-48) : 'ip:' + req.ip,
  message: { success: false, message: 'Trop de requêtes, ralentis un peu.' }
});
app.use(globalLimiter);

// ==================== RELANCES, NOUVEAUTÉS ET NOTIFICATIONS DE COMMANDES ====================
require('./engagement')(app, { getDb: () => db, isReady: () => firebaseReady, push: (uid, p) => sendPushToUser(uid, p) });

let db = null;
let firebaseReady = false;

try {
  let serviceAccount = null;
  const secretPath = '/etc/secrets/firebase-key.json';
  if (fs.existsSync(secretPath)) {
    serviceAccount = JSON.parse(fs.readFileSync(secretPath, 'utf8'));
  } else if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  }
  if (serviceAccount) {
    admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
    db = admin.firestore();
    firebaseReady = true;
    console.log('Firebase connecte avec succes !');
  } else {
    console.warn('Aucune cle Firebase trouvee. Mode SIMULATION.');
  }
} catch (error) {
  console.error('Erreur Firebase:', error.message);
}

// Accepte les deux noms de variable (IMG_BB_KEY ou IMGBB_API_KEY)
const IMG_BB_KEY = process.env.IMG_BB_KEY || process.env.IMGBB_API_KEY;
if (!IMG_BB_KEY) {
  console.warn('ATTENTION: IMG_BB_KEY n\'est pas définie dans les variables d\'environnement Render. Les uploads de photos échoueront tant que ce n\'est pas corrigé.');
}
const YABETOO_SECRET = process.env.YABETOO_SECRET_KEY || '';
const YABETOO_API_BASE = 'https://pay.api.yabetoopay.com/v1';

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.error('ERREUR FATALE: la variable d\'environnement JWT_SECRET n\'est pas définie. Configure-la dans Render (Environment) avec une longue chaîne aléatoire, puis redéploie.');
  process.exit(1);
}

const COMMISSION_BUYER = 0.03;
const COMMISSION_SELLER = 0.03;
const ORDER_DELAY_MS = 6 * 60 * 60 * 1000;
let AgoraToken = null;
try { AgoraToken = require('agora-token'); } catch (e) { console.warn('[live] module agora-token non installé : jeton de secours utilisé'); }
const ALLOWED_CATEGORIES = ['perruques', 'robes', 'hauts', 'bas', 'chaussures', 'sacs', 'bijoux', 'cosmetiques', 'accessoires'];
const ALLOWED_GENDERS = ['homme', 'femme', 'enfant', 'unisexe'];
const MAX_TITLE_LEN = 100;
const MAX_DESCRIPTION_LEN = 2000;

// ==================== ADMIN ====================
// Numéro qui reçoit automatiquement les commissions (buyer + seller) dès qu'une
// commande est confirmée par l'acheteur.
const ADMIN_PHONE = '065139495';
const ADMIN_USER_ID = 'admin';
const AUTO_WITHDRAW_INTERVAL_MS = 60 * 60 * 1000;

function parseAmount(value) {
  const amount = Number(value);
  if (!Number.isInteger(amount) || amount <= 0) throw new Error('AMOUNT_INVALID');
  return amount;
}

function formatPhoneForYabetoo(phone) {
  // Numéros du Congo-Brazzaville : 9 chiffres avec le 0 initial (ex. 06 513 9495 -> +242065139495).
  let digits = String(phone).replace(/\D/g, '');
  let rest = digits.startsWith('242') ? digits.slice(3) : digits;
  if (rest.length === 8) rest = '0' + rest;
  return '+242' + rest;
}

function sendServerError(res, context, error) {
  console.error(`[${context}]`, error.message, error.response?.data || '');
  return res.status(500).json({ success: false, message: "Une erreur est survenue. Réessaie dans un instant." });
}

// ==================== SESSION UNIQUE (un seul appareil par compte) ====================
// À chaque connexion on génère un identifiant de session (sid) stocké sur l'utilisateur
// et placé dans le token. Si quelqu'un se reconnecte ailleurs, l'ancien token est refusé.
const sessionCache = new Map();

async function newSession(userId) {
  const sid = crypto.randomBytes(16).toString('hex');
  await db.collection('users').doc(userId).set({ sessionId: sid }, { merge: true });
  sessionCache.set(userId, { sid, ts: Date.now() });
  return sid;
}

async function getCurrentSid(userId) {
  const cached = sessionCache.get(userId);
  if (cached && Date.now() - cached.ts < 30000) return cached.sid;
  const doc = await db.collection('users').doc(userId).get();
  const sid = doc.exists ? (doc.data().sessionId || null) : null;
  sessionCache.set(userId, { sid, ts: Date.now() });
  return sid;
}

async function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, message: 'Non authentifié' });
  }
  const token = authHeader.split(' ')[1];
  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
  } catch (err) {
    return res.status(401).json({ success: false, message: 'Token invalide ou expiré' });
  }
  try {
    if (firebaseReady) {
      const current = await getCurrentSid(decoded.userId);
      if (current && decoded.sid !== current) {
        return res.status(401).json({ success: false, code: 'SESSION_REPLACED', message: 'Ton compte a été ouvert sur un autre appareil.' });
      }
    }
    req.userId = decoded.userId;
    req.userEmail = decoded.email;
    next();
  } catch (err) {
    return sendServerError(res, 'authenticate', err);
  }
}

function optionalAuthenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split(' ')[1];
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      req.userId = decoded.userId;
      req.userEmail = decoded.email;
    } catch (err) { /* token invalide -> on continue sans identité */ }
  }
  next();
}

async function ensureAdminDocument() {
  if (!firebaseReady) return;
  const adminRef = db.collection('users').doc(ADMIN_USER_ID);
  const adminDoc = await adminRef.get();
  if (!adminDoc.exists) {
    await adminRef.set({
      name: 'Administrateur BLK',
      email: 'admin@blk.com',
      phone: ADMIN_PHONE,
      walletBalance: 0,
      photo: '',
      flames: 0,
      blockedUsers: [],
      online: false,
      createdAt: new Date()
    });
    console.log('Document admin créé');
  } else if (adminDoc.data().phone !== ADMIN_PHONE) {
    // Si le numéro admin a changé dans le code, on met à jour le document existant.
    await adminRef.update({ phone: ADMIN_PHONE });
    console.log('Numéro admin mis à jour vers ' + ADMIN_PHONE);
  }
}

// ==================== ROUTES DE BASE ====================
app.get('/api/status', (req, res) => {
  res.json({
    status: 'OK', message: 'BLK Marketplace API', mode: firebaseReady ? '100% REEL' : 'SIMULATION',
    services: { firebase: firebaseReady, imgbb: !!IMG_BB_KEY, cloudinary: cloudinaryOn(), yabetoo: !!YABETOO_SECRET, agora: !!(process.env.AGORA_APP_ID && process.env.AGORA_APP_CERTIFICATE), agoraModule: !!AgoraToken }
  });
});
app.get('/ping', (req, res) => res.send('pong'));
app.get('/api/categories', (req, res) => res.json({ success: true, data: ALLOWED_CATEGORIES }));

// ==================== AUTH ====================
const cleanLoc = (v) => String(v || '').trim().slice(0, 60);
app.post('/api/auth/register', authLimiter, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  if (process.env.GOOGLE_CLIENT_ID && process.env.ALLOW_PASSWORD_SIGNUP !== '1') return res.status(403).json({ success: false, message: 'Pour créer un compte, utilise « Continuer avec Google » (adresse Gmail).' });
  try {
    const { password, name, phone } = req.body;
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!email || !password || !name || !phone) return res.status(400).json({ success: false, message: 'Champs requis' });
    if (String(password).length < 8) return res.status(400).json({ success: false, message: 'Le mot de passe doit contenir au moins 8 caractères' });
    const usersRef = db.collection('users');
    const existing = await usersRef.where('email', '==', email).get();
    if (!existing.empty) return res.status(409).json({ success: false, message: 'Email déjà utilisé' });
    const hashedPassword = await bcrypt.hash(password, 10);
    const userRef = usersRef.doc();
    await userRef.set({
      name, email, password: hashedPassword,
      phone, photo: '', walletBalance: 0, flames: 0,
      country: cleanLoc(req.body.country), city: cleanLoc(req.body.city),
      blockedUsers: [], online: true, createdAt: new Date()
    });
    const regPin = String(req.body.pin || '');
    if (/^\d{6}$/.test(regPin) && !isWeakPin(regPin)) await userRef.update({ pinHash: await bcrypt.hash(regPin + ':' + userRef.id, 10) });
    const sid = await newSession(userRef.id);
    const token = jwt.sign({ userId: userRef.id, email, sid }, JWT_SECRET, { expiresIn: '30d' });
    res.json({ success: true, token, userId: userRef.id, user: { id: userRef.id, name, email, phone, country: cleanLoc(req.body.country), city: cleanLoc(req.body.city) } });
  } catch (error) {
    sendServerError(res, 'auth/register', error);
  }
});

// ==================== CODE SECRET (PIN à 6 chiffres) ====================
const PIN_MAX_TRIES = 5;
const PIN_LOCK_MS = 15 * 60 * 1000;
async function verifyUserPin(userRef, userData, pin) {
  const lockedUntil = Number(userData.pinLockedUntil || 0);
  if (lockedUntil > Date.now()) return { ok: false, locked: true, minutes: Math.ceil((lockedUntil - Date.now()) / 60000) };
  if (!/^\d{6}$/.test(String(pin || ''))) return { ok: false, missing: true };
  const ok = await bcrypt.compare(String(pin) + ':' + userRef.id, userData.pinHash);
  if (ok) { if (userData.pinAttempts) await userRef.update({ pinAttempts: 0 }); return { ok: true }; }
  const attempts = (userData.pinAttempts || 0) + 1;
  if (attempts >= PIN_MAX_TRIES) { await userRef.update({ pinAttempts: 0, pinLockedUntil: Date.now() + PIN_LOCK_MS }); return { ok: false, locked: true, minutes: 15 }; }
  await userRef.update({ pinAttempts: attempts });
  return { ok: false, left: PIN_MAX_TRIES - attempts };
}
function pinFailure(res, r) {
  return res.status(r.locked ? 423 : 403).json({ success: false, needPin: true,
    message: r.locked ? `Trop d'erreurs. Réessaie dans ${r.minutes} min.` : (r.missing ? 'Entre ton code secret à 6 chiffres' : `Code secret incorrect (${r.left} essai(s) restant(s))`) });
}
function isWeakPin(pin) { return /^(\d)\1{5}$/.test(pin) || '01234567890123'.includes(pin) || '98765432109876'.includes(pin); }

app.post('/api/auth/login', authLimiter, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const rawEmail = String(req.body.email || '').trim();
    const password = req.body.password;
    const email = rawEmail.toLowerCase();
    if (!email || !password) return res.status(400).json({ success: false, message: 'Email et mot de passe requis' });
    // Les téléphones mettent parfois une majuscule au début : on essaie les variantes
    const candidates = [email, rawEmail, email.charAt(0).toUpperCase() + email.slice(1)].filter((v, i, arr) => v && arr.indexOf(v) === i);
    let snapshot = null;
    for (const c of candidates) {
      snapshot = await db.collection('users').where('email', '==', c).limit(1).get();
      if (!snapshot.empty) break;
    }
    if (!snapshot || snapshot.empty) return res.status(401).json({ success: false, message: 'Identifiants invalides' });
    const userDoc = snapshot.docs[0];
    const userData = userDoc.data();
    if (!userData.password || userData.deleted) return res.status(401).json({ success: false, message: 'Identifiants invalides' });
    const valid = await bcrypt.compare(password, userData.password);
    if (!valid) return res.status(401).json({ success: false, message: 'Identifiants invalides' });
    if (userData.pinHash) {
      const r = await verifyUserPin(userDoc.ref, userData, req.body.pin);
      if (!r.ok) return pinFailure(res, r);
    }
    const sid = await newSession(userDoc.id);
    const token = jwt.sign({ userId: userDoc.id, email, sid }, JWT_SECRET, { expiresIn: '30d' });
    res.json({ success: true, needsPinSetup: !userData.pinHash, token, userId: userDoc.id, user: { id: userDoc.id, name: userData.name, email: userData.email, phone: userData.phone || '', photo: userData.photo || '', country: userData.country || '', city: userData.city || '' } });
  } catch (error) {
    sendServerError(res, 'auth/login', error);
  }
});

app.post('/api/auth/pin/set', authLimiter, authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Service indisponible' });
  try {
    const pin = String(req.body.pin || '');
    if (!/^\d{6}$/.test(pin)) return res.status(400).json({ success: false, message: 'Le code secret doit contenir 6 chiffres.' });
    if (isWeakPin(pin)) return res.status(400).json({ success: false, message: 'Code trop simple (ex: 123456 ou 000000). Choisis-en un autre.' });
    const ref = db.collection('users').doc(req.userId);
    const snap = await ref.get(); const d = snap.data() || {};
    if (d.pinHash) {
      const r = await verifyUserPin(ref, d, req.body.currentPin);
      if (!r.ok) return pinFailure(res, r);
    }
    await ref.update({ pinHash: await bcrypt.hash(pin + ':' + req.userId, 10), pinAttempts: 0, pinLockedUntil: 0 });
    res.json({ success: true });
  } catch (error) { sendServerError(res, 'auth/pin/set', error); }
});

// ==================== CONNEXION / INSCRIPTION AVEC GOOGLE (Gmail uniquement) ====================
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
let googleCerts = { keys: null, at: 0 };
async function getGoogleKeys() {
  if (googleCerts.keys && Date.now() - googleCerts.at < 3600000) return googleCerts.keys;
  const r = await axios.get('https://www.googleapis.com/oauth2/v3/certs', { timeout: 10000 });
  googleCerts = { keys: r.data.keys || [], at: Date.now() };
  return googleCerts.keys;
}
function b64urlToBuf(x) { return Buffer.from(String(x).replace(/-/g, '+').replace(/_/g, '/'), 'base64'); }
// Vérifie la signature RS256 de Google, l'audience (ton Client ID), l'émetteur, l'expiration et l'e-mail confirmé.
async function verifyGoogleCredential(credential) {
  if (!GOOGLE_CLIENT_ID) throw new Error('GOOGLE_NON_CONFIGURE');
  const parts = String(credential || '').split('.');
  if (parts.length !== 3) throw new Error('JETON_INVALIDE');
  const header = JSON.parse(b64urlToBuf(parts[0]).toString());
  const payload = JSON.parse(b64urlToBuf(parts[1]).toString());
  if (header.alg !== 'RS256') throw new Error('JETON_INVALIDE');
  const keys = await getGoogleKeys();
  const jwk = keys.find(k => k.kid === header.kid);
  if (!jwk) throw new Error('JETON_INVALIDE');
  const pub = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  if (!crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), pub, b64urlToBuf(parts[2]))) throw new Error('JETON_INVALIDE');
  if (payload.aud !== GOOGLE_CLIENT_ID) throw new Error('JETON_INVALIDE');
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss)) throw new Error('JETON_INVALIDE');
  if (!payload.exp || payload.exp * 1000 < Date.now()) throw new Error('JETON_EXPIRE');
  if (payload.email_verified !== true && payload.email_verified !== 'true') throw new Error('EMAIL_NON_VERIFIE');
  const email = String(payload.email || '').trim().toLowerCase();
  if (!/@(gmail|googlemail)\.com$/.test(email)) throw new Error('GMAIL_SEULEMENT');
  return { email, name: payload.name || email.split('@')[0], picture: payload.picture || '', sub: payload.sub };
}
function googleError(res, e) {
  const m = e && e.message;
  if (m === 'GOOGLE_NON_CONFIGURE') return res.status(503).json({ success: false, message: 'Connexion Google pas encore configurée.' });
  if (m === 'GMAIL_SEULEMENT') return res.status(403).json({ success: false, message: 'Utilise une adresse Gmail (@gmail.com).' });
  if (m === 'JETON_EXPIRE') return res.status(400).json({ success: false, message: 'Connexion expirée, recommence.' });
  if (m === 'JETON_INVALIDE' || m === 'EMAIL_NON_VERIFIE') return res.status(400).json({ success: false, message: 'Connexion Google refusée, réessaie.' });
  return sendServerError(res, 'auth/google', e);
}
app.get('/api/auth/config', (req, res) => res.json({ googleClientId: GOOGLE_CLIENT_ID }));
app.post('/api/auth/google', authLimiter, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Service indisponible' });
  try {
    const g = await verifyGoogleCredential(req.body.credential);
    const snap = await db.collection('users').where('email', '==', g.email).limit(1).get();
    if (snap.empty) return res.json({ success: false, needSignup: true, email: g.email, name: g.name, picture: g.picture });
    const userDoc = snap.docs[0]; const u = userDoc.data();
    if (u.deleted) return res.status(403).json({ success: false, message: 'Compte introuvable.' });
    if (u.pinHash) { const r = await verifyUserPin(userDoc.ref, u, req.body.pin); if (!r.ok) return pinFailure(res, r); }
    const sid = await newSession(userDoc.id);
    const token = jwt.sign({ userId: userDoc.id, email: g.email, sid }, JWT_SECRET, { expiresIn: '30d' });
    res.json({ success: true, needsPinSetup: !u.pinHash, token, userId: userDoc.id, user: { id: userDoc.id, name: u.name, email: u.email, phone: u.phone || '', photo: u.photo || '', country: u.country || '', city: u.city || '' } });
  } catch (e) { googleError(res, e); }
});
app.post('/api/auth/google/register', authLimiter, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Service indisponible' });
  try {
    const g = await verifyGoogleCredential(req.body.credential);
    const phone = String(req.body.phone || '').replace(/[^\d+ ]/g, '').trim();
    const country = cleanLoc(req.body.country), city = cleanLoc(req.body.city), pin = String(req.body.pin || '');
    if (phone.replace(/\D/g, '').length < 8) return res.status(400).json({ success: false, message: 'Numéro de téléphone invalide.' });
    if (!country || !city) return res.status(400).json({ success: false, message: 'Indique ton pays et ta ville.' });
    if (!/^\d{6}$/.test(pin) || isWeakPin(pin)) return res.status(400).json({ success: false, message: 'Choisis un code secret de 6 chiffres pas trop simple.' });
    const exists = await db.collection('users').where('email', '==', g.email).limit(1).get();
    if (!exists.empty) return res.status(409).json({ success: false, message: 'Ce compte existe déjà : utilise « Continuer avec Google » pour te connecter.' });
    const userRef = db.collection('users').doc();
    await userRef.set({
      name: g.name, email: g.email, password: await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10),
      phone, photo: g.picture || '', walletBalance: 0, flames: 0, country, city,
      pinHash: await bcrypt.hash(pin + ':' + userRef.id, 10), emailVerified: true, googleSub: g.sub,
      blockedUsers: [], online: true, createdAt: new Date()
    });
    const sid = await newSession(userRef.id);
    const token = jwt.sign({ userId: userRef.id, email: g.email, sid }, JWT_SECRET, { expiresIn: '30d' });
    res.json({ success: true, token, userId: userRef.id, user: { id: userRef.id, name: g.name, email: g.email, phone, photo: g.picture || '', country, city } });
  } catch (e) { googleError(res, e); }
});

// ==================== CONNEXION PAR CODE (nouvel appareil) ====================
// Le code à 8 chiffres est envoyé UNIQUEMENT à l'e-mail ou au numéro déjà enregistrés sur le compte.
// Il est valable 10 min, utilisable une seule fois, limité à 5 essais, et jamais stocké en clair.
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_MAX_TRIES = 5;
const NEW_DEVICE_LOCK_MS = 24 * 60 * 60 * 1000; // retraits/transferts bloqués 24 h après une connexion par code
const DIAL = { 'République du Congo': '242', 'RDC': '243', 'Ouganda': '256', 'Rwanda': '250', 'Zambie': '260', 'Ghana': '233', 'Nigeria': '234' };
function hashCode(userId, code) { return crypto.createHash('sha256').update(userId + ':' + code + ':' + JWT_SECRET).digest('hex'); }
function phoneToE164(phone, country) {
  let d = String(phone || '').replace(/\D/g, '');
  if (!d) return null;
  const dial = DIAL[country] || '242';
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = dial + d.slice(1);
  else if (!d.startsWith(dial) && d.length <= 9) d = dial + d;
  return '+' + d;
}
async function sendEmailCode(to, code) {
  const key = process.env.BREVO_API_KEY, from = process.env.MAIL_FROM;
  if (!key || !from) throw new Error('E-mail non configuré (BREVO_API_KEY / MAIL_FROM)');
  await axios.post('https://api.brevo.com/v3/smtp/email', {
    sender: { name: 'BLKmarketplace', email: from }, to: [{ email: to }],
    subject: 'Ton code de connexion BLKmarketplace',
    textContent: `Ton code de connexion : ${code}\n\nIl est valable 10 minutes. Ne le partage avec personne, même pas avec BLK.\nSi tu n'as rien demandé, ignore ce message.`
  }, { headers: { 'api-key': key, 'Content-Type': 'application/json' }, timeout: 15000 });
}
async function sendSmsCode(phone, country, code) {
  const sid = process.env.TWILIO_SID, token = process.env.TWILIO_TOKEN, from = process.env.TWILIO_FROM;
  if (!sid || !token || !from) throw new Error('SMS non configuré (TWILIO_SID / TWILIO_TOKEN / TWILIO_FROM)');
  const to = phoneToE164(phone, country);
  if (!to) throw new Error('Numéro invalide');
  await axios.post(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
    new URLSearchParams({ To: to, From: from, Body: `BLKmarketplace : ton code est ${code}. Valable 10 min. Ne le partage jamais.` }).toString(),
    { auth: { username: sid, password: token }, timeout: 15000 });
}
const recoverLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 12, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => 'rec:' + String((req.body && req.body.identifier) || '').trim().toLowerCase() + '|' + req.ip,
  message: { success: false, message: 'Trop de tentatives. Réessaie dans quelques minutes.' }
});
async function findUserByIdentifier(identifier) {
  const raw = String(identifier || '').trim();
  if (!raw) return null;
  const tries = raw.includes('@')
    ? [['email', raw.toLowerCase()], ['email', raw]]
    : [['phone', raw], ['phone', raw.replace(/\D/g, '')]];
  for (const [field, val] of tries) {
    if (!val) continue;
    const snap = await db.collection('users').where(field, '==', val).limit(1).get();
    if (!snap.empty && !snap.docs[0].data().deleted) return snap.docs[0];
  }
  return null;
}
app.post('/api/auth/recover/request', recoverLimiter, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Service indisponible' });
  const GENERIC = { success: true, message: "Si un compte correspond, un code vient d'être envoyé (valable 10 minutes)." };
  try {
    const channel = req.body.channel === 'sms' ? 'sms' : 'email';
    const userDoc = await findUserByIdentifier(req.body.identifier);
    if (!userDoc) return res.json(GENERIC);
    const u = userDoc.data();
    const ref = db.collection('authCodes').doc(userDoc.id);
    const prev = await ref.get(); const pd = prev.exists ? prev.data() : {};
    const now = Date.now();
    if (pd.lastSentAt && now - pd.lastSentAt < 60000) return res.json(GENERIC);
    const windowStart = (pd.windowStart && now - pd.windowStart < 3600000) ? pd.windowStart : now;
    const sentCount = windowStart === pd.windowStart ? (pd.sentCount || 0) : 0;
    if (sentCount >= 5) return res.json(GENERIC);
    const code = String(crypto.randomInt(0, 100000000)).padStart(8, '0');
    if (channel === 'email' && !u.email) return res.json(GENERIC);
    if (channel === 'sms' && !u.phone) return res.json(GENERIC);
    try {
      if (channel === 'email') await sendEmailCode(u.email, code); else await sendSmsCode(u.phone, u.country, code);
    } catch (e) {
      console.error('[code] envoi impossible (' + channel + '):', e.response?.data ? JSON.stringify(e.response.data) : e.message);
      return res.status(503).json({ success: false, message: "L'envoi du code est indisponible pour le moment. Réessaie plus tard." });
    }
    await ref.set({ codeHash: hashCode(userDoc.id, code), expiresAt: now + CODE_TTL_MS, attempts: 0, channel, lastSentAt: now, windowStart, sentCount: sentCount + 1 });
    res.json(GENERIC);
  } catch (error) { sendServerError(res, 'auth/recover/request', error); }
});
app.post('/api/auth/recover/verify', recoverLimiter, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Service indisponible' });
  const BAD = { success: false, message: 'Code invalide ou expiré' };
  try {
    const code = String(req.body.code || '').replace(/\s/g, '');
    if (!/^\d{8}$/.test(code)) return res.status(401).json(BAD);
    const userDoc = await findUserByIdentifier(req.body.identifier);
    if (!userDoc) return res.status(401).json(BAD);
    const ref = db.collection('authCodes').doc(userDoc.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(401).json(BAD);
    const d = snap.data();
    if (Date.now() > d.expiresAt || (d.attempts || 0) >= CODE_MAX_TRIES) { await ref.delete(); return res.status(401).json(BAD); }
    await ref.update({ attempts: admin.firestore.FieldValue.increment(1) });
    const a = Buffer.from(hashCode(userDoc.id, code)), b = Buffer.from(d.codeHash);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json(BAD);
    await ref.delete(); // un code ne sert qu'une fois
    const u = userDoc.data();
    const lockUntil = Date.now() + NEW_DEVICE_LOCK_MS;
    await db.collection('users').doc(userDoc.id).set({ withdrawLockedUntil: lockUntil, lastCodeLoginAt: new Date(), pinHash: admin.firestore.FieldValue.delete(), pinAttempts: 0, pinLockedUntil: 0 }, { merge: true });
    securityPush(userDoc.id, '🔐 Nouvelle connexion', "Ton compte vient d'être ouvert sur un autre appareil avec un code. Si ce n'est pas toi, contacte-nous tout de suite.");
    const sid = await newSession(userDoc.id); // l'ancien appareil est déconnecté
    const token = jwt.sign({ userId: userDoc.id, email: String(u.email || '').toLowerCase(), sid }, JWT_SECRET, { expiresIn: '30d' });
    res.json({ success: true, needsPinSetup: true, token, userId: userDoc.id, user: { id: userDoc.id, name: u.name, email: u.email, phone: u.phone || '', photo: u.photo || '', country: u.country || '', city: u.city || '' } });
  } catch (error) { sendServerError(res, 'auth/recover/verify', error); }
});

// ==================== ARTICLES ====================
app.get('/api/articles', async (req, res) => {
  if (!firebaseReady) return res.json({ success: true, data: [] });
  try {
    if (articlesCache.data && Date.now() - articlesCache.at < 20000) return res.json({ success: true, data: articlesCache.data });
    const snapshot = await db.collection('products').where('status', '==', 'active').get();
    let articles = [];
    snapshot.forEach(doc => articles.push({ id: doc.id, ...doc.data() }));
    articles.sort((a, b) => {
      const flamesDiff = (b.sellerFlames || 0) - (a.sellerFlames || 0);
      if (flamesDiff !== 0) return flamesDiff;
      const dateA = a.createdAt?.toDate?.() || new Date(a.createdAt);
      const dateB = b.createdAt?.toDate?.() || new Date(b.createdAt);
      return dateB - dateA;
    });
    // Les flammes des vendeurs sont relues à chaque rafraîchissement : un vendeur qui gagne des flammes est mis en avant tout de suite
    try {
      const sellerIds = [...new Set(articles.map(a => a.sellerId).filter(Boolean))];
      const flamesBy = {};
      for (let i = 0; i < sellerIds.length; i += 100) {
        const docs = await db.getAll(...sellerIds.slice(i, i + 100).map(id => db.collection('users').doc(id)));
        docs.forEach(d => { if (d.exists) flamesBy[d.id] = d.data().flames || 0; });
      }
      articles.forEach(a => { if (flamesBy[a.sellerId] !== undefined) a.sellerFlames = flamesBy[a.sellerId]; });
      articles.sort((a, b) => {
        const flamesDiff = (b.sellerFlames || 0) - (a.sellerFlames || 0);
        if (flamesDiff !== 0) return flamesDiff;
        const dateA = a.createdAt?.toDate?.() || new Date(a.createdAt);
        const dateB = b.createdAt?.toDate?.() || new Date(b.createdAt);
        return dateB - dateA;
      });
    } catch (e) { console.error('[articles] flammes vendeurs:', e.message); }
    articles = articles.slice(0, 200);
    articlesCache = { at: Date.now(), data: articles };
    res.json({ success: true, data: articles });
  } catch (error) {
    sendServerError(res, 'articles/list', error);
  }
});

app.get('/api/articles/seller/:sellerId', async (req, res) => {
  if (!firebaseReady) return res.json({ success: true, data: [] });
  try {
    const { sellerId } = req.params;
    const snapshot = await db.collection('products').where('sellerId', '==', sellerId).get();
    let articles = [];
    snapshot.forEach(doc => articles.push({ id: doc.id, ...doc.data() }));
    articles.sort((a, b) => {
      const dateA = a.createdAt?.toDate?.() || new Date(a.createdAt);
      const dateB = b.createdAt?.toDate?.() || new Date(b.createdAt);
      return dateB - dateA;
    });
    articles = articles.slice(0, 200);
    res.json({ success: true, data: articles });
  } catch (error) {
    sendServerError(res, 'articles/seller', error);
  }
});

app.post('/api/articles', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { title, description, price, category, image, images, sellerName, sellerPhoto, condition, size, hashtags, stock, targetGender } = req.body;
    const sellerId = req.userId;
    if (!title || !description || !price || !category) {
      return res.status(400).json({ success: false, message: 'Champs requis manquants' });
    }
    if (String(title).length > MAX_TITLE_LEN) {
      return res.status(400).json({ success: false, message: `Titre trop long (max ${MAX_TITLE_LEN} caractères)` });
    }
    if (String(description).length > MAX_DESCRIPTION_LEN) {
      return res.status(400).json({ success: false, message: `Description trop longue (max ${MAX_DESCRIPTION_LEN} caractères)` });
    }
    if (!ALLOWED_CATEGORIES.includes(category)) {
      return res.status(400).json({ success: false, message: `Categorie non autorisee. Autorise: ${ALLOWED_CATEGORIES.join(', ')}` });
    }
    if (!condition || !['neuf', 'bon_etat', 'correct'].includes(condition)) {
      return res.status(400).json({ success: false, message: 'Condition invalide' });
    }
    const articlePrice = parseAmount(price);
    const quantity = stock && Number.isInteger(Number(stock)) && Number(stock) > 0 ? Number(stock) : 1;
    let imageList = Array.isArray(images) ? images.filter(Boolean).slice(0, 10) : [];
    if (imageList.length === 0 && image) imageList = [image];
    if (imageList.length === 0) return res.status(400).json({ success: false, message: 'Au moins une image est requise' });

    const sellerDoc = await db.collection('users').doc(sellerId).get();
    const sellerFlames = sellerDoc.exists ? (sellerDoc.data().flames || 0) : 0;
    const sellerData = sellerDoc.exists ? sellerDoc.data() : {};
    const artCountry = cleanLoc(req.body.country) || sellerData.country || '';
    const artCity = cleanLoc(req.body.city) || sellerData.city || '';

    const article = {
      title, description, price: articlePrice, category, condition,
      targetGender: ALLOWED_GENDERS.includes(targetGender) ? targetGender : 'unisexe',
      size: size || '', hashtags: Array.isArray(hashtags) ? hashtags.slice(0, 15) : [],
      image: imageList[0], images: imageList,
      sellerId, sellerName: sellerName || 'Anonyme', sellerPhoto: sellerPhoto || '',
      sellerFlames, country: artCountry, city: artCity,
      status: 'active', views: 0, favorites: 0, stock: quantity, createdAt: new Date()
    };
    const docRef = await db.collection('products').add(article);
    invalidateArticlesCache();
    res.json({ success: true, id: docRef.id });
  } catch (error) {
    if (error.message === 'AMOUNT_INVALID') return res.status(400).json({ success: false, message: 'Prix invalide' });
    sendServerError(res, 'articles/create', error);
  }
});

app.delete('/api/articles/:id', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { id } = req.params;
    const articleRef = db.collection('products').doc(id);
    const articleDoc = await articleRef.get();
    if (!articleDoc.exists) return res.status(404).json({ success: false, message: 'Article introuvable' });
    if (articleDoc.data().sellerId !== req.userId) {
      return res.status(403).json({ success: false, message: 'Non autorisé' });
    }
    await articleRef.update({ status: 'inactive' });
    invalidateArticlesCache();
    res.json({ success: true });
  } catch (error) {
    sendServerError(res, 'articles/delete', error);
  }
});

app.post('/api/articles/view/:id', async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { id } = req.params;
    const doc = await db.collection('products').doc(id).get();
    const views = (doc.data()?.views || 0) + 1;
    await doc.ref.update({ views });
    res.json({ success: true, views });
  } catch (error) {
    sendServerError(res, 'articles/view', error);
  }
});

// ==================== PHOTOS : Cloudinary (ImgBB en secours) ====================
const CLD = { cloud: process.env.CLOUDINARY_CLOUD_NAME || '', key: process.env.CLOUDINARY_API_KEY || '', secret: process.env.CLOUDINARY_API_SECRET || '' };
const cloudinaryOn = () => !!(CLD.cloud && CLD.key && CLD.secret);
// Envoi signé (sans bibliothèque). fileData = data:image/...;base64,... ou une URL
async function cloudinaryUpload(fileData, publicId) {
  const timestamp = Math.floor(Date.now() / 1000);
  const params = { folder: 'blk', timestamp };
  if (publicId) params.public_id = publicId;
  const toSign = Object.keys(params).sort().map(k => `${k}=${params[k]}`).join('&') + CLD.secret;
  const signature = crypto.createHash('sha1').update(toSign).digest('hex');
  const body = new URLSearchParams({ file: fileData, api_key: CLD.key, signature, ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) });
  const r = await axios.post(`https://api.cloudinary.com/v1_1/${CLD.cloud}/image/upload`, body.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 30000, maxBodyLength: Infinity, maxContentLength: Infinity
  });
  // f_auto,q_auto : Cloudinary choisit le format et la qualité les plus légers pour chaque téléphone
  return String(r.data.secure_url).replace('/upload/', '/upload/f_auto,q_auto/');
}
app.post('/api/upload', authenticate, async (req, res) => {
  try {
    const { base64 } = req.body;
    if (!base64) return res.status(400).json({ success: false, message: 'Aucune image fournie' });
    if (!cloudinaryOn() && !IMG_BB_KEY) return res.status(500).json({ success: false, message: 'Hébergeur de photos non configuré' });
    let cleanBase64 = base64;
    if (cleanBase64.includes('base64,')) cleanBase64 = cleanBase64.split('base64,')[1];
    cleanBase64 = cleanBase64.replace(/\s/g, '');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleanBase64)) {
      return res.status(400).json({ success: false, message: "Format d'image invalide" });
    }
    const imageSize = Buffer.from(cleanBase64, 'base64').length;
    if (imageSize > 1.5 * 1024 * 1024) {
      return res.status(400).json({ success: false, message: 'Image trop volumineuse (max 1.5 Mo)' });
    }
    if (cloudinaryOn()) {
      try { return res.json({ success: true, url: await cloudinaryUpload('data:image/jpeg;base64,' + cleanBase64) }); }
      catch (e) {
        console.error('Cloudinary upload:', e.response?.data ? JSON.stringify(e.response.data) : e.message);
        if (!IMG_BB_KEY) return res.status(502).json({ success: false, message: "Erreur lors de l'envoi de l'image, réessaie." });
      }
    }
    const formData = new FormData();
    formData.append('key', IMG_BB_KEY);
    formData.append('image', cleanBase64);
    const response = await axios.post('https://api.imgbb.com/1/upload', formData, { headers: formData.getHeaders(), timeout: 15000 });
    if (response.data.success) res.json({ success: true, url: response.data.data.url });
    else res.status(400).json({ success: false, message: "Erreur lors de l'envoi de l'image, réessaie." });
  } catch (error) {
    sendServerError(res, 'upload', error);
  }
});

// ==================== MIGRATION DES ANCIENNES PHOTOS (ImgBB -> Cloudinary) ====================
const isImgbbUrl = (u) => typeof u === 'string' && /(^https?:\/\/)(i\.)?ibb\.co\/|imgbb\.com/.test(u);
async function collectImgbbUrls() {
  const set = new Set();
  const prods = await db.collection('products').get();
  prods.forEach(d => { const x = d.data(); [x.image, x.sellerPhoto, ...(Array.isArray(x.images) ? x.images : [])].forEach(u => { if (isImgbbUrl(u)) set.add(u); }); });
  const users = await db.collection('users').get();
  users.forEach(d => { const x = d.data(); [x.photo, x.cover].forEach(u => { if (isImgbbUrl(u)) set.add(u); }); });
  return Array.from(set);
}
async function replaceUrlEverywhere(oldUrl, newUrl) {
  let n = 0;
  const P = db.collection('products'), U = db.collection('users');
  for (const d of (await P.where('images', 'array-contains', oldUrl).get()).docs) {
    const x = d.data(); const upd = { images: (x.images || []).map(u => u === oldUrl ? newUrl : u) };
    if (x.image === oldUrl) upd.image = newUrl; await d.ref.update(upd); n++;
  }
  for (const [col, field] of [[P, 'image'], [P, 'sellerPhoto'], [U, 'photo'], [U, 'cover']]) {
    for (const d of (await col.where(field, '==', oldUrl).get()).docs) { await d.ref.update({ [field]: newUrl }); n++; }
  }
  return n;
}
app.get('/api/admin/migrate-images', async (req, res) => {
  const CRON = process.env.CRON_SECRET || '';
  const a = Buffer.from(String(req.query.key || '')), b = Buffer.from(CRON);
  if (!CRON || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.sendStatus(403);
  if (!firebaseReady || !cloudinaryOn()) return res.status(503).json({ success: false, message: 'Firebase ou Cloudinary non configuré' });
  const run = req.query.mode === 'run';
  const limit = Math.min(parseInt(req.query.limit, 10) || 10, 25);
  const out = (o) => res.type('json').send(JSON.stringify(o, null, 1));
  try {
    const urls = await collectImgbbUrls();
    const cfgRef = db.collection('config').doc('migration');
    const cfg = (await cfgRef.get()).data() || {};
    const bad = new Set(cfg.badHashes || []);
    const skip = new Set(req.query.retry === '1' ? [] : (cfg.skipUrls || []));
    const todo = urls.filter(u => !skip.has(u));
    const batch = todo.slice(0, limit);
    const fetched = [], counts = {};
    for (const url of batch) {
      try {
        const r = await axios.get(url, { responseType: 'arraybuffer', timeout: 15000, maxContentLength: 8 * 1024 * 1024, validateStatus: () => true });
        const ct = String(r.headers['content-type'] || '');
        if (r.status !== 200 || !ct.startsWith('image/')) { fetched.push({ url, error: 'ImgBB répond ' + r.status }); continue; }
        const hash = crypto.createHash('sha256').update(r.data).digest('hex');
        counts[hash] = (counts[hash] || 0) + 1;
        fetched.push({ url, hash, data: Buffer.from(r.data), ct });
      } catch (e) { fetched.push({ url, error: e.code || e.message }); }
    }
    // Une même image reçue 3 fois ou plus = très probablement le message « service unavailable » d'ImgBB : on ne la migre pas.
    Object.keys(counts).forEach(h => { if (counts[h] >= 3) bad.add(h); });
    const report = { migrated: 0, replacedInDocs: 0, skippedPlaceholder: 0, failed: 0, errors: [] };
    for (const f of fetched) {
      if (f.error) { report.failed++; report.errors.push(f.error); if (run) skip.add(f.url); continue; }
      if (bad.has(f.hash)) { report.skippedPlaceholder++; if (run) skip.add(f.url); continue; }
      if (!run) { report.migrated++; continue; }
      try {
        const id = 'mig_' + crypto.createHash('sha1').update(f.url).digest('hex').slice(0, 16);
        const newUrl = await cloudinaryUpload(`data:${f.ct};base64,${f.data.toString('base64')}`, id);
        report.replacedInDocs += await replaceUrlEverywhere(f.url, newUrl);
        report.migrated++;
      } catch (e) { report.failed++; report.errors.push((e.response?.data?.error?.message) || e.message); skip.add(f.url); }
    }
    await cfgRef.set({ badHashes: Array.from(bad), skipUrls: Array.from(skip), lastRun: new Date() }, { merge: true });
    if (run) invalidateArticlesCache();
    out({ success: true, mode: run ? 'run' : 'dry', imgbbUrlsAtStart: urls.length, handledNow: batch.length, remainingAfterThis: Math.max(0, todo.length - batch.length), putAside: skip.size, ...report,
      suivant: todo.length > batch.length ? 'Relance le même lien pour continuer' : (skip.size ? 'Terminé. Les photos mises de côté (ImgBB indisponible) peuvent être retentées plus tard avec &retry=1' : 'Terminé : toutes les photos sont migrées') });
  } catch (e) { console.error('migrate-images:', e.message); out({ success: false, message: e.message }); }
});

// ==================== UTILISATEURS ====================
app.get('/api/users/search', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const query = (req.query.query || '').toLowerCase().trim();
    if (!query || query.length < 2) return res.json({ success: true, data: [] });

    const snapshot = await db.collection('users').limit(200).get();
    let users = [];
    snapshot.forEach(doc => {
      const data = doc.data();
      if (data.deleted) return;
      const name = (data.name || '').toLowerCase();
      if (name.includes(query)) {
        users.push({
          id: doc.id,
          name: data.name,
          photo: data.photo || '',
          flames: data.flames || 0,
          online: data.online || false
        });
      }
    });
    users = users.slice(0, 10);
    res.json({ success: true, data: users });
  } catch (error) {
    sendServerError(res, 'users/search', error);
  }
});

app.get('/api/users/:userId', optionalAuthenticate, async (req, res) => {
  if (!firebaseReady) {
    return res.json({ success: true, data: { name: 'Utilisateur Test', photo: '', flames: 0, online: false } });
  }
  try {
    const { userId } = req.params;
    const doc = await db.collection('users').doc(userId).get();
    if (!doc.exists) return res.status(404).json({ success: false, message: 'Utilisateur non trouve' });
    const data = doc.data();
    const isOwnProfile = req.userId && req.userId === userId;

    const publicData = {
      name: data.name, photo: data.photo || '', flames: data.flames || 0, online: data.online || false,
      city: data.city || '', country: data.country || '', cover: data.cover || ''
    };
    if (isOwnProfile) {
      publicData.email = data.email || '';
      publicData.phone = data.phone || '';
      publicData.walletBalance = data.walletBalance || 0;
      publicData.blockedUsers = data.blockedUsers || [];
      publicData.isSeller = data.isSeller || false;
      publicData.hasPin = !!data.pinHash;
    }
    res.json({ success: true, data: publicData });
  } catch (error) {
    sendServerError(res, 'users/get', error);
  }
});

app.put('/api/users/:userId', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { userId } = req.params;
    if (userId !== req.userId) return res.status(403).json({ success: false, message: 'Non autorisé' });
    const { name, email, phone, photo, isSeller } = req.body;
    const updateData = {};
    if (req.body.country !== undefined) updateData.country = cleanLoc(req.body.country);
    if (req.body.city !== undefined) updateData.city = cleanLoc(req.body.city);
    if (req.body.cover !== undefined) updateData.cover = /^https:\/\//.test(String(req.body.cover)) ? String(req.body.cover).slice(0, 600) : '';
    if (name) updateData.name = name;
    if (email) updateData.email = email;
    if (phone) updateData.phone = phone;
    if (photo) updateData.photo = photo;
    if (isSeller !== undefined) updateData.isSeller = isSeller;
    await db.collection('users').doc(userId).set(updateData, { merge: true });
    res.json({ success: true });
  } catch (error) {
    sendServerError(res, 'users/update', error);
  }
});

app.post('/api/users/online', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { online } = req.body;
    await db.collection('users').doc(req.userId).set({ online: online || false }, { merge: true });
    res.json({ success: true });
  } catch (error) {
    sendServerError(res, 'users/online', error);
  }
});

app.post('/api/users/block', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { blockedId } = req.body;
    const blockerId = req.userId;
    if (!blockedId) return res.status(400).json({ success: false, message: 'ID bloqué requis' });
    const blockerRef = db.collection('users').doc(blockerId);
    const blockerDoc = await blockerRef.get();
    const blocked = blockerDoc.data()?.blockedUsers || [];
    if (blocked.includes(blockedId)) {
      await blockerRef.update({ blockedUsers: blocked.filter(id => id !== blockedId) });
      return res.json({ success: true, message: 'Debloque', blocked: false });
    } else {
      await blockerRef.update({ blockedUsers: [...blocked, blockedId] });
      return res.json({ success: true, message: 'Bloque', blocked: true });
    }
  } catch (error) {
    sendServerError(res, 'users/block', error);
  }
});

// ==================== WALLET ====================
app.get('/api/wallet/:userId', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { userId } = req.params;
    if (userId !== req.userId && userId !== ADMIN_USER_ID) return res.status(403).json({ success: false, message: 'Non autorisé' });
    const doc = await db.collection('users').doc(userId).get();
    res.json({ balance: doc.data()?.walletBalance || 0 });
  } catch (error) {
    sendServerError(res, 'wallet/get', error);
  }
});

// ===================== SÉCURITÉ DES PAIEMENTS =====================
const FV = admin.firestore.FieldValue;
const PAY_OK = ['success', 'completed', 'succeeded'];
const PAY_FAIL = ['failed', 'canceled', 'cancelled', 'expired', 'rejected'];
async function yabetooGet(path) {
  const r = await axios.get(`${YABETOO_API_BASE}${path}`, { headers: { 'Authorization': `Bearer ${YABETOO_SECRET}` }, timeout: 15000 });
  return (r.data && (r.data.data || r.data)) || {};
}
// Crédite un dépôt UNE seule fois, et seulement si Yabetoo confirme lui-même le paiement
// (on ne fait jamais confiance au contenu du webhook reçu).
async function verifyAndCreditDeposit(txDoc) {
  const tx = txDoc.data();
  if (!tx || tx.type !== 'deposit' || tx.status === 'completed' || !tx.yabetooId) return 'skip';
  let intent;
  try { intent = await yabetooGet(`/payment-intents/${encodeURIComponent(tx.yabetooId)}`); }
  catch (e) { console.error('[verify deposit] vérification impossible:', e.response?.status || e.message); return 'unverified'; }
  const status = String(intent.status || '').toLowerCase();
  if (PAY_OK.includes(status)) {
    const credited = await db.runTransaction(async (t) => {
      const fresh = await t.get(txDoc.ref);
      if (fresh.data().status === 'completed') return false;
      t.update(db.collection('users').doc(tx.userId), { walletBalance: FV.increment(tx.amount) });
      t.update(txDoc.ref, { status: 'completed', completedAt: new Date() });
      return true;
    });
    return credited ? 'credited' : 'already';
  }
  if (PAY_FAIL.includes(status)) { await txDoc.ref.update({ status: 'failed', failedAt: new Date() }); return 'failed'; }
  return 'pending';
}
async function reconcilePendingDeposits() {
  if (!firebaseReady || !YABETOO_SECRET) return;
  const snap = await db.collection('transactions').where('type', '==', 'deposit').where('status', 'in', ['pending', 'succeeded', 'requires_action', 'processing']).limit(40).get();
  for (const d of snap.docs) {
    const created = d.data().createdAt && d.data().createdAt.toDate ? d.data().createdAt.toDate() : null;
    if (created && Date.now() - created.getTime() < 20000) continue;
    try { await verifyAndCreditDeposit(d); } catch (e) { console.error('[reconcile]', e.message); }
  }
}
setInterval(() => { reconcilePendingDeposits().catch(e => console.error('[reconcile]', e.message)); }, 2 * 60 * 1000);

// ==================== SÉCURITÉ ARGENT : limites, code secret, plafond ====================
const moneyLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, max: 15, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => 'money:' + (req.userId || req.ip),
  message: { success: false, message: 'Trop d\'opérations en peu de temps. Réessaie dans quelques minutes.' }
});
async function requirePin(req, res) {
  if (process.env.REQUIRE_PIN_FOR_MONEY === '0') return true; // interrupteur de secours (Render)
  const ref = db.collection('users').doc(req.userId);
  const snap = await ref.get(); const d = snap.data() || {};
  if (!d.pinHash) { res.status(403).json({ success: false, needPin: true, message: "Crée d'abord ton code secret (Profil > Changer mon code secret)." }); return false; }
  const r = await verifyUserPin(ref, d, req.body.pin);
  if (!r.ok) { pinFailure(res, r); return false; }
  return true;
}
const DAILY_WITHDRAW_LIMIT = parseInt(process.env.DAILY_WITHDRAW_LIMIT || '500000', 10);
async function withdrawnLast24h(userId) {
  const snap = await db.collection('transactions').where('userId', '==', userId).where('type', '==', 'withdraw').get();
  const since = Date.now() - 24 * 60 * 60 * 1000; let sum = 0;
  snap.forEach(d => {
    const x = d.data(); if (x.status === 'failed') return;
    const t = x.createdAt && x.createdAt.toDate ? x.createdAt.toDate().getTime() : new Date(x.createdAt).getTime();
    if (t >= since) sum += Number(x.amount) || 0;
  });
  return sum;
}
function securityPush(userId, title, body) { try { Promise.resolve(sendPushToUser(userId, { title, body, tag: 'blk-security', noBadge: true })).catch(() => {}); } catch (e) {} }

app.post('/api/payment/initiate', authenticate, moneyLimiter, async (req, res) => {
  try {
    const { amount, phone, operator } = req.body;
    const userId = req.userId;
    if (!amount || !phone) return res.status(400).json({ success: false, message: 'amount et phone requis' });
    if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
    if (!YABETOO_SECRET) return res.status(500).json({ success: false, message: 'Clé Yabetoo manquante' });

    const depositAmount = parseAmount(amount);
    const formattedPhone = formatPhoneForYabetoo(phone);
    const operatorName = (operator || 'mtn').toLowerCase();

    const userRef = db.collection('users').doc(userId);
    let userDoc = await userRef.get();
    if (!userDoc.exists) {
      await userRef.set({ name: 'Utilisateur', email: req.userEmail, phone: phone, photo: '', walletBalance: 0, flames: 0, blockedUsers: [], online: true, createdAt: new Date() });
      userDoc = await userRef.get();
    }

    const createResponse = await axios.post(
      `${YABETOO_API_BASE}/payment-intents`,
      { amount: depositAmount, currency: 'xaf', description: `Depot BLK - ${userId}` },
      { headers: { 'Authorization': `Bearer ${YABETOO_SECRET}`, 'Content-Type': 'application/json' } }
    );
    const intent = createResponse.data;
    const clientSecret = intent.client_secret || intent.clientSecret || intent.data?.client_secret || intent.data?.clientSecret || intent.intent?.client_secret || intent.intent?.clientSecret;
    if (!clientSecret) {
      console.error('[payment/initiate] Pas de client_secret exploitable:', intent);
      return res.status(502).json({ success: false, message: "Le paiement n'a pas pu être initialisé. Réessaie dans un instant." });
    }

    const confirmPayload = {
      client_secret: clientSecret,
      amount: depositAmount,
      currency: 'xaf',
      first_name: 'Client',
      last_name: 'BLK',
      receipt_email: userDoc.data()?.email || 'client@blk.com',
      payment_method_data: { type: 'momo', momo: { country: 'cg', msisdn: formattedPhone, operator_name: operatorName } }
    };
    const confirmResponse = await axios.post(
      `${YABETOO_API_BASE}/payment-intents/${intent.id}/confirm`,
      confirmPayload,
      { headers: { 'Authorization': `Bearer ${YABETOO_SECRET}`, 'Content-Type': 'application/json' } }
    );
    const confirmData = confirmResponse.data;

    const transactionRef = await db.collection('transactions').add({
      userId, amount: depositAmount, phone: formattedPhone, operator: operatorName,
      yabetooId: intent.id, status: 'pending', type: 'deposit', createdAt: new Date()
    });
    await transactionRef.update({ transactionId: confirmData.transactionId || confirmData.intentId || intent.id, status: confirmData.status || 'pending' });

    if (confirmData.status === 'succeeded' && confirmData.captured) {
      await db.runTransaction(async (t) => {
        const fresh = await t.get(transactionRef);
        if (fresh.data().status === 'completed') return;
        t.update(userRef, { walletBalance: FV.increment(depositAmount) });
        t.update(transactionRef, { status: 'completed', completedAt: new Date() });
      });
      return res.json({ success: true, message: 'Depot confirme et wallet credite !', status: 'succeeded' });
    }

    res.json({ success: true, message: 'Demande envoyee a Yabetoo. En attente de ta confirmation par SMS/USSD, puis du webhook.', status: confirmData.status || 'pending' });
  } catch (error) {
    if (error.message === 'AMOUNT_INVALID') return res.status(400).json({ success: false, message: 'Montant invalide' });
    console.error('[payment/initiate]', error.message, error.response?.data || '');
    return res.status(502).json({ success: false, message: 'Le paiement a échoué (aucun crédit appliqué). Réessaie dans un instant.' });
  }
});

app.post('/api/payment/callback', async (req, res) => {
  // On répond tout de suite, puis on VÉRIFIE auprès de Yabetoo : le contenu reçu n'est jamais cru tel quel.
  res.status(200).json({ success: true });
  setImmediate(async () => {
    try {
      if (!firebaseReady || !YABETOO_SECRET) return;
      const eventType = String(req.body.type || '');
      const payload = req.body.data || req.body;

      if (eventType.startsWith('disbursement')) {
        const disb = payload.disbursement || payload;
        const disbId = disb.id;
        if (!disbId) return;
        const snapshot = await db.collection('transactions').where('yabetooDisbursementId', '==', disbId).get();
        if (snapshot.empty) return;
        const transactionDoc = snapshot.docs[0];
        let real;
        try { real = String((await yabetooGet(`/disbursements/${encodeURIComponent(disbId)}`)).status || '').toLowerCase(); }
        catch (e) { console.error('[callback] vérification retrait impossible:', e.response?.status || e.message); return; }
        if (PAY_OK.includes(real)) {
          await db.runTransaction(async (t) => {
            const f = await t.get(transactionDoc.ref);
            if (f.data().status !== 'pending') return;
            t.update(transactionDoc.ref, { status: 'completed', completedAt: new Date() });
          });
        } else if (PAY_FAIL.includes(real)) {
          await db.runTransaction(async (t) => {
            const f = await t.get(transactionDoc.ref);
            const d = f.data();
            if (d.status !== 'pending') return;
            t.update(db.collection('users').doc(d.userId), { walletBalance: FV.increment(d.amount) });
            t.update(transactionDoc.ref, { status: 'failed', failedAt: new Date() });
          });
        }
        return;
      }

      const { id, reference } = payload;
      let snapshot = id ? await db.collection('transactions').where('yabetooId', '==', id).get() : { empty: true };
      if (snapshot.empty && reference) snapshot = await db.collection('transactions').where('reference', '==', reference).get();
      if (snapshot.empty) return;
      await verifyAndCreditDeposit(snapshot.docs[0]);
    } catch (error) { console.error('Erreur traitement webhook:', error); }
  });
});

app.post('/api/wallet/transfer', authenticate, moneyLimiter, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { toPhone, amount } = req.body;
    const fromUserId = req.userId;
    if (!toPhone || !amount) return res.status(400).json({ success: false, message: 'toPhone et amount requis' });
    if (!(await requirePin(req, res))) return;
    const transferAmount = parseAmount(amount);
    const lockDoc = await db.collection('users').doc(fromUserId).get();
    if (Number(lockDoc.data()?.withdrawLockedUntil || 0) > Date.now()) return res.status(403).json({ success: false, message: 'Par sécurité, les transferts sont bloqués 24 h après une connexion sur un nouvel appareil.' });
    const recipientSnapshot = await db.collection('users').where('phone', '==', toPhone).limit(1).get();
    if (recipientSnapshot.empty) return res.status(404).json({ success: false, message: 'Aucun utilisateur BLK trouve avec ce numero' });
    const recipientDoc = recipientSnapshot.docs[0];
    if (recipientDoc.id === fromUserId) return res.status(400).json({ success: false, message: 'Tu ne peux pas te transferer de l\'argent a toi-meme' });

    const senderRef = db.collection('users').doc(fromUserId);
    const result = await db.runTransaction(async (t) => {
      const senderDoc = await t.get(senderRef);
      const recipientRef = recipientDoc.ref;
      const recipientFreshDoc = await t.get(recipientRef);
      const senderBalance = senderDoc.data()?.walletBalance || 0;
      if (senderBalance < transferAmount) throw new Error('INSUFFICIENT_BALANCE');
      const recipientBalance = recipientFreshDoc.data()?.walletBalance || 0;
      t.update(senderRef, { walletBalance: senderBalance - transferAmount });
      t.update(recipientRef, { walletBalance: recipientBalance + transferAmount });
      return { newSenderBalance: senderBalance - transferAmount, recipientName: recipientFreshDoc.data()?.name || 'Utilisateur' };
    });

    await db.collection('transactions').add({ userId: fromUserId, amount: transferAmount, type: 'transfer_sent', toUserId: recipientDoc.id, status: 'completed', description: `Transfert envoye a ${result.recipientName}`, createdAt: new Date() });
    await db.collection('transactions').add({ userId: recipientDoc.id, amount: transferAmount, type: 'transfer_received', fromUserId, status: 'completed', description: 'Transfert recu', createdAt: new Date() });
    await db.collection('notifications').add({ userId: recipientDoc.id, message: `Tu as recu ${transferAmount} FCFA par transfert.`, type: 'transfer_received', read: false, createdAt: new Date() });

    res.json({ success: true, message: `${transferAmount} FCFA envoyes a ${result.recipientName}`, newBalance: result.newSenderBalance });
  } catch (error) {
    if (error.message === 'INSUFFICIENT_BALANCE') return res.status(400).json({ success: false, message: 'Solde insuffisant' });
    if (error.message === 'AMOUNT_INVALID') return res.status(400).json({ success: false, message: 'Montant invalide' });
    sendServerError(res, 'wallet/transfer', error);
  }
});

app.post('/api/wallet/withdraw', authenticate, moneyLimiter, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  if (!YABETOO_SECRET) return res.status(500).json({ success: false, message: 'Clé Yabetoo manquante' });
  try {
    const { amount, phone, operator } = req.body;
    const userId = req.userId;
    if (!amount || !phone) return res.status(400).json({ success: false, message: 'amount et phone requis' });
    const withdrawAmount = parseAmount(amount);
    const formattedPhone = formatPhoneForYabetoo(phone);
    const operatorName = (operator || 'mtn').toLowerCase();

    if (!(await requirePin(req, res))) return;
    const userRef = db.collection('users').doc(userId);
    const doc = await userRef.get();
    if (Number(doc.data()?.withdrawLockedUntil || 0) > Date.now()) return res.status(403).json({ success: false, message: 'Par sécurité, les retraits sont bloqués 24 h après une connexion sur un nouvel appareil.' });

    const already24 = await withdrawnLast24h(userId);
    if (already24 + withdrawAmount > DAILY_WITHDRAW_LIMIT) return res.status(403).json({ success: false, message: `Limite de retrait atteinte : ${DAILY_WITHDRAW_LIMIT} FCFA maximum par 24 h.` });

    // 1) On débite AVANT d'appeler Yabetoo, de façon atomique (impossible de retirer deux fois le même solde)
    const reserved = await db.runTransaction(async (t) => {
      const u = await t.get(userRef);
      const bal = u.data()?.walletBalance || 0;
      if (bal < withdrawAmount) return null;
      t.update(userRef, { walletBalance: bal - withdrawAmount });
      return bal - withdrawAmount;
    });
    if (reserved === null) return res.status(400).json({ success: false, message: 'Solde insuffisant' });

    let disbursement;
    try {
      const disbursementResponse = await axios.post(
        `${YABETOO_API_BASE}/disbursements`,
        {
          amount: withdrawAmount, currency: 'XAF',
          first_name: doc.data()?.name?.split(' ')[0] || 'Client',
          last_name: doc.data()?.name?.split(' ').slice(1).join(' ') || 'BLK',
          payment_method_data: { type: 'momo', momo: { msisdn: formattedPhone, country: 'cg', operator_name: operatorName } }
        },
        { headers: { 'Authorization': `Bearer ${YABETOO_SECRET}`, 'Content-Type': 'application/json' } }
      );
      disbursement = disbursementResponse.data;
    } catch (yabetooError) {
      console.error('Erreur Yabetoo disbursement:', JSON.stringify(yabetooError.response?.data || yabetooError.message));
      await userRef.update({ walletBalance: FV.increment(withdrawAmount) }); // remboursement immédiat
      return res.status(502).json({ success: false, message: "Le retrait a échoué (aucun montant débité). Réessaie dans un instant." });
    }

    await db.collection('transactions').add({
      userId, amount: withdrawAmount, phone: formattedPhone, operator: operatorName,
      yabetooDisbursementId: disbursement.id || null, type: 'withdraw', status: 'pending',
      description: 'Retrait Yabetoo (execution J+1)', createdAt: new Date()
    });

    securityPush(userId, '💸 Retrait initié', `${withdrawAmount} FCFA vers ${formattedPhone}. Si ce n'est pas toi, change vite ton code secret.`);
    res.json({ success: true, message: "Retrait initie. Yabetoo l'executera automatiquement sous 24h vers ton Mobile Money.", newBalance: reserved });
    await db.collection('transactions').add({
      userId, amount: withdrawAmount, phone: formattedPhone, operator: operatorName,
      yabetooDisbursementId: disbursement.id || null, type: 'withdraw', status: 'pending',
      description: 'Retrait Yabetoo (execution J+1)', createdAt: new Date()
    });

    res.json({ success: true, message: "Retrait initie. Yabetoo l'executera automatiquement sous 24h vers ton Mobile Money.", newBalance });
  } catch (error) {
    if (error.message === 'AMOUNT_INVALID') return res.status(400).json({ success: false, message: 'Montant invalide' });
    sendServerError(res, 'wallet/withdraw', error);
  }
});

// ==================== ORDRES ====================
app.post('/api/orders/create', authenticate, moneyLimiter, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    if (!(await requirePin(req, res))) return;
    const { articleId, sellerId, amount, buyerPhone } = req.body;
    const buyerId = req.userId;
    if (!articleId || !sellerId || !amount) return res.status(400).json({ success: false, message: 'Champs requis manquants' });
    if (buyerId === sellerId) return res.status(400).json({ success: false, message: 'Vous ne pouvez pas acheter votre propre article' });

    const articleRef = db.collection('products').doc(articleId);
    const articleSnap = await articleRef.get();
    if (!articleSnap.exists) return res.status(404).json({ success: false, message: 'Article introuvable' });
    if (articleSnap.data().sellerId !== sellerId) return res.status(400).json({ success: false, message: 'Vendeur invalide pour cet article' });
    const orderAmount = parseAmount(articleSnap.data().price); // le prix vient de la base, jamais du téléphone
    if (articleSnap.data().status !== 'active') return res.status(409).json({ success: false, message: "Cet article vient d'etre reserve par un autre acheteur." });
    if ((articleSnap.data().stock || 0) < 1) return res.status(409).json({ success: false, message: 'Article épuisé' });

    const buyerDoc = await db.collection('users').doc(buyerId).get();
    const blockedUsers = buyerDoc.data()?.blockedUsers || [];
    if (blockedUsers.includes(sellerId)) return res.status(403).json({ success: false, message: 'Vous avez bloque ce vendeur' });

    const buyerBalance = buyerDoc.data()?.walletBalance || 0;
    const buyerCommission = Math.round(orderAmount * COMMISSION_BUYER);
    const totalAmount = orderAmount + buyerCommission;
    if (buyerBalance < totalAmount) {
      return res.status(400).json({ success: false, message: 'Solde insuffisant', balance: buyerBalance, required: totalAmount, difference: totalAmount - buyerBalance });
    }

    await db.runTransaction(async (t) => {
      const freshBuyerDoc = await t.get(db.collection('users').doc(buyerId));
      const freshArticleDoc = await t.get(articleRef);
      if (freshArticleDoc.data().status !== 'active') throw new Error('ARTICLE_RESERVED');
      if ((freshArticleDoc.data().stock || 0) < 1) throw new Error('ARTICLE_OUT_OF_STOCK');
      const freshBalance = freshBuyerDoc.data().walletBalance || 0;
      if (freshBalance < totalAmount) throw new Error('INSUFFICIENT_BALANCE');
      t.update(db.collection('users').doc(buyerId), { walletBalance: freshBalance - totalAmount });
      t.update(articleRef, {
        status: 'reserved',
        reservedAt: new Date(),
        reservedBy: buyerId,
        stock: admin.firestore.FieldValue.increment(-1)
      });
    });

    invalidateArticlesCache();
    const order = {
      articleId, buyerId, sellerId,
      buyerPhone: buyerPhone || buyerDoc.data()?.phone || '',
      amount: orderAmount, buyerCommission, totalAmount,
      sellerCommission: Math.round(orderAmount * COMMISSION_SELLER),
      status: 'en attente de confirmation',
      buyerConfirmed: false, buyerConfirmedAt: null,
      flamesGiven: false,
      expiresAt: new Date(Date.now() + ORDER_DELAY_MS),
      createdAt: new Date()
    };
    const orderRef = await db.collection('orders').add(order);
    const orderId = orderRef.id;

    await db.collection('notifications').add({ userId: sellerId, message: `Nouvelle commande #${orderId.slice(0,8)} - ${orderAmount} FCFA`, type: 'new_order', read: false, orderId, createdAt: new Date() });

    res.json({ success: true, orderId, message: 'Commande creee avec succes ! Livraison sous 6h.', totalAmount, buyerCommission, sellerCommission: Math.round(orderAmount * COMMISSION_SELLER), expiresAt: order.expiresAt });
  } catch (error) {
    if (error.message === 'ARTICLE_RESERVED') return res.status(409).json({ success: false, message: 'Article déjà réservé' });
    if (error.message === 'ARTICLE_OUT_OF_STOCK') return res.status(409).json({ success: false, message: 'Article épuisé' });
    if (error.message === 'INSUFFICIENT_BALANCE') return res.status(400).json({ success: false, message: 'Solde insuffisant' });
    if (error.message === 'AMOUNT_INVALID') return res.status(400).json({ success: false, message: 'Montant invalide' });
    sendServerError(res, 'orders/create', error);
  }
});

app.post('/api/orders/confirm', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { orderId, confirmations } = req.body;
    const buyerId = req.userId;
    if (!orderId || !confirmations) return res.status(400).json({ success: false, message: 'Champs requis' });

    const required = ['recu', 'bon_etat', 'confirme'];
    for (const key of required) {
      if (!confirmations[key]) return res.status(400).json({ success: false, message: 'Tu dois cocher les 3 cases pour confirmer' });
    }

    const orderRef = db.collection('orders').doc(orderId);
    const orderDoc = await orderRef.get();
    if (!orderDoc.exists) return res.status(404).json({ success: false, message: 'Commande non trouvee' });
    const order = orderDoc.data();
    if (order.buyerId !== buyerId) return res.status(403).json({ success: false, message: 'Non autorise' });
    if (order.status !== 'en attente de confirmation') return res.status(400).json({ success: false, message: 'Commande deja traitee' });

    const now = new Date();
    const expiresAt = order.expiresAt.toDate ? order.expiresAt.toDate() : new Date(order.expiresAt);
    if (now > expiresAt) return res.status(400).json({ success: false, message: 'Delai expire, remboursement automatique' });

    const sellerCommission = order.sellerCommission || Math.round(order.amount * COMMISSION_SELLER);
    const buyerCommission = order.buyerCommission || Math.round(order.amount * COMMISSION_BUYER);
    const amountToSeller = order.amount - sellerCommission;
    const adminTotal = buyerCommission + sellerCommission;

    let sellerGetsOut = amountToSeller, sharePaid = 0, taskTo = null;
    await db.runTransaction(async (t) => {
      const freshOrderDoc = await t.get(orderRef);
      if (freshOrderDoc.data().status !== 'en attente de confirmation') throw new Error('ORDER_ALREADY_PROCESSED');

      const sellerRef = db.collection('users').doc(order.sellerId);
      const sellerDoc = await t.get(sellerRef);
      const sellerBalance = sellerDoc.data()?.walletBalance || 0;

      const adminRef = db.collection('users').doc(ADMIN_USER_ID);
      const adminDoc = await t.get(adminRef);
      const adminExists = adminDoc.exists;
      const adminBalance = adminExists ? (adminDoc.data().walletBalance || 0) : 0;

      // Mini entreprise : si une tâche de livraison a été envoyée, le livreur reçoit 25 % ou 50 % de la part du vendeur
      const fo = freshOrderDoc.data();
      const task = fo.deliveryTask && fo.deliveryTask.toUserId ? fo.deliveryTask : null;
      const share = task ? Math.round(amountToSeller * (Number(task.percent) || 25) / 100) : 0;
      const sellerGets = amountToSeller - share;
      let delRef = null, delBalance = 0;
      if (task) { delRef = db.collection('users').doc(task.toUserId); const dd = await t.get(delRef); delBalance = dd.data()?.walletBalance || 0; }
      sellerGetsOut = sellerGets; sharePaid = share; taskTo = task ? task.toUserId : null;
      t.update(sellerRef, { walletBalance: sellerBalance + sellerGets });
      if (task && delRef) t.update(delRef, { walletBalance: delBalance + share });

      if (!adminExists) {
        t.set(adminRef, {
          name: 'Administrateur BLK',
          email: 'admin@blk.com',
          phone: ADMIN_PHONE,
          walletBalance: adminTotal,
          photo: '',
          flames: 0,
          blockedUsers: [],
          online: false,
          createdAt: new Date()
        });
      } else {
        t.update(adminRef, { walletBalance: adminBalance + adminTotal });
      }

      t.update(db.collection('products').doc(order.articleId), { status: 'sold', soldAt: new Date(), soldTo: buyerId, orderId });

      t.update(orderRef, {
        status: 'livré',
        buyerConfirmed: true,
        buyerConfirmedAt: new Date(),
        confirmations,
        sellerReceived: sellerGets, deliveryPaid: share, deliveryTo: task ? task.toUserId : null,
        adminCommission: adminTotal,
        adminReceived: adminTotal,
        adminPhone: ADMIN_PHONE
      });
    });

    invalidateArticlesCache();
    await db.collection('notifications').add({ userId: order.sellerId, message: `Vente confirmee ! ${sellerGetsOut} FCFA credites sur ton wallet.`, type: 'sale_confirmed', read: false, orderId, createdAt: new Date() });
    if (taskTo && sharePaid > 0) await db.collection('notifications').add({ userId: taskTo, message: `Livraison confirmee ! ${sharePaid} FCFA credites sur ton wallet.`, type: 'sale_confirmed', read: false, orderId, createdAt: new Date() });
    await db.collection('notifications').add({ userId: order.buyerId, message: `Commande #${orderId.slice(0,8)} confirmee avec succes.`, type: 'order_confirmed', read: false, orderId, createdAt: new Date() });

    // La commission (achat + vente) vient d'être créditée sur le wallet admin.
    // On déclenche tout de suite le virement automatique vers ADMIN_PHONE (en arrière-plan,
    // sans bloquer la réponse au client).
    autoWithdrawAdmin().catch(err => console.error('autoWithdrawAdmin déclenché après confirmation (échec, sera retenté plus tard):', err.message));

    res.json({ success: true, message: 'Commande confirmee !', sellerReceived: amountToSeller, adminCommission: adminTotal });
  } catch (error) {
    if (error.message === 'ORDER_ALREADY_PROCESSED') return res.status(400).json({ success: false, message: 'Commande déjà traitée' });
    sendServerError(res, 'orders/confirm', error);
  }
});

app.get('/api/orders/:userId', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { userId } = req.params;
    if (userId !== req.userId && userId !== ADMIN_USER_ID) return res.status(403).json({ success: false, message: 'Non autorisé' });
    const orders = [];

    const [buyerSnapshot, sellerSnapshot] = await Promise.all([
      db.collection('orders').where('buyerId', '==', userId).get(),
      db.collection('orders').where('sellerId', '==', userId).get()
    ]);

    const allDocs = [...buyerSnapshot.docs];
    sellerSnapshot.docs.forEach(d => { if (!allDocs.find(x => x.id === d.id)) allDocs.push(d); });

    const articleIds = [...new Set(allDocs.map(d => d.data().articleId).filter(Boolean))];
    const otherUserIds = [...new Set(allDocs.map(d => d.data().buyerId === userId ? d.data().sellerId : d.data().buyerId).filter(Boolean))];

    const [articleDocs, userDocs] = await Promise.all([
      Promise.all(articleIds.map(id => db.collection('products').doc(id).get())),
      Promise.all(otherUserIds.map(id => db.collection('users').doc(id).get()))
    ]);
    const articlesById = {};
    articleDocs.forEach(d => { if (d.exists) articlesById[d.id] = d.data(); });
    const usersById = {};
    userDocs.forEach(d => { if (d.exists) usersById[d.id] = d.data(); });

    allDocs.forEach(doc => {
      const order = doc.data();
      const article = articlesById[order.articleId];
      const otherId = order.buyerId === userId ? order.sellerId : order.buyerId;
      const otherUser = usersById[otherId];
      const entry = { id: doc.id, ...order, article: article ? { title: article.title, image: article.image, price: article.price } : null };
      if (order.buyerId === userId) entry.seller = otherUser ? { name: otherUser.name, photo: otherUser.photo || '' } : null;
      else entry.buyer = otherUser ? { name: otherUser.name, photo: otherUser.photo || '' } : null;
      orders.push(entry);
    });

    orders.sort((a, b) => {
      const dateA = a.createdAt?.toDate?.() || new Date(a.createdAt);
      const dateB = b.createdAt?.toDate?.() || new Date(b.createdAt);
      return dateB - dateA;
    });

    res.json(orders.slice(0, 200));
  } catch (error) {
    sendServerError(res, 'orders/list', error);
  }
});

app.post('/api/orders/cancel/:orderId', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { orderId } = req.params;
    const userId = req.userId;
    const orderRef = db.collection('orders').doc(orderId);
    const orderDoc = await orderRef.get();
    if (!orderDoc.exists) return res.status(404).json({ success: false, message: 'Commande non trouvee' });
    const order = orderDoc.data();
    if (order.buyerId !== userId && order.sellerId !== userId) return res.status(403).json({ success: false, message: 'Non autorise' });
    const now = new Date();
    const createdAt = order.createdAt.toDate ? order.createdAt.toDate() : new Date(order.createdAt);
    const hoursSinceCreation = (now - createdAt) / (1000 * 60 * 60);
    if (hoursSinceCreation > 2) return res.status(400).json({ success: false, message: 'Delai de 2h depasse. Annulation impossible.' });

    await db.runTransaction(async (t) => {
      const freshOrderDoc = await t.get(orderRef);
      if (freshOrderDoc.data().status !== 'en attente de confirmation') throw new Error('ORDER_ALREADY_PROCESSED');
      const buyerRef = db.collection('users').doc(order.buyerId);
      const buyerDoc = await t.get(buyerRef);
      const buyerBalance = buyerDoc.data()?.walletBalance || 0;
      t.update(buyerRef, { walletBalance: buyerBalance + order.totalAmount });
      t.update(db.collection('products').doc(order.articleId), order.isLive ? { status: 'live_closed', reservedAt: null, reservedBy: null } : { status: 'active', reservedAt: null, reservedBy: null, stock: admin.firestore.FieldValue.increment(1) });
      t.update(orderRef, { status: 'annulé', cancelledAt: new Date(), cancelledBy: userId });
    });

    invalidateArticlesCache();
    res.json({ success: true, message: 'Commande annulee et remboursee', refunded: order.totalAmount });
  } catch (error) {
    if (error.message === 'ORDER_ALREADY_PROCESSED') return res.status(400).json({ success: false, message: 'Commande déjà traitée' });
    sendServerError(res, 'orders/cancel', error);
  }
});

async function autoExpireOrders() {
  if (!firebaseReady) return;
  try {
    const now = new Date();
    const snapshot = await db.collection('orders').where('status', '==', 'en attente de confirmation').get();
    for (const doc of snapshot.docs) {
      const order = doc.data();
      const expiresAt = order.expiresAt?.toDate ? order.expiresAt.toDate() : new Date(order.expiresAt);
      if (now > expiresAt) {
        await db.runTransaction(async (t) => {
          const freshOrderDoc = await t.get(doc.ref);
          if (freshOrderDoc.data().status !== 'en attente de confirmation') return;
          const buyerRef = db.collection('users').doc(order.buyerId);
          const buyerDoc = await t.get(buyerRef);
          const buyerBalance = buyerDoc.data()?.walletBalance || 0;
          t.update(buyerRef, { walletBalance: buyerBalance + order.totalAmount });
          t.update(db.collection('products').doc(order.articleId), order.isLive ? { status: 'live_closed', reservedAt: null, reservedBy: null } : { status: 'active', reservedAt: null, reservedBy: null, stock: admin.firestore.FieldValue.increment(1) });
          t.update(doc.ref, { status: 'expiré', expiredAt: new Date() });
        });
        invalidateArticlesCache();
        await db.collection('notifications').add({ userId: order.buyerId, message: 'Ta commande a expire, tu as ete rembourse.', type: 'order_expired', read: false, orderId: doc.id, createdAt: new Date() });
      }
    }
  } catch (error) { console.error('Erreur autoExpireOrders:', error.message); }
}
setInterval(() => { autoExpireOrders().catch(err => console.error('autoExpireOrders (non gérée):', err.message)); }, 5 * 60 * 1000);

// ==================== FLAMMES ====================
app.post('/api/flames', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { sellerId, orderId } = req.body;
    const buyerId = req.userId;
    if (!sellerId) return res.status(400).json({ success: false, message: 'sellerId requis' });
    if (sellerId === buyerId) return res.status(400).json({ success: false, message: 'Vous ne pouvez pas vous donner une flamme' });

    let existing;
    if (orderId) {
      // Une flamme possible par commande : l'acheteur peut en redonner à chaque nouvel achat chez le même vendeur.
      const orderDoc = await db.collection('orders').doc(orderId).get();
      if (!orderDoc.exists) return res.status(404).json({ success: false, message: 'Commande introuvable' });
      const o = orderDoc.data();
      if (o.buyerId !== buyerId || o.sellerId !== sellerId) return res.status(403).json({ success: false, message: 'Non autorisé' });
      if (o.status !== 'livré') return res.status(400).json({ success: false, message: "Confirme d'abord la réception de la commande." });
      if (o.flamesGiven) return res.status(400).json({ success: false, message: 'Flamme deja donnee pour cette commande' });
      existing = await db.collection('flames').where('orderId', '==', orderId).where('buyerId', '==', buyerId).get();
    } else {
      existing = await db.collection('flames').where('sellerId', '==', sellerId).where('buyerId', '==', buyerId).get();
    }
    if (!existing.empty) return res.status(400).json({ success: false, message: 'Flamme deja donnee' });

    await db.collection('flames').add({ sellerId, buyerId, orderId: orderId || null, createdAt: new Date() });
    const userRef = db.collection('users').doc(sellerId);
    await userRef.set({ flames: admin.firestore.FieldValue.increment(1) }, { merge: true });
    const updated = await userRef.get();
    const newFlames = updated.data()?.flames || 0;

    if (orderId) {
      try { await db.collection('orders').doc(orderId).update({ flamesGiven: true }); }
      catch (e) { console.error('[flames] maj flamesGiven ignorée:', e.message); }
    }

    await db.collection('notifications').add({ userId: sellerId, message: 'Tu as recu une flamme !', type: 'flame_received', read: false, orderId: orderId || null, createdAt: new Date() });

    res.json({ success: true, flames: newFlames });
  } catch (error) { sendServerError(res, 'flames/give', error); }
});

app.get('/api/flames/:userId', async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { userId } = req.params;
    const doc = await db.collection('users').doc(userId).get();
    res.json({ flames: doc.data()?.flames || 0 });
  } catch (error) { sendServerError(res, 'flames/get', error); }
});

// ==================== STATISTIQUES ====================
app.get('/api/stats/:userId', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { userId } = req.params;
    if (userId !== req.userId && userId !== ADMIN_USER_ID) return res.status(403).json({ success: false, message: 'Non autorisé' });
    const articlesSnapshot = await db.collection('products').where('sellerId', '==', userId).where('status', '==', 'active').get();
    const ordersSnapshot = await db.collection('orders').where('sellerId', '==', userId).where('status', '==', 'livré').get();
    let totalSales = 0, totalRevenue = 0;
    ordersSnapshot.forEach(doc => {
      const order = doc.data();
      totalSales++;
      totalRevenue += order.sellerReceived || (order.amount - (order.amount * COMMISSION_SELLER));
    });
    const purchasesSnapshot = await db.collection('orders').where('buyerId', '==', userId).where('status', '==', 'livré').get();
    let totalPurchases = 0, totalSpent = 0;
    purchasesSnapshot.forEach(doc => {
      const order = doc.data();
      totalPurchases++;
      totalSpent += order.totalAmount || order.amount;
    });
    const history = {};
    ordersSnapshot.forEach(doc => {
      const order = doc.data();
      const date = order.createdAt?.toDate?.() || new Date(order.createdAt);
      const month = `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}`;
      if (!history[month]) history[month] = { ventes: 0, revenu: 0 };
      history[month].ventes++;
      history[month].revenu += order.sellerReceived || (order.amount - (order.amount * COMMISSION_SELLER));
    });
    const historyArray = Object.keys(history).sort().map(month => ({ month, ventes: history[month].ventes, revenu: Math.round(history[month].revenu) }));
    res.json({ success: true, data: { totalArticles: articlesSnapshot.size, totalSales, totalRevenue: Math.round(totalRevenue), totalPurchases, totalSpent, history: historyArray } });
  } catch (error) { sendServerError(res, 'stats', error); }
});

// ==================== MESSAGES ====================
app.post('/api/messages/read', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false });
  try {
    const contactId = String(req.body.contactId || '');
    if (!contactId) return res.status(400).json({ success: false, message: 'contactId manquant' });
    const snapshot = await db.collection('messages').where('participants', 'array-contains', req.userId).get();
    const batch = db.batch(); let n = 0;
    snapshot.forEach(doc => {
      const m = doc.data();
      if (n < 400 && m.receiverId === req.userId && m.senderId === contactId && !m.read) { batch.update(doc.ref, { read: true }); n++; }
    });
    if (n > 0) await batch.commit();
    res.json({ success: true, marked: n });
  } catch (e) { console.error('Erreur marquage messages lus:', e.message); res.status(500).json({ success: false }); }
});

app.get('/api/messages/:userId', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { userId } = req.params;
    if (userId !== req.userId) return res.status(403).json({ success: false, message: 'Non autorisé' });
    const snapshot = await db.collection('messages').where('participants', 'array-contains', userId).get();
    let messages = [];
    snapshot.forEach(doc => messages.push({ id: doc.id, ...doc.data() }));

    messages = messages.filter(m => !(m.deletedFor || []).includes(userId));
    // Les messages ne sont PLUS marqués « lus » ici : seulement quand la discussion est ouverte (voir /api/messages/read)

    messages.sort((a, b) => {
      const dateA = a.createdAt?.toDate?.() || new Date(a.createdAt);
      const dateB = b.createdAt?.toDate?.() || new Date(b.createdAt);
      return dateB - dateA;
    });
    messages = messages.slice(0, 200);
    res.json({ success: true, data: messages });
  } catch (error) { sendServerError(res, 'messages/list', error); }
});

app.post('/api/messages', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { receiverId, text, audioUrl, audioDuration } = req.body;
    const senderId = req.userId;
    if (!receiverId || (!text && !audioUrl)) return res.status(400).json({ success: false, message: 'Message ou audio requis' });
    if (text && String(text).length > 2000) return res.status(400).json({ success: false, message: 'Message trop long' });

    const senderDoc = await db.collection('users').doc(senderId).get();
    const senderName = senderDoc.data()?.name || 'Anonyme';
    const senderPhoto = senderDoc.data()?.photo || '';

    const receiverDoc = await db.collection('users').doc(receiverId).get();
    const blockedUsers = receiverDoc.data()?.blockedUsers || [];
    if (blockedUsers.includes(senderId)) return res.status(403).json({ success: false, message: 'Vous etes bloque par ce destinataire' });
    const senderBlocked = senderDoc.data()?.blockedUsers || [];
    if (senderBlocked.includes(receiverId)) return res.status(403).json({ success: false, message: 'Tu as bloqué ce contact. Débloque-le pour lui écrire.' });

    const message = {
      senderId, receiverId, text: text || '', audioUrl: audioUrl || '', audioDuration: audioDuration || 0,
      senderName, senderPhoto,
      receiverName: receiverDoc.exists ? (receiverDoc.data().name || 'Utilisateur') : 'Utilisateur',
      receiverPhoto: receiverDoc.exists ? (receiverDoc.data().photo || '') : '',
      participants: [senderId, receiverId], read: false, createdAt: new Date()
    };
    const docRef = await db.collection('messages').add(message);
    await db.collection('notifications').add({ userId: receiverId, message: `Nouveau message de ${senderName}`, type: 'new_message', read: false, messageId: docRef.id, createdAt: new Date() });
    sendPushToUser(receiverId, { title: senderName, body: text ? String(text).slice(0, 140) : '🎤 Message vocal', tag: 'msg-' + senderId, senderId, senderName })
      .catch(err => console.error('[push] envoi ignoré:', err.message));
    res.json({ success: true, id: docRef.id });
  } catch (error) { sendServerError(res, 'messages/send', error); }
});

// ==================== SUPPRESSION D'UNE DISCUSSION (de ton côté uniquement) ====================
app.post('/api/messages/delete-conversation', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { contactId } = req.body;
    if (!contactId) return res.status(400).json({ success: false, message: 'contactId requis' });
    const snapshot = await db.collection('messages').where('participants', 'array-contains', req.userId).get();
    const docs = snapshot.docs.filter(d => { const m = d.data(); return m.senderId === contactId || m.receiverId === contactId; });
    for (let i = 0; i < docs.length; i += 400) {
      const batch = db.batch();
      docs.slice(i, i + 400).forEach(d => batch.update(d.ref, { deletedFor: admin.firestore.FieldValue.arrayUnion(req.userId) }));
      await batch.commit();
    }
    res.json({ success: true, deleted: docs.length });
  } catch (error) { sendServerError(res, 'messages/delete-conversation', error); }
});

// ==================== NOTIFICATIONS PUSH (application fermée) ====================
let pushReady = false;
let vapidPublicKey = null;
async function initPush() {
  if (!webpush || !firebaseReady) return;
  const ref = db.collection('config').doc('vapid');
  const snap = await ref.get();
  let keys;
  if (snap.exists && snap.data().publicKey && snap.data().privateKey) keys = snap.data();
  else {
    keys = webpush.generateVAPIDKeys();
    await ref.set({ publicKey: keys.publicKey, privateKey: keys.privateKey, createdAt: new Date() });
  }
  webpush.setVapidDetails('mailto:admin@blk.com', keys.publicKey, keys.privateKey);
  vapidPublicKey = keys.publicKey;
  pushReady = true;
  console.log('Notifications push prêtes');
}
function pushDocId(endpoint) { return crypto.createHash('sha256').update(String(endpoint)).digest('hex'); }

app.get('/api/push/key', (req, res) => {
  if (!pushReady) return res.json({ success: false, message: 'Notifications non disponibles' });
  res.json({ success: true, publicKey: vapidPublicKey });
});
app.post('/api/push/subscribe', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const sub = req.body && req.body.subscription;
    if (!sub || !sub.endpoint || !sub.keys) return res.status(400).json({ success: false, message: 'Abonnement invalide' });
    await db.collection('pushSubscriptions').doc(pushDocId(sub.endpoint)).set({ userId: req.userId, subscription: sub, updatedAt: new Date() });
    res.json({ success: true });
  } catch (error) { sendServerError(res, 'push/subscribe', error); }
});
app.post('/api/push/unsubscribe', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const endpoint = req.body && req.body.endpoint;
    if (endpoint) await db.collection('pushSubscriptions').doc(pushDocId(endpoint)).delete();
    res.json({ success: true });
  } catch (error) { sendServerError(res, 'push/unsubscribe', error); }
});
async function sendPushToUser(userId, payload) {
  if (!pushReady || !userId) return;
  const snap = await db.collection('pushSubscriptions').where('userId', '==', userId).get();
  const body = JSON.stringify(payload);
  await Promise.all(snap.docs.map(async (d) => {
    try { await webpush.sendNotification(d.data().subscription, body, { TTL: 86400 }); }
    catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) await d.ref.delete();
      else console.error('[push]', err.statusCode || '', err.body || err.message);
    }
  }));
}

// ==================== SUPPRESSION DU COMPTE ====================
app.post('/api/account/delete', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { password, confirmed, confirmText } = req.body;
    if (!confirmed || String(confirmText || '').trim().toUpperCase() !== 'SUPPRIMER') {
      return res.status(400).json({ success: false, message: 'Tu dois accepter les conditions et taper SUPPRIMER.' });
    }
    const userId = req.userId;
    const userRef = db.collection('users').doc(userId);
    const doc = await userRef.get();
    if (!doc.exists) return res.status(404).json({ success: false, message: 'Compte introuvable' });
    const u = doc.data();

    if (u.password) {
      const ok = password ? await bcrypt.compare(String(password), u.password) : false;
      if (!ok) return res.status(401).json({ success: false, message: 'Mot de passe incorrect.' });
    }
    if ((u.walletBalance || 0) > 0) {
      return res.status(400).json({ success: false, message: `Retire d'abord ton solde (${u.walletBalance} FCFA) vers ton Mobile Money, puis réessaie.` });
    }
    const [asBuyer, asSeller] = await Promise.all([
      db.collection('orders').where('buyerId', '==', userId).get(),
      db.collection('orders').where('sellerId', '==', userId).get()
    ]);
    const pending = [...asBuyer.docs, ...asSeller.docs].filter(d => d.data().status === 'en attente de confirmation');
    if (pending.length > 0) {
      return res.status(400).json({ success: false, message: `Tu as ${pending.length} commande(s) en cours. Termine-les avant de supprimer ton compte.` });
    }

    // Articles retirés de la vente
    const prods = await db.collection('products').where('sellerId', '==', userId).get();
    for (let i = 0; i < prods.docs.length; i += 400) {
      const batch = db.batch();
      prods.docs.slice(i, i + 400).forEach(d => batch.update(d.ref, { status: 'inactive', sellerDeleted: true }));
      await batch.commit();
    }
    // Discussions supprimées de son côté
    const msgs = await db.collection('messages').where('participants', 'array-contains', userId).get();
    for (let i = 0; i < msgs.docs.length; i += 400) {
      const batch = db.batch();
      msgs.docs.slice(i, i + 400).forEach(d => batch.update(d.ref, { deletedFor: admin.firestore.FieldValue.arrayUnion(userId) }));
      await batch.commit();
    }
    // Notifications téléphone
    const subs = await db.collection('pushSubscriptions').where('userId', '==', userId).get();
    await Promise.all(subs.docs.map(d => d.ref.delete()));

    // Le compte est anonymisé : plus de nom, e-mail, téléphone ni photo
    await userRef.set({
      name: 'Compte supprimé', email: '', phone: '', photo: '', password: '', walletBalance: 0, flames: 0,
      blockedUsers: [], online: false, sessionId: null, deleted: true, deletedAt: new Date()
    }, { merge: true });
    sessionCache.delete(userId);
    invalidateArticlesCache();
    res.json({ success: true });
  } catch (error) { sendServerError(res, 'account/delete', error); }
});

// ==================== CONNEXION / INSCRIPTION PAR WHATSAPP ====================
// Principe : l'app crée un code, ouvre WhatsApp avec un message déjà écrit ("Mon code : BLK-XXXXXXXX"),
// la personne appuie sur Envoyer. WhatsApp nous transmet son numéro (vérifié) et son nom de profil.
const WA_NUMBER = String(process.env.WHATSAPP_NUMBER || '').replace(/\D/g, '');
const WA_VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN || '';
const WA_APP_SECRET = process.env.WHATSAPP_APP_SECRET || '';
const WA_TOKEN = process.env.WHATSAPP_TOKEN || '';
const WA_PHONE_ID = process.env.WHATSAPP_PHONE_ID || '';
const WA_CODE_TTL_MS = 10 * 60 * 1000;
function waEnabled() { return !!(WA_NUMBER && WA_VERIFY_TOKEN && WA_APP_SECRET && firebaseReady); }

function waPhoneVariants(phone) {
  const digits = String(phone).replace(/\D/g, '');
  const rest = digits.startsWith('242') ? digits.slice(3) : digits;
  const rest9 = rest.length === 8 ? '0' + rest : rest;
  return [...new Set([digits, '+' + digits, rest, rest9, '242' + rest9, '+242' + rest9])].filter(Boolean);
}
function waVerifySignature(rawBody, header, secret) {
  if (!secret || !header) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody || Buffer.from('')).digest('hex');
  const a = Buffer.from(String(header)), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
async function waFindOrCreateUser(phoneDigits, waName) {
  for (const v of waPhoneVariants(phoneDigits)) {
    const snap = await db.collection('users').where('phone', '==', v).limit(5).get();
    const found = snap.docs.find(d => !d.data().deleted);
    if (found) return { userId: found.id, isNew: false };
  }
  const ref = db.collection('users').doc();
  await ref.set({
    name: waName || 'Membre BLK', email: '', password: '', phone: phoneDigits, photo: '',
    walletBalance: 0, flames: 0, blockedUsers: [], online: true, authMethod: 'whatsapp', createdAt: new Date()
  });
  return { userId: ref.id, isNew: true };
}
async function waSendText(to, body) {
  if (!WA_TOKEN || !WA_PHONE_ID) return;
  try {
    await axios.post(`https://graph.facebook.com/v20.0/${WA_PHONE_ID}/messages`,
      { messaging_product: 'whatsapp', to, type: 'text', text: { body } },
      { headers: { Authorization: `Bearer ${WA_TOKEN}` }, timeout: 10000 });
  } catch (e) { console.error('[whatsapp] message de bienvenue ignoré:', e.response?.data || e.message); }
}

app.get('/api/auth/whatsapp/config', (req, res) => res.json({ success: true, enabled: waEnabled() }));

app.post('/api/auth/whatsapp/start', async (req, res) => {
  if (!waEnabled()) return res.status(503).json({ success: false, message: 'Connexion WhatsApp non disponible pour le moment.' });
  try {
    const code = 'BLK-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    await db.collection('waSessions').doc(code).set({ status: 'pending', createdAt: new Date() });
    const text = `Bonjour BLK ! Mon code : ${code}`;
    res.json({ success: true, code, link: `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(text)}` });
  } catch (error) { sendServerError(res, 'whatsapp/start', error); }
});

app.get('/api/auth/whatsapp/status', async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const code = String(req.query.code || '').toUpperCase();
    if (!/^BLK-[A-F0-9]{8}$/.test(code)) return res.status(400).json({ success: false, message: 'Code invalide' });
    const ref = db.collection('waSessions').doc(code);
    const snap = await ref.get();
    if (!snap.exists) return res.json({ success: true, status: 'unknown' });
    const s = snap.data();
    const created = s.createdAt && s.createdAt.toDate ? s.createdAt.toDate() : new Date(s.createdAt);
    if (s.status !== 'verified') {
      return res.json({ success: true, status: (Date.now() - created.getTime() > WA_CODE_TTL_MS) ? 'expired' : 'pending' });
    }
    await ref.delete(); // un code ne sert qu'une fois
    const userDoc = await db.collection('users').doc(s.userId).get();
    const u = userDoc.data() || {};
    const sid = await newSession(s.userId);
    const token = jwt.sign({ userId: s.userId, email: u.email || '', sid }, JWT_SECRET, { expiresIn: '30d' });
    res.json({ success: true, status: 'verified', token, userId: s.userId, isNew: !!s.isNew,
      user: { id: s.userId, name: u.name || 'Membre BLK', email: u.email || '', phone: u.phone || '' } });
  } catch (error) { sendServerError(res, 'whatsapp/status', error); }
});

// Vérification de l'adresse du webhook par Meta
app.get('/api/whatsapp/webhook', (req, res) => {
  if (req.query['hub.mode'] === 'subscribe' && WA_VERIFY_TOKEN && req.query['hub.verify_token'] === WA_VERIFY_TOKEN) {
    return res.status(200).send(req.query['hub.challenge']);
  }
  res.sendStatus(403);
});

// Messages reçus sur le numéro WhatsApp de BLK
app.post('/api/whatsapp/webhook', async (req, res) => {
  if (!waVerifySignature(req.rawBody, req.headers['x-hub-signature-256'], WA_APP_SECRET)) return res.sendStatus(403);
  res.sendStatus(200);
  try {
    if (!firebaseReady) return;
    for (const entry of (req.body.entry || [])) {
      for (const change of (entry.changes || [])) {
        const value = change.value || {};
        const contacts = value.contacts || [];
        for (const m of (value.messages || [])) {
          if (m.type !== 'text') continue;
          const match = String((m.text && m.text.body) || '').toUpperCase().match(/BLK-([A-F0-9]{8})/);
          if (!match) continue;
          const ref = db.collection('waSessions').doc('BLK-' + match[1]);
          const snap = await ref.get();
          if (!snap.exists) continue;
          const s = snap.data();
          const created = s.createdAt && s.createdAt.toDate ? s.createdAt.toDate() : new Date(s.createdAt);
          if (s.status !== 'pending' || Date.now() - created.getTime() > WA_CODE_TTL_MS) continue;
          const phone = String(m.from || '').replace(/\D/g, '');
          if (!phone) continue;
          const contact = contacts.find(c => c.wa_id === m.from) || contacts[0] || {};
          const waName = (contact.profile && contact.profile.name) ? String(contact.profile.name).slice(0, 60) : '';
          const { userId, isNew } = await waFindOrCreateUser(phone, waName);
          await ref.update({ status: 'verified', userId, isNew, verifiedAt: new Date() });
          const first = (waName || '').split(' ')[0] || 'toi';
          waSendText(phone, isNew
            ? `Bienvenue sur BLK Marketplace, ${first} ! 🎉 Ton compte est prêt : retourne sur l'application.`
            : `Content de te revoir, ${first} ! Retourne sur l'application BLK, tu es connecté(e).`);
        }
      }
    }
  } catch (error) { console.error('[whatsapp/webhook]', error.message); }
});

// ==================== NOTIFICATIONS ====================
app.get('/api/notifications/:userId', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { userId } = req.params;
    if (userId !== req.userId) return res.status(403).json({ success: false, message: 'Non autorisé' });
    const snapshot = await db.collection('notifications').where('userId', '==', userId).get();
    let notifications = [];
    snapshot.forEach(doc => notifications.push({ id: doc.id, ...doc.data() }));
    notifications.sort((a, b) => {
      const dateA = a.createdAt?.toDate?.() || new Date(a.createdAt);
      const dateB = b.createdAt?.toDate?.() || new Date(b.createdAt);
      return dateB - dateA;
    });
    notifications = notifications.slice(0, 50);
    res.json({ success: true, data: notifications });
  } catch (error) { sendServerError(res, 'notifications/list', error); }
});

app.post('/api/notifications/read/:id', authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Firebase non disponible' });
  try {
    const { id } = req.params;
    await db.collection('notifications').doc(id).update({ read: true });
    res.json({ success: true });
  } catch (error) { sendServerError(res, 'notifications/read', error); }
});

// ==================== ADMIN: RETRAIT AUTOMATIQUE ====================
let adminWithdrawing = false;
async function autoWithdrawAdmin() {
  if (!firebaseReady || !YABETOO_SECRET || adminWithdrawing) return;
  adminWithdrawing = true;
  try {
    const adminRef = db.collection('users').doc(ADMIN_USER_ID);
    const adminDoc = await adminRef.get();
    if (!adminDoc.exists) {
      await ensureAdminDocument();
      return;
    }
    const balance = adminDoc.data().walletBalance || 0;
    if (balance <= 0) return;

    const formattedPhone = formatPhoneForYabetoo(ADMIN_PHONE);
    console.log(`Tentative de retrait automatique pour admin: ${balance} FCFA vers ${formattedPhone}`);
    const operatorName = 'mtn'; // change en 'airtel' si le numéro est Airtel Money

    const disbursementResponse = await axios.post(
      `${YABETOO_API_BASE}/disbursements`,
      {
        amount: balance,
        currency: 'XAF',
        first_name: 'Admin',
        last_name: 'BLK',
        payment_method_data: {
          type: 'momo',
          momo: {
            msisdn: formattedPhone,
            country: 'cg',
            operator_name: operatorName
          }
        }
      },
      { headers: { 'Authorization': `Bearer ${YABETOO_SECRET}`, 'Content-Type': 'application/json' } }
    );

    const disbursement = disbursementResponse.data;
    console.log('Disbursement admin créé:', disbursement);

    // On décrémente uniquement le montant réellement envoyé à Yabetoo, pour ne pas
    // écraser un solde qui aurait pu changer entre-temps (nouvelle commission arrivée).
    await adminRef.update({ walletBalance: admin.firestore.FieldValue.increment(-balance) });
    await db.collection('transactions').add({
      userId: ADMIN_USER_ID,
      amount: balance,
      phone: formattedPhone,
      operator: operatorName,
      yabetooDisbursementId: disbursement.id || null,
      type: 'withdraw_auto',
      status: 'pending',
      description: 'Retrait automatique commissions',
      createdAt: new Date()
    });
  } catch (error) {
    console.error('Erreur autoWithdrawAdmin:', error.response?.data || error.message);
  } finally {
    adminWithdrawing = false;
  }
}

setTimeout(() => {
  autoWithdrawAdmin().catch(err => console.error('autoWithdrawAdmin (non gérée):', err.message));
}, 10000);
setInterval(() => {
  autoWithdrawAdmin().catch(err => console.error('autoWithdrawAdmin (non gérée):', err.message));
}, AUTO_WITHDRAW_INTERVAL_MS);

if (firebaseReady) {
  initPush().catch(err => console.error('initPush a échoué (le serveur continue de tourner):', err.message));
  ensureAdminDocument()
    .then(() => console.log('Admin document prêt'))
    .catch(err => console.error('ensureAdminDocument a échoué (le serveur continue de tourner):', err.message));
}

process.on('unhandledRejection', (reason) => {
  console.error('Promesse rejetée non gérée (ignorée, le serveur continue de tourner):', reason);
});

// ==================== VÉRIFICATION DU CODE SECRET (changer de compte) ====================
app.post('/api/auth/pin/verify', authLimiter, authenticate, async (req, res) => {
  if (!firebaseReady) return res.status(500).json({ success: false, message: 'Service indisponible' });
  try {
    const ref = db.collection('users').doc(req.userId);
    const snap = await ref.get(); const d = snap.data() || {};
    if (!d.pinHash) return res.json({ success: true, noPin: true });
    const r = await verifyUserPin(ref, d, req.body.pin);
    if (!r.ok) return pinFailure(res, r);
    res.json({ success: true });
  } catch (error) { sendServerError(res, 'auth/pin/verify', error); }
});

// ==================== MINI ENTREPRISES ====================
require('./groups')(app, { admin, getDb: () => db, isReady: () => firebaseReady, authenticate, push: (uid, p) => sendPushToUser(uid, p) });

// ==================== LIVES ====================
require('./live')(app, {
  admin, getDb: () => db, isReady: () => firebaseReady, authenticate, requirePin, push: (uid, p) => sendPushToUser(uid, p),
  parseAmount, commissionBuyer: COMMISSION_BUYER, commissionSeller: COMMISSION_SELLER, orderDelayMs: ORDER_DELAY_MS,
  categories: ALLOWED_CATEGORIES, invalidateCache: invalidateArticlesCache, rateLimit, AgoraToken,
  autoWithdrawAdmin: () => autoWithdrawAdmin()
});

app.listen(PORT, () => {
  console.log(`Serveur demarre sur le port ${PORT}`);
});
