// security.js : reCAPTCHA, code secret à 8 chiffres (5 essais puis compte bloqué), numéros uniques, limites
const axios = require('axios');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');

const LOCK_MS = 14 * 3600 * 1000;
const lockedBody = (until) => ({ success: false, locked: true, until, message: 'Trop d’erreurs de code. Réessaie quand le compte à rebours est terminé.' });

module.exports = function (app, { getDb }) {
  const db = () => getDb();
  const msg = (m) => ({ success: false, message: m });
  const lim = (o) => rateLimit(Object.assign({ standardHeaders: true, legacyHeaders: false }, o));
  const uidOf = (req) => { try { return jwt.verify(String(req.headers.authorization || '').split(' ')[1], process.env.JWT_SECRET).userId; } catch (e) { return null; } };
  app.disable('x-powered-by');
  app.get('/api/security/config', (req, res) => res.json({ recaptchaSiteKey: process.env.RECAPTCHA_SITE_KEY || '', turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || '' }));

  // ---- Limites
  app.post(['/api/auth/login', '/api/auth/recover/verify', '/api/auth/google', '/api/auth/pin/verify'],
    lim({ windowMs: 15 * 60 * 1000, max: 100, skipSuccessfulRequests: true, message: msg('Trop de tentatives depuis cette connexion. Réessaie plus tard.') }));
  app.post(['/api/auth/register', '/api/auth/google/register', '/api/auth/whatsapp/start'],
    lim({ windowMs: 3600000, max: 10, skipFailedRequests: true, message: msg('Trop de comptes créés depuis cette connexion. Réessaie dans une heure.') }));
  app.post('/api/auth/recover/request', lim({ windowMs: 3600000, max: 10, message: msg('Trop de codes demandés. Réessaie dans une heure.') }));

  // ---- « Je ne suis pas un robot » : Google reCAPTCHA et/ou Cloudflare Turnstile (selon les clés présentes)
  async function check(url, secret, token, ip) {
    const r = await axios.post(url, new URLSearchParams({ secret, response: token, remoteip: ip }).toString(), { timeout: 8000 });
    if (!(r.data && r.data.success)) console.warn('[security] anti-robot refusé :', url.split('/')[2], JSON.stringify(r.data['error-codes'] || []));
    return !!(r.data && r.data.success);
  }
  async function captcha(req, res, next) {
    const rc = process.env.RECAPTCHA_SECRET, cf = process.env.TURNSTILE_SECRET, b = req.body || {};
    if (!rc && !cf) { console.warn('[security] aucune clé anti-robot : connexion/inscription NON protégées'); return next(); }
    try {
      if (rc) {
        if (!b.captcha) return res.status(400).json(msg('Coche la case « Je ne suis pas un robot » (Google).'));
        if (!(await check('https://www.google.com/recaptcha/api/siteverify', rc, String(b.captcha), req.ip))) return res.status(400).json(msg('Vérification anti-robot Google échouée, réessaie.'));
      }
      if (cf) {
        if (!b.captchaCf) return res.status(400).json(msg('Termine la vérification Cloudflare.'));
        if (!(await check('https://challenges.cloudflare.com/turnstile/v0/siteverify', cf, String(b.captchaCf), req.ip))) return res.status(400).json(msg('Vérification Cloudflare échouée, réessaie.'));
      }
      next();
    } catch (e) {
      console.error('[security] anti-robot :', e.message);
      res.status(503).json(msg('Vérification anti-robot indisponible, réessaie.'));
    }
  }
  app.post(['/api/auth/login', '/api/auth/register', '/api/auth/google/register'], captcha);

  // ---- Live : l'acheteur fixe une heure de rendez-vous, dans les 6 heures au plus
  app.post(/^\/api\/lives\/[^/]+\/items\/[^/]+\/reserve$/, (req, res, next) => {
    const b = req.body || {}, t = Number(b.rdv), now = Date.now();
    if (!t || t < now - 60000 || t > now + 6 * 3600000 + 60000) return res.status(400).json(msg('Choisis une heure de rendez-vous dans les 6 prochaines heures.'));
    const label = String(b.rdvLabel || '').replace(/[<>"]/g, '').slice(0, 40);
    b.details = ('RDV ' + label + ' — ' + String(b.details || '')).slice(0, 200);
    next();
  });

  // ---- Un numéro = un seul compte
  const variants = (p) => {
    const d = String(p || '').replace(/\D/g, ''); if (d.length < 8) return [];
    const rest = d.startsWith('242') ? d.slice(3) : d, r9 = rest.length === 8 ? '0' + rest : rest;
    return [...new Set([d, '+' + d, rest, r9, '242' + r9, '+242' + r9, String(p).trim()])];
  };
  async function taken(phone, except) {
    for (const v of variants(phone)) {
      const s = await db().collection('users').where('phone', '==', v).limit(3).get();
      if (s.docs.some((d) => d.id !== except && !d.data().deleted)) return true;
    }
    return false;
  }
  app.post(['/api/auth/register', '/api/auth/google/register'], async (req, res, next) => {
    try {
      if (req.body && req.body.phone && await taken(req.body.phone)) return res.status(409).json(msg('Ce numéro est déjà utilisé par un autre compte.'));
      next();
    } catch (e) { console.error('[security] vérification du numéro impossible, inscription laissée passer :', e.message); next(); }
  });
  app.put('/api/users/:userId', async (req, res, next) => {
    try {
      const t = jwt.verify(String(req.headers.authorization || '').split(' ')[1], process.env.JWT_SECRET);
      if (t.userId !== req.params.userId || !req.body) return next();
      delete req.body.email;
      if (req.body.phone && await taken(req.body.phone, t.userId)) return res.status(409).json(msg('Ce numéro est déjà utilisé par un autre compte.'));
    } catch (e) { /* le serveur principal refusera */ }
    next();
  });

  // ---- Code secret à 8 chiffres : le serveur le transforme en l'ancien format (6 chiffres) avec une clé secrète
  const weak6 = (n) => /^(\d)\1{5}$/.test(n) || '01234567890123'.includes(n) || '98765432109876'.includes(n);
  const weak8 = (p) => /^(\d)\1{7}$/.test(p) || '0123456789012345'.includes(p) || '9876543210987654'.includes(p);
  function derive(p8) {
    for (let i = 0; i < 30; i++) {
      const n = String(crypto.createHmac('sha256', process.env.JWT_SECRET + ':pin').update(p8 + ':' + i).digest().readUInt32BE(0) % 1000000).padStart(6, '0');
      if (!weak6(n)) return n;
    }
    return '482913';
  }
  app.use((req, res, next) => {
    const b = req.body; if (!b || typeof b.pinMap !== 'object' || !b.pinMap) return next();
    const map = b.pinMap; delete b.pinMap;
    for (const k of ['pin', 'currentPin']) {
      const p8 = map[String(b[k] || '')];
      if (/^\d{8}$/.test(String(p8 || ''))) { b[k] = derive(p8); if (k === 'pin') { req.usedPin8 = true; req.pin8Raw = p8; } }
    }
    next();
  });
  const flags = new Map();
  async function pin8Of(uid) {
    const c = flags.get(uid); if (c && Date.now() - c.at < 30000) return c.v;
    const v = !!((await db().collection('users').doc(uid).get()).data() || {}).pin8;
    flags.set(uid, { v, at: Date.now() }); return v;
  }
  // Créer ou changer le code : 8 chiffres obligatoires
  app.post(['/api/auth/register', '/api/auth/google/register', '/api/auth/pin/set'], (req, res, next) => {
    if (!req.usedPin8 || weak8(req.pin8Raw)) return res.status(400).json(msg('Le code secret doit contenir 8 chiffres, pas trop simple (pas 12345678 ni 11111111).'));
    next();
  });
  app.post('/api/auth/pin/set', (req, res, next) => {
    const uid = uidOf(req);
    res.on('finish', () => { if (uid && res.statusCode === 200) { flags.delete(uid); db().collection('users').doc(uid).set({ pin8: true }, { merge: true }).catch(() => {}); } });
    next();
  });
  app.post(['/api/auth/register', '/api/auth/google/register'], (req, res, next) => {
    const b = req.body || {}; let email = String(b.email || '');
    if (b.credential) { try { email = JSON.parse(Buffer.from(String(b.credential).split('.')[1], 'base64url').toString()).email || ''; } catch (e) {} }
    res.on('finish', async () => {
      if (res.statusCode !== 200 || !email) return;
      const s = await db().collection('users').where('email', '==', email.trim().toLowerCase()).limit(1).get().catch(() => null);
      if (s && !s.empty) s.docs[0].ref.set({ pin8: true }, { merge: true }).catch(() => {});
    });
    next();
  });
  // Une fois le code à 8 chiffres créé, l'ancien format n'est plus accepté pour ce compte
  app.use(async (req, res, next) => {
    try {
      const b = req.body;
      if (req.method === 'GET' || !b || b.pin === undefined || req.usedPin8 || /^\/api\/auth\/(login|google|register|google\/register)$/.test(req.path)) return next();
      const uid = uidOf(req);
      if (uid && await pin8Of(uid)) return res.status(403).json({ success: false, needPin: true, message: 'Entre ton code secret à 8 chiffres.' });
    } catch (e) { /* ignoré */ }
    next();
  });
  app.get('/api/users/:userId', (req, res, next) => {
    const uid = uidOf(req); if (!uid || uid !== req.params.userId) return next();
    const send = res.json.bind(res);
    res.json = (b) => { if (b && b.success && b.data) { pin8Of(uid).then((v) => { b.data.pin8 = v; send(b); }).catch(() => send(b)); return; } return send(b); };
    next();
  });

  // ---- Connexion : 5 erreurs de code = compte bloqué jusqu'à ce que tu le débloques
  async function loginUser(req) {
    const b = req.body || {}; let e = String(b.email || '');
    if (b.credential) { try { e = JSON.parse(Buffer.from(String(b.credential).split('.')[1], 'base64url').toString()).email || ''; } catch (x) {} }
    e = e.trim().toLowerCase(); if (!e) return null;
    const s = await db().collection('users').where('email', '==', e).limit(1).get();
    return s.empty ? null : s.docs[0];
  }
  app.post(['/api/auth/login', '/api/auth/google'], async (req, res, next) => {
    try {
      const u = await loginUser(req), d = u && u.data();
      if (d && Number(d.pinLockedUntil || 0) > Date.now()) return res.status(423).json(lockedBody(Number(d.pinLockedUntil)));
      if (d && d.pin8 && req.body.pin && !req.usedPin8) return res.status(403).json({ success: false, needPin: true, message: 'Entre ton code secret à 8 chiffres.' });
      const send = res.json.bind(res);
      res.json = (b) => {
        if (res.statusCode === 423 && u) {   // 5e erreur : verrouillage de 14 heures
          const until = Date.now() + LOCK_MS;
          u.ref.update({ pinLockedUntil: until, pinAttempts: 0 }).catch(() => {});
          return send(lockedBody(until));
        }
        if (b && typeof b.message === 'string') b.message = b.message.replace('6 chiffres', '8 chiffres');
        return send(b);
      };
    } catch (e) { console.error('[security] login :', e.message); }
    next();
  });
  // Toi seul : débloquer un compte (/api/admin/unlock?key=CRON_SECRET&email=...)
  app.get('/api/admin/unlock', async (req, res) => {
    const secret = process.env.CRON_SECRET || '', a = Buffer.from(String(req.query.key || '')), b = Buffer.from(secret);
    if (!secret || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.sendStatus(403);
    const s = await db().collection('users').where('email', '==', String(req.query.email || '').trim().toLowerCase()).limit(1).get();
    if (s.empty) return res.json({ success: false, message: 'Compte introuvable' });
    await s.docs[0].ref.update({ accountLocked: false, pinAttempts: 0, pinLockedUntil: 0 });
    res.json({ success: true, message: 'Compte débloqué' });
  });
};
