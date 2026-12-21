// status.js : statuts photo 24 h (avec musique), notifications aux abonnés, classement flammes puis activité
const axios = require('axios');
const jwt = require('jsonwebtoken');
module.exports = function (app, { admin, getDb, authenticate, push }) {
  const db = () => getDb(), FV = admin.firestore.FieldValue, DAY = 864e5;
  const HTTPS = /^https:\/\/[^\s"'<>]{1,600}$/, APPLE = /^https:\/\/[a-z0-9.-]*(mzstatic\.com|apple\.com)\//;
  const no = (res, c, m) => res.status(c).json({ success: false, message: m });
  const safe = (fn) => (req, res, next) => fn(req, res, next).catch((e) => { console.error('[status]', e.message); no(res, 500, 'Erreur, réessaie.'); });
  const uidOf = (req) => { try { return jwt.verify(String(req.headers.authorization || '').split(' ')[1], process.env.JWT_SECRET).userId; } catch (e) { return null; } };
  const user = async (id) => (await db().collection('users').doc(id).get()).data() || {};

  // ---- Qui suit qui : collection de ton serveur détectée automatiquement + index tenu à jour ici
  let schema;
  async function findSchema() {
    if (schema !== undefined) return schema;
    schema = null;
    for (const col of ['follows', 'follow', 'followers', 'subscriptions', 'abonnements']) {
      const s = await db().collection(col).limit(1).get(); if (s.empty) continue;
      const d = s.docs[0].data(), keys = Object.keys(d).filter((k) => typeof d[k] === 'string');
      const seller = keys.find((k) => /^(seller|followed|following|target|to)/i.test(k));
      const follower = keys.find((k) => /^(follower|user|from)/i.test(k) && k !== seller);
      if (seller && follower) { schema = { col, seller, follower }; console.log('[status] abonnements lus dans', col, seller, follower); break; }
    }
    if (!schema) console.warn('[status] collection des abonnements non trouvée : seuls les nouveaux abonnements notifieront');
    return schema;
  }
  async function followersOf(sid) {
    const ids = new Set();
    (await db().collection('followIndex').where('sellerId', '==', sid).get()).forEach((d) => ids.add(d.data().followerId));
    const f = await findSchema().catch(() => null);
    if (f) (await db().collection(f.col).where(f.seller, '==', sid).get()).forEach((d) => { const v = d.data()[f.follower]; if (v) ids.add(v); });
    ids.delete(sid); return [...ids].slice(0, 500);
  }
  app.post('/api/follow', (req, res, next) => {
    const uid = uidOf(req), sid = String((req.body && req.body.sellerId) || '');
    res.on('finish', () => { if (uid && sid && res.statusCode === 200) db().collection('followIndex').doc(uid + '_' + sid).set({ followerId: uid, sellerId: sid }).catch(() => {}); });
    next();
  });
  app.delete('/api/follow/:id', (req, res, next) => {
    const uid = uidOf(req);
    res.on('finish', () => { if (uid && res.statusCode === 200) db().collection('followIndex').doc(uid + '_' + req.params.id).delete().catch(() => {}); });
    next();
  });

  const last = new Map();
  async function notifyFollowers(uid, text, type) {
    const k = uid + type; if (Date.now() - (last.get(k) || 0) < 30 * 60000) return;
    last.set(k, Date.now());
    const name = (await user(uid)).name || 'Un vendeur', message = text(name);
    await Promise.all((await followersOf(uid)).map(async (f) => {
      await db().collection('notifications').add({ userId: f, message, type, fromId: uid, fromName: name, read: false, createdAt: new Date() });
      try { Promise.resolve(push(f, { title: name, body: message, tag: type + '-' + uid })).catch(() => {}); } catch (e) {}
    }));
  }
  app.post('/api/articles', (req, res, next) => {
    const uid = uidOf(req), send = res.json.bind(res);
    res.json = (b) => {
      if (uid && b && b.success && res.statusCode === 200) notifyFollowers(uid, (n) => n + ' a publié un nouvel article : ' + String(req.body.title || '').slice(0, 60), 'followed_article').catch((e) => console.error('[status]', e.message));
      return send(b);
    };
    next();
  });

  // ---- Classement strict : flammes d'abord, puis temps passé dans l'application (7 derniers jours)
  const info = new Map();
  async function infoOf(ids) {
    const need = [...new Set(ids)].filter((id) => !info.has(id) || Date.now() - info.get(id).at > 120000);
    for (let i = 0; i < need.length; i += 100) {
      const docs = await db().getAll(...need.slice(i, i + 100).map((id) => db().collection('users').doc(id)));
      docs.forEach((d) => {
        const x = d.data() || {}, a = x.activity || {}; let act = 0;
        Object.keys(a).forEach((k) => { if (new Date(k).getTime() >= Date.now() - 8 * DAY) act += a[k]; });
        info.set(d.id, { at: Date.now(), flames: x.flames || 0, act });
      });
    }
  }
  app.get('/api/articles', (req, res, next) => {
    const send = res.json.bind(res);
    res.json = (b) => {
      if (!b || !Array.isArray(b.data)) return send(b);
      infoOf(b.data.map((a) => a.sellerId)).then(() => {
        b.data = b.data.map((a) => { const i = info.get(a.sellerId) || { flames: a.sellerFlames || 0, act: 0 }; return Object.assign({}, a, { sellerFlames: i.flames, sellerActivity: i.act }); })
          .sort((x, y) => (y.sellerFlames - x.sellerFlames) || (y.sellerActivity - x.sellerActivity));
        send(b);
      }).catch(() => send(b));
    };
    next();
  });
  const beat = new Map();
  app.post('/api/users/online', (req, res, next) => {
    const uid = uidOf(req);
    if (uid && req.body && req.body.online && Date.now() - (beat.get(uid) || 0) > 150000) {
      beat.set(uid, Date.now());
      db().collection('users').doc(uid).set({ activity: { [new Date().toISOString().slice(0, 10)]: FV.increment(3) } }, { merge: true }).catch(() => {});
    }
    next();
  });

  // ---- Musique (extraits de 30 s) et paroles
  app.get('/api/status/music', authenticate, safe(async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 80);
    if (q.length < 2) return res.json({ success: true, data: [] });
    const r = await axios.get('https://itunes.apple.com/search', { params: { term: q, media: 'music', entity: 'song', limit: 10 }, timeout: 8000 });
    res.json({ success: true, data: (r.data.results || []).filter((x) => x.previewUrl).map((x) => ({ title: x.trackName, artist: x.artistName, cover: x.artworkUrl100, preview: x.previewUrl })) });
  }));
  app.get('/api/status/lyrics', authenticate, safe(async (req, res) => {
    try {
      const r = await axios.get('https://lrclib.net/api/search', { params: { track_name: String(req.query.title || '').slice(0, 80), artist_name: String(req.query.artist || '').slice(0, 80) }, timeout: 8000, headers: { 'User-Agent': 'BLKmarketplace' } });
      const hit = (r.data || []).find((x) => x.plainLyrics);
      const lines = hit ? hit.plainLyrics.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 16) : [];
      res.json({ success: true, lines });
    } catch (e) { res.json({ success: true, lines: [] }); }
  }));

  // ---- Statuts
  app.post('/api/status', authenticate, safe(async (req, res) => {
    const b = req.body || {}, now = Date.now();
    if (!HTTPS.test(String(b.image || ''))) return no(res, 400, 'Photo invalide.');
    const mine = (await db().collection('statuses').where('userId', '==', req.userId).get()).docs.filter((d) => d.data().expiresAt > now);
    if (mine.length >= 10) return no(res, 400, 'Maximum 10 statuts en même temps.');
    const m = b.music && APPLE.test(String(b.music.preview || '')) ? { title: String(b.music.title || '').slice(0, 80), artist: String(b.music.artist || '').slice(0, 80), cover: HTTPS.test(String(b.music.cover || '')) ? b.music.cover : '', preview: b.music.preview } : null;
    const ly = m && b.lyrics && Array.isArray(b.lyrics.lines) && b.lyrics.lines.length
      ? { lines: b.lyrics.lines.slice(0, 16).map((l) => String(l).slice(0, 120)), x: Math.max(5, Math.min(95, +b.lyrics.x || 50)), y: Math.max(0, Math.min(70, +b.lyrics.y || 30)), scale: Math.max(.6, Math.min(2, +b.lyrics.scale || 1)) } : null;
    const doc = await db().collection('statuses').add({ userId: req.userId, image: b.image, caption: String(b.caption || '').slice(0, 140), music: m, lyrics: ly, createdAt: now, expiresAt: now + DAY, flames: 0, flamesBy: [] });
    notifyFollowers(req.userId, (n) => n + ' a publié un statut.', 'followed_status').catch((e) => console.error('[status]', e.message));
    res.json({ success: true, id: doc.id });
  }));
  app.get('/api/status/user/:id', authenticate, safe(async (req, res) => {
    const now = Date.now(), u = await user(req.params.id);
    const data = (await db().collection('statuses').where('userId', '==', req.params.id).get()).docs
      .filter((d) => d.data().expiresAt > now).sort((a, b) => a.data().createdAt - b.data().createdAt)
      .map((d) => { const x = d.data(); return { id: d.id, image: x.image, caption: x.caption, music: x.music, lyrics: x.lyrics, createdAt: x.createdAt, flames: x.flames || 0, flamed: (x.flamesBy || []).includes(req.userId), mine: x.userId === req.userId }; });
    res.json({ success: true, data, user: { name: u.name || 'Vendeur', photo: u.photo || '' } });
  }));
  app.post('/api/status/:id/flame', authenticate, safe(async (req, res) => {
    const ref = db().collection('statuses').doc(req.params.id), s = (await ref.get()).data();
    if (!s || s.expiresAt < Date.now()) return no(res, 404, 'Statut terminé.');
    if (s.userId === req.userId) return no(res, 400, 'Tu ne peux pas te donner une flamme.');
    if ((s.flamesBy || []).includes(req.userId)) return no(res, 400, 'Flamme déjà donnée.');
    const me = db().collection('users').doc(req.userId), day = new Date().toISOString().slice(0, 10), d = (await me.get()).data() || {};
    const n = d.statusFlameDay && d.statusFlameDay.day === day ? d.statusFlameDay.n : 0;
    if (n >= 3) return no(res, 429, 'Maximum 3 flammes de statut par jour.');
    await me.set({ statusFlameDay: { day, n: n + 1 } }, { merge: true });
    await ref.update({ flamesBy: FV.arrayUnion(req.userId), flames: FV.increment(1) });
    await db().collection('users').doc(s.userId).set({ flames: FV.increment(1) }, { merge: true });
    info.delete(s.userId);
    db().collection('notifications').add({ userId: s.userId, message: 'Quelqu’un a donné une flamme à ton statut 🔥', type: 'flame_received', read: false, createdAt: new Date() }).catch(() => {});
    res.json({ success: true, flames: (s.flames || 0) + 1 });
  }));
  app.post('/api/status/:id/delete', authenticate, safe(async (req, res) => {
    const ref = db().collection('statuses').doc(req.params.id), s = (await ref.get()).data();
    if (!s || s.userId !== req.userId) return no(res, 403, 'Seul son auteur peut supprimer ce statut.');
    await ref.delete(); res.json({ success: true });
  }));
};
