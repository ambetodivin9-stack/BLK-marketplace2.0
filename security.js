// security.js : anti-robots (Cloudflare Turnstile), limites de création de comptes, numéros uniques, profil protégé
const axios = require('axios');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');

module.exports = function (app, { getDb }) {
  const db = () => getDb();
  const msg = (m) => ({ success: false, message: m });
  const lim = (o) => rateLimit(Object.assign({ standardHeaders: true, legacyHeaders: false }, o));
  app.disable('x-powered-by');

  app.get('/api/security/config', (req, res) => res.json({ turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || '' }));

  // Tentatives ratées : 100 par 15 min et par connexion internet, quel que soit l'e-mail essayé
  const failedLogins = lim({ windowMs: 15 * 60 * 1000, max: 100, skipSuccessfulRequests: true, message: msg('Trop de tentatives depuis cette connexion. Réessaie plus tard.') });
  app.post(['/api/auth/login', '/api/auth/recover/verify', '/api/auth/google', '/api/auth/pin/verify'], failedLogins);
  // Création de comptes : 10 réussies par heure et par connexion ; envoi de codes : 10 par heure
  const signup = lim({ windowMs: 3600000, max: 10, skipFailedRequests: true, message: msg('Trop de comptes créés depuis cette connexion. Réessaie dans une heure.') });
  app.post(['/api/auth/register', '/api/auth/google/register', '/api/auth/whatsapp/start'], signup);
  app.post('/api/auth/recover/request', lim({ windowMs: 3600000, max: 10, message: msg('Trop de codes demandés. Réessaie dans une heure.') }));

  // Test « je ne suis pas un robot »
  async function captcha(req, res, next) {
    const secret = process.env.TURNSTILE_SECRET;
    if (!secret) { console.warn('[security] TURNSTILE_SECRET absente : inscription NON protégée contre les robots'); return next(); }
    const token = String((req.body && req.body.captcha) || '');
    if (!token) return res.status(400).json(msg('Coche la case « Je ne suis pas un robot ».'));
    try {
      const r = await axios.post('https://challenges.cloudflare.com/turnstile/v0/siteverify',
        new URLSearchParams({ secret, response: token, remoteip: req.ip }).toString(), { timeout: 8000 });
      if (r.data && r.data.success) return next();
      res.status(400).json(msg('Vérification anti-robot échouée, réessaie.'));
    } catch (e) {
      console.error('[security] turnstile :', e.message);
      res.status(503).json(msg('Vérification anti-robot indisponible, réessaie.'));
    }
  }

  // Un numéro = un seul compte (sinon on peut se faire passer pour quelqu'un et recevoir ses transferts)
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
  async function phoneFree(req, res, next) {
    try {
      if (req.body && req.body.phone && await taken(req.body.phone)) return res.status(409).json(msg('Ce numéro est déjà utilisé par un autre compte.'));
      next();
    } catch (e) { console.error('[security] phone :', e.message); res.status(500).json(msg('Erreur, réessaie.')); }
  }
  app.post(['/api/auth/register', '/api/auth/google/register'], captcha, phoneFree);

  // Profil : l'e-mail ne peut plus être changé, et le numéro doit rester unique
  app.put('/api/users/:userId', async (req, res, next) => {
    try {
      const t = jwt.verify(String(req.headers.authorization || '').split(' ')[1], process.env.JWT_SECRET);
      if (t.userId !== req.params.userId || !req.body) return next();
      delete req.body.email;
      if (req.body.phone && await taken(req.body.phone, t.userId)) return res.status(409).json(msg('Ce numéro est déjà utilisé par un autre compte.'));
    } catch (e) { /* le serveur principal refusera */ }
    next();
  });
};
