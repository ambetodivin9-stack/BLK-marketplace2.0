// live.js - Lives BLK : abonnements, salle de live, articles à réserver, réservations (argent bloqué), vidéo Agora
const crypto = require('crypto');

module.exports = function setupLive(app, ctx) {
  const { admin, getDb, isReady, authenticate, requirePin, push, parseAmount, commissionBuyer, commissionSeller,
    orderDelayMs, categories, invalidateCache, rateLimit, AgoraToken } = ctx;
  const db = () => getDb();
  const FV = admin.firestore.FieldValue;

  const LIVE_MAX_MS = 3 * 60 * 60 * 1000;      // un live dure 3 h au maximum
  const HOST_TIMEOUT_MS = 90 * 1000;           // si le vendeur disparaît 90 s, le live se termine
  const MAX_ITEMS = 30;
  const FREE_FLAMES = 3;            // flammes gratuites par spectateur et par live
  const FLAME_PACKS = { 10: 1000, 50: 3500, 100: 8500 };   // nombre de flammes -> prix en FCFA (versés au compte admin)
  const INFLIGHT = new Set();
  const LIVES = new Map();                     // id -> état en mémoire (lecture sans Firestore)

  // ---------------------------------------------------------------- utilitaires
  const ucache = new Map();
  async function userInfo(uid) {
    const c = ucache.get(uid);
    if (c && Date.now() - c.t < 600000) return c;
    const s = await db().collection('users').doc(uid).get();
    const x = s.data() || {};
    const v = { name: x.name || 'Utilisateur', photo: x.photo || '', phone: x.phone || '', city: x.city || '', country: x.country || '', flames: x.flames || 0, t: Date.now() };
    ucache.set(uid, v);
    return v;
  }
  const firstName = (n) => String(n || 'Quelqu\'un').split(' ')[0];
  function uidFor(userId) { return (crypto.createHash('sha256').update(String(userId)).digest().readUInt32BE(0) % 2000000000) + 1; }

  // ---- Jeton Agora « AccessToken2 » de secours (utilisé seulement si le module officiel agora-token n'est pas installé)
  function manualToken(appId, cert, channel, uid, isHost, expire) {
    const zlib = require('zlib');
    const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
    const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
    const str = (x) => { const b = Buffer.from(String(x)); return Buffer.concat([u16(b.length), b]); };
    const hmac = (k, m) => crypto.createHmac('sha256', k).update(m).digest();
    const issueTs = Math.floor(Date.now() / 1000), salt = Math.floor(Math.random() * 0xFFFFFFFF);
    const privs = isHost ? { 1: expire, 2: expire, 3: expire, 4: expire } : { 1: expire };
    const keys = Object.keys(privs).map(Number).sort((a, b) => a - b);
    const service = Buffer.concat([u16(1), u16(keys.length), ...keys.map(k => Buffer.concat([u16(k), u32(privs[k])])), str(channel), str(uid)]);
    const signing = hmac(u32(salt), hmac(u32(issueTs), cert));
    const info = Buffer.concat([str(appId), u32(issueTs), u32(expire), u32(salt), u16(1), service]);
    const signature = hmac(signing, info);
    return '007' + zlib.deflateSync(Buffer.concat([str(signature), info])).toString('base64');
  }
  function agoraCreds(userId, liveId, isHost) {
    // On enlève les espaces / retours à la ligne collés par erreur dans Render, et on accepte quelques noms alternatifs
    const clean = (v) => String(v || '').replace(/[\s"']/g, '');
    const appId = clean(process.env.AGORA_APP_ID || process.env.AGORA_APPID);
    const cert = clean(process.env.AGORA_APP_CERTIFICATE || process.env.AGORA_CERTIFICATE);
    const hex32 = /^[0-9a-fA-F]{32}$/;
    if (appId && cert && (!hex32.test(appId) || !hex32.test(cert) || appId === cert)) {
      const bad = [!hex32.test(appId) && ('AGORA_APP_ID (' + appId.length + ' caractères au lieu de 32)'), !hex32.test(cert) && ('AGORA_APP_CERTIFICATE (' + cert.length + ' caractères au lieu de 32)'), appId === cert && 'les deux valeurs sont identiques'].filter(Boolean).join(', ');
      console.error('[live] clés Agora invalides : ' + bad);
      const err = new Error('AGORA_FORMAT'); err.detail = bad; throw err;
    }
    if (!appId || !cert) {
      const missing = [!appId && 'AGORA_APP_ID', !cert && 'AGORA_APP_CERTIFICATE'].filter(Boolean).join(' et ');
      console.error('[live] variable(s) manquante(s) sur le serveur : ' + missing);
      const err = new Error('AGORA_NON_CONFIGURE'); err.missing = missing; throw err;
    }
    const exp = 4 * 3600;
    let token;
    if (AgoraToken) {
      const role = isHost ? AgoraToken.RtcRole.PUBLISHER : AgoraToken.RtcRole.SUBSCRIBER;
      token = AgoraToken.RtcTokenBuilder.buildTokenWithUid(appId, cert, liveId, uidFor(userId), role, exp, exp);
    } else {
      token = manualToken(appId, cert, liveId, uidFor(userId), isHost, exp);
    }
    return { appId, token, uid: uidFor(userId), channel: liveId, role: isHost ? 'host' : 'audience' };
  }
  function agoraError(res, e) {
    if (e.message === 'AGORA_NON_CONFIGURE') return res.status(503).json({ success: false, message: "La vidéo en direct n'est pas encore configurée" + (e.missing ? ' (il manque ' + e.missing + ' sur le serveur).' : '.') });
    if (e.message === 'AGORA_FORMAT') return res.status(503).json({ success: false, message: 'Clés Agora incorrectes : ' + e.detail + '. Recopie-les depuis la console Agora.' });
    if (e.message === 'AGORA_MODULE_MANQUANT') return res.status(503).json({ success: false, message: "Module vidéo manquant sur le serveur (agora-token)." });
    console.error('[live] agora:', e.message);
    return res.status(500).json({ success: false, message: 'Erreur vidéo, réessaie.' });
  }
  // ---- Diagnostic Agora (protégé par CRON_SECRET) : montre ce que le serveur lit vraiment, sans révéler les clés
  app.get('/api/lives/diag', (req, res) => {
    const CRON = process.env.CRON_SECRET || '';
    const a = Buffer.from(String(req.query.key || '')), b = Buffer.from(CRON);
    if (!CRON || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.sendStatus(403);
    const clean = (v) => String(v || '').replace(/[\s"']/g, '');
    const appId = clean(process.env.AGORA_APP_ID || process.env.AGORA_APPID);
    const cert = clean(process.env.AGORA_APP_CERTIFICATE || process.env.AGORA_CERTIFICATE);
    const mask = (v, head, tail) => v ? ((head ? v.slice(0, head) : '') + '…' + v.slice(-tail) + ' (' + v.length + ' caractères)') : 'ABSENT';
    res.json({ appId: mask(appId, 4, 4), certificat: mask(cert, 0, 4), memeValeur: !!appId && appId === cert, moduleOfficielInstalle: !!AgoraToken, heureServeur: new Date().toISOString() });
  });

  const publicItem = (it) => ({ id: it.id, name: it.name, price: it.price, category: it.category, status: it.left > 0 ? 'available' : 'sold', qty: it.qty || 1, left: it.left, reservedBy: it.reservedByName || '' });
  const publicLive = (st) => ({
    id: st.meta.id, sellerId: st.meta.sellerId, sellerName: st.meta.sellerName, sellerPhoto: st.meta.sellerPhoto,
    coverUrl: st.meta.coverUrl || '', city: st.meta.city || '', startedAt: st.meta.startedAt, viewers: countViewers(st),
    itemCount: Array.from(st.items.values()).filter(i => i.left > 0).length
  });
  function countViewers(st) {
    const now = Date.now();
    for (const [k, t] of st.viewers) if (now - t > 12000) st.viewers.delete(k);
    return st.viewers.size;
  }
  function newState(meta) { return { meta, items: new Map(), comments: [], seq: 0, flames: 0, viewers: new Map(), hostSeen: Date.now(), lastComment: new Map(), flameRate: new Map(), freeUsed: new Map(), credit: new Map() }; }
  function addComment(st, c) {
    st.seq += 1; st.comments.push({ seq: st.seq, ...c, at: Date.now() });
    if (st.comments.length > 150) st.comments.splice(0, st.comments.length - 150);
  }

  // ---------------------------------------------------------------- abonnements
  app.get('/api/follow/:sellerId', authenticate, async (req, res) => {
    if (!isReady()) return res.status(500).json({ success: false });
    try {
      const sid = req.params.sellerId;
      const f = await db().collection('follows').doc(`${req.userId}_${sid}`).get();
      const u = await db().collection('users').doc(sid).get();
      res.json({ success: true, following: f.exists, followers: (u.data() && u.data().followersCount) || 0 });
    } catch (e) { res.status(500).json({ success: false }); }
  });
  app.post('/api/follow', authenticate, async (req, res) => {
    if (!isReady()) return res.status(500).json({ success: false });
    try {
      const sid = String(req.body.sellerId || '');
      if (!sid || sid === req.userId) return res.status(400).json({ success: false, message: 'Impossible de te suivre toi-même.' });
      const fref = db().collection('follows').doc(`${req.userId}_${sid}`), uref = db().collection('users').doc(sid);
      const followers = await db().runTransaction(async (t) => {
        const f = await t.get(fref), u = await t.get(uref);
        if (!u.exists) throw new Error('INTROUVABLE');
        const cur = u.data().followersCount || 0;
        if (f.exists) return cur;
        t.set(fref, { followerId: req.userId, sellerId: sid, createdAt: new Date() });
        t.update(uref, { followersCount: cur + 1 });
        return cur + 1;
      });
      res.json({ success: true, following: true, followers });
    } catch (e) { res.status(e.message === 'INTROUVABLE' ? 404 : 500).json({ success: false, message: 'Impossible pour le moment.' }); }
  });
  app.delete('/api/follow/:sellerId', authenticate, async (req, res) => {
    if (!isReady()) return res.status(500).json({ success: false });
    try {
      const sid = req.params.sellerId;
      const fref = db().collection('follows').doc(`${req.userId}_${sid}`), uref = db().collection('users').doc(sid);
      const followers = await db().runTransaction(async (t) => {
        const f = await t.get(fref), u = await t.get(uref);
        const cur = (u.exists && u.data().followersCount) || 0;
        if (!f.exists) return cur;
        t.delete(fref);
        if (u.exists) t.update(uref, { followersCount: Math.max(0, cur - 1) });
        return Math.max(0, cur - 1);
      });
      res.json({ success: true, following: false, followers });
    } catch (e) { res.status(500).json({ success: false }); }
  });

  // ---------------------------------------------------------------- lives
  const liveLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 8, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => 'live:' + (req.userId || req.ip), message: { success: false, message: 'Trop de tentatives. Réessaie dans quelques minutes.' } });

  async function notifyFollowers(st) {
    try {
      const snap = await db().collection('follows').where('sellerId', '==', st.meta.sellerId).limit(500).get();
      const ids = snap.docs.map(d => d.data().followerId);
      for (let i = 0; i < ids.length; i += 10) {
        await Promise.all(ids.slice(i, i + 10).map(id => Promise.resolve(push(id, { title: `🔴 ${st.meta.sellerName} est en direct`, body: 'Rejoins le live maintenant !', tag: 'live-' + st.meta.id })).catch(() => {})));
      }
    } catch (e) { console.error('[live] notif abonnés:', e.message); }
  }

  app.get('/api/lives', authenticate, (req, res) => {
    const list = Array.from(LIVES.values()).filter(st => st.meta.status === 'live').map(publicLive).sort((a, b) => b.startedAt - a.startedAt);
    res.json({ success: true, data: list });
  });

  app.post('/api/lives', authenticate, liveLimiter, async (req, res) => {
    if (!isReady()) return res.status(500).json({ success: false, message: 'Service indisponible' });
    try {
      for (const st of LIVES.values()) {
        if (st.meta.sellerId === req.userId && st.meta.status === 'live') {   // reprise de son propre live
          st.hostSeen = Date.now();
          return res.json({ success: true, liveId: st.meta.id, resumed: true, agora: agoraCreds(req.userId, st.meta.id, true) });
        }
      }
      const u = await userInfo(req.userId);
      const ref = db().collection('lives').doc();
      const creds = agoraCreds(req.userId, ref.id, true);   // échoue avant de créer le live si la vidéo n'est pas configurée
      const meta = { id: ref.id, sellerId: req.userId, sellerName: u.name, sellerPhoto: u.photo, city: u.city, country: u.country, coverUrl: '', status: 'live', startedAt: Date.now() };
      await ref.set({ ...meta, startedAt: new Date(meta.startedAt) });
      const st = newState(meta); LIVES.set(ref.id, st);
      addComment(st, { system: true, text: `${firstName(u.name)} a lancé le live` });
      notifyFollowers(st);
      res.json({ success: true, liveId: ref.id, agora: creds });
    } catch (e) { agoraError(res, e); }
  });

  app.post('/api/lives/:id/token', authenticate, async (req, res) => {
    const st = LIVES.get(req.params.id);
    if (!st || st.meta.status !== 'live') return res.status(404).json({ success: false, message: 'Ce live est terminé.' });
    try { res.json({ success: true, agora: agoraCreds(req.userId, st.meta.id, req.userId === st.meta.sellerId) }); } catch (e) { agoraError(res, e); }
  });

  app.post('/api/lives/:id/cover', authenticate, async (req, res) => {
    const st = LIVES.get(req.params.id);
    if (!st || st.meta.sellerId !== req.userId) return res.status(403).json({ success: false });
    const url = String(req.body.url || '');
    if (!/^https:\/\//.test(url)) return res.status(400).json({ success: false });
    st.meta.coverUrl = url.slice(0, 600);
    db().collection('lives').doc(st.meta.id).update({ coverUrl: st.meta.coverUrl }).catch(() => {});
    res.json({ success: true });
  });

  app.get('/api/lives/:id/state', authenticate, async (req, res) => {
    const st = LIVES.get(req.params.id);
    if (!st) {
      try { const d = await db().collection('lives').doc(req.params.id).get(); if (d.exists) return res.json({ success: true, status: 'ended' }); } catch (e) {}
      return res.status(404).json({ success: false, message: 'Live introuvable' });
    }
    const isHost = req.userId === st.meta.sellerId;
    if (isHost) st.hostSeen = Date.now(); else st.viewers.set(req.userId, Date.now());
    const since = parseInt(req.query.since, 10) || 0;
    let myCredit = 0;
    if (!isHost) {
      if (!st.credit.has(req.userId)) { try { const us = await db().collection('users').doc(req.userId).get(); st.credit.set(req.userId, (us.data() && us.data().liveFlameCredit) || 0); } catch (e) { st.credit.set(req.userId, 0); } }
      myCredit = st.credit.get(req.userId) || 0;
    }
    res.json({
      success: true, status: st.meta.status, viewers: countViewers(st), flames: st.flames,
      myFreeLeft: isHost ? 0 : Math.max(0, FREE_FLAMES - (st.freeUsed.get(req.userId) || 0)), myCredit,
      host: { id: st.meta.sellerId, name: st.meta.sellerName, photo: st.meta.sellerPhoto },
      items: Array.from(st.items.values()).map(publicItem),
      comments: st.comments.filter(c => c.seq > since), seq: st.seq, isHost
    });
  });

  app.post('/api/lives/:id/comment', authenticate, async (req, res) => {
    const st = LIVES.get(req.params.id);
    if (!st || st.meta.status !== 'live') return res.status(409).json({ success: false, message: 'Live terminé' });
    if (req.userId === st.meta.sellerId) return res.status(403).json({ success: false, message: 'Le vendeur ne peut pas commenter son propre live.' });
    const text = String(req.body.text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!text) return res.status(400).json({ success: false });
    const last = st.lastComment.get(req.userId) || 0;
    if (Date.now() - last < 1200) return res.status(429).json({ success: false, message: 'Doucement 🙂' });
    st.lastComment.set(req.userId, Date.now());
    try { const u = await userInfo(req.userId); addComment(st, { userId: req.userId, name: u.name, photo: u.photo, text }); res.json({ success: true }); }
    catch (e) { res.status(500).json({ success: false }); }
  });

  app.post('/api/lives/:id/flame', authenticate, async (req, res) => {
    const st = LIVES.get(req.params.id);
    if (!st || st.meta.status !== 'live') return res.status(409).json({ success: false, message: 'Live terminé' });
    const uid = req.userId;
    if (uid === st.meta.sellerId) return res.status(403).json({ success: false, message: 'Tu ne peux pas t’offrir des flammes.' });
    const now = Date.now(), r = st.flameRate.get(uid) || { t: now, n: 0 };
    if (now - r.t > 60000) { r.t = now; r.n = 0; }
    if (r.n >= 30) return res.status(429).json({ success: false, message: 'Doucement.' });
    r.n++; st.flameRate.set(uid, r);
    try {
      const used = st.freeUsed.get(uid) || 0;
      if (used < FREE_FLAMES) {
        st.freeUsed.set(uid, used + 1); st.flames++;
        return res.json({ success: true, flames: st.flames, freeLeft: FREE_FLAMES - used - 1, credit: st.credit.get(uid) || 0 });
      }
      const ref = db().collection('users').doc(uid);
      const credit = await db().runTransaction(async (t) => {
        const snap = await t.get(ref); const c = (snap.data() && snap.data().liveFlameCredit) || 0;
        if (c < 1) return -1;
        t.update(ref, { liveFlameCredit: c - 1 }); return c - 1;
      });
      if (credit < 0) { st.credit.set(uid, 0); return res.status(402).json({ success: false, needPack: true, message: 'Tes ' + FREE_FLAMES + ' flammes gratuites sont utilisées. Achète un pack : 10 pour 1000 FCFA, 50 pour 3500 FCFA, 100 pour 8500 FCFA.' }); }
      st.credit.set(uid, credit); st.flames++;
      res.json({ success: true, flames: st.flames, freeLeft: 0, credit });
    } catch (e) { console.error('[live] flamme:', e.message); res.status(500).json({ success: false, message: 'Erreur, réessaie.' }); }
  });

  // Achat d'un pack de flammes : 10 flammes = 1000 FCFA, pris sur le Wallet (code secret obligatoire).
  // L'argent va sur le compte admin, puis est viré tout de suite vers le numéro Mobile Money de l'admin.
  async function buyFlamePack(req, res, st) {
    if (!isReady()) return res.status(500).json({ success: false });
    const n = parseInt(req.body && req.body.pack, 10) || 10, price = FLAME_PACKS[n];
    if (!price) return res.status(400).json({ success: false, message: 'Pack inconnu.' });
    let missing = 0;
    try {
      if (!(await requirePin(req, res))) return;
      const buyerRef = db().collection('users').doc(req.userId), adminRef = db().collection('users').doc('admin');
      const out = await db().runTransaction(async (t) => {
        const b = await t.get(buyerRef); const d = b.data() || {};
        const bal = d.walletBalance || 0;
        if (bal < price) { missing = price - bal; throw new Error('SOLDE'); }
        const credit = (d.liveFlameCredit || 0) + n;
        t.update(buyerRef, { walletBalance: bal - price, liveFlameCredit: credit });
        t.set(adminRef, { walletBalance: FV.increment(price) }, { merge: true });
        return { credit, balance: bal - price };
      });
      if (st) st.credit.set(req.userId, out.credit);
      db().collection('transactions').add({ userId: req.userId, amount: price, type: 'flame_pack', status: 'completed', description: n + ' flammes', createdAt: new Date() }).catch(() => {});
      if (typeof ctx.autoWithdrawAdmin === 'function') Promise.resolve(ctx.autoWithdrawAdmin()).catch((e) => console.error('[live] virement admin:', e && e.message));
      res.json({ success: true, credit: out.credit, balance: out.balance, bought: n });
    } catch (e) {
      if (e.message === 'SOLDE') return res.status(400).json({ success: false, message: 'Pas assez de frais : il te manque ' + missing + ' FCFA.', missing });
      console.error('[live] achat flammes:', e.message);
      res.status(500).json({ success: false, message: 'Erreur, réessaie.' });
    }
  }
  app.post('/api/lives/:id/flames/buy', authenticate, async (req, res) => {
    const st = LIVES.get(req.params.id);
    if (!st || st.meta.status !== 'live') return res.status(409).json({ success: false, message: 'Live terminé' });
    if (req.userId === st.meta.sellerId) return res.status(403).json({ success: false, message: 'Le vendeur ne peut pas acheter de flammes.' });
    return buyFlamePack(req, res, st);
  });
  // Même achat depuis le profil (hors live)
  app.post('/api/flames/buy', authenticate, (req, res) => buyFlamePack(req, res, null));
  app.get('/api/flames/credit', authenticate, async (req, res) => {
    if (!isReady()) return res.status(500).json({ success: false });
    try { const u = await db().collection('users').doc(req.userId).get(); res.json({ success: true, credit: (u.data() && u.data().liveFlameCredit) || 0 }); }
    catch (e) { res.status(500).json({ success: false }); }
  });
  // Nombre d'abonnés et d'abonnements d'un profil
  app.get('/api/follow/stats/:userId', authenticate, async (req, res) => {
    if (!isReady()) return res.status(500).json({ success: false });
    try {
      const uid = req.params.userId;
      const [a, b] = await Promise.all([
        db().collection('follows').where('sellerId', '==', uid).count().get(),
        db().collection('follows').where('followerId', '==', uid).count().get()
      ]);
      res.json({ success: true, followers: a.data().count, following: b.data().count });
    } catch (e) { console.error('[live] stats abonnés:', e.message); res.status(500).json({ success: false }); }
  });

  // Le vendeur ajoute un article à réserver
  app.post('/api/lives/:id/items', authenticate, async (req, res) => {
    if (!isReady()) return res.status(500).json({ success: false });
    const st = LIVES.get(req.params.id);
    if (!st || st.meta.status !== 'live') return res.status(409).json({ success: false, message: 'Live terminé' });
    if (st.meta.sellerId !== req.userId) return res.status(403).json({ success: false, message: 'Seul le vendeur peut ajouter des articles.' });
    try {
      const name = String(req.body.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      let price; try { price = parseAmount(req.body.price); } catch (e) { return res.status(400).json({ success: false, message: 'Prix invalide.' }); }
      const category = categories.includes(req.body.category) ? req.body.category : 'accessoires';
      if (name.length < 2) return res.status(400).json({ success: false, message: "Donne un nom à l'article." });
      if (price < 100 || price > 5000000) return res.status(400).json({ success: false, message: 'Prix invalide.' });
      const qty = parseInt(req.body.quantity, 10);
      if (!qty || qty < 1 || qty > 99) return res.status(400).json({ success: false, message: 'Quantité entre 1 et 99.' });
      if (st.items.size >= MAX_ITEMS) return res.status(400).json({ success: false, message: `Maximum ${MAX_ITEMS} articles par live.` });
      const u = await userInfo(req.userId);
      const ref = await db().collection('products').add({
        title: name, price, category, targetGender: 'unisexe', condition: 'neuf', description: 'Article proposé pendant un live', size: '', hashtags: [],
        images: [], image: '', sellerId: req.userId, sellerName: u.name, sellerPhoto: u.photo, sellerFlames: u.flames || 0, stock: qty, liveQty: qty, liveLeft: qty, status: 'live', isLive: true,
        liveId: st.meta.id, views: 0, favorites: 0, country: u.country, city: u.city, createdAt: new Date()
      });
      st.items.set(ref.id, { id: ref.id, name, price, category, qty, left: qty, status: 'available' });
      addComment(st, { system: true, text: `Nouvel article : ${name} — ${price} FCFA (${qty} disponible${qty > 1 ? 's' : ''})` });
      res.json({ success: true, item: publicItem(st.items.get(ref.id)) });
    } catch (e) { console.error('[live] ajout article:', e.message); res.status(500).json({ success: false, message: 'Erreur, réessaie.' }); }
  });

  // Un spectateur réserve : argent bloqué, article réservé pour lui seul
  app.post('/api/lives/:id/items/:itemId/reserve', authenticate, async (req, res) => {
    if (!isReady()) return res.status(500).json({ success: false });
    try {
      if (!(await requirePin(req, res))) return;
      const st = LIVES.get(req.params.id);
      if (!st || st.meta.status !== 'live') return res.status(409).json({ success: false, message: 'Ce live est terminé.' });
      const it = st.items.get(req.params.itemId);
      if (!it) return res.status(404).json({ success: false, message: 'Article introuvable.' });
      const buyerId = req.userId, sellerId = st.meta.sellerId;
      if (buyerId === sellerId) return res.status(400).json({ success: false, message: 'Tu ne peux pas réserver ton propre article.' });
      if (!(it.left > 0)) return res.status(409).json({ success: false, message: "Cet article vient d'être réservé par quelqu'un d'autre." });
      const quartier = String(req.body.quartier || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      const details = String(req.body.details || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!quartier) return res.status(400).json({ success: false, message: 'Indique ton quartier.' });

      const flightKey = buyerId + ':' + it.id;
      if (INFLIGHT.has(flightKey)) return res.status(429).json({ success: false, message: 'Doucement, ta réservation est en cours.' });
      INFLIGHT.add(flightKey);
      try {
        const buyerDoc = await db().collection('users').doc(buyerId).get();
        const bd = buyerDoc.data() || {};
        if ((bd.blockedUsers || []).includes(sellerId)) return res.status(403).json({ success: false, message: 'Tu as bloqué ce vendeur.' });
        const price = it.price, buyerCommission = Math.round(price * commissionBuyer), totalAmount = price + buyerCommission;
        if ((bd.walletBalance || 0) < totalAmount) return res.status(400).json({ success: false, message: 'Solde insuffisant', required: totalAmount, balance: bd.walletBalance || 0 });
        const prodRef = db().collection('products').doc(it.id), buyerRef = db().collection('users').doc(buyerId);
        let newLeft = 0;
        await db().runTransaction(async (t) => {
          const fb = await t.get(buyerRef), fp = await t.get(prodRef);
          const fd = fp.exists ? fp.data() : null;
          const left0 = fd ? (fd.liveLeft != null ? fd.liveLeft : (fd.status === 'live' ? 1 : 0)) : 0;
          if (!fd || left0 < 1) throw new Error('DEJA_RESERVE');
          newLeft = left0 - 1;
          const bal = fb.data().walletBalance || 0;
          if (bal < totalAmount) throw new Error('SOLDE');
          t.update(buyerRef, { walletBalance: bal - totalAmount });
          t.update(prodRef, { status: newLeft === 0 ? 'reserved' : 'live', liveLeft: newLeft, reservedAt: new Date(), reservedBy: buyerId, stock: FV.increment(-1) });
        });
        const order = {
          articleId: it.id, buyerId, sellerId, buyerPhone: bd.phone || '', amount: price, buyerCommission, totalAmount,
          sellerCommission: Math.round(price * commissionSeller), status: 'en attente de confirmation', buyerConfirmed: false, buyerConfirmedAt: null, flamesGiven: false,
          isLive: true, liveId: st.meta.id, quartier, deliveryDetails: details, liveHold: true,
          expiresAt: new Date(Date.now() + LIVE_MAX_MS + orderDelayMs), createdAt: new Date()    // le vrai chrono de 6 h démarre à la fin du live
        };
        const oref = await db().collection('orders').add(order);
        it.left = newLeft; it.status = newLeft > 0 ? 'available' : 'sold'; it.reservedByName = firstName(bd.name); it.orderId = oref.id; it.buyerId = buyerId;
        addComment(st, { system: true, text: `${firstName(bd.name)} a réservé « ${it.name} »` + (newLeft > 0 ? ` (il en reste ${newLeft})` : ' (épuisé)') });
        const seller = await userInfo(sellerId);
        const msgText = `Réservation live : « ${it.name} » — ${price} FCFA. Quartier : ${quartier}${details ? '. Précisions : ' + details : ''}.`;
        await db().collection('messages').add({ senderId: buyerId, receiverId: sellerId, text: msgText, audioUrl: '', audioDuration: 0, senderName: bd.name || 'Acheteur', senderPhoto: bd.photo || '',
          receiverName: seller.name, receiverPhoto: seller.photo, participants: [buyerId, sellerId], read: false, createdAt: new Date() });
        db().collection('notifications').add({ userId: sellerId, message: `Réservation live #${oref.id.slice(0, 8)} - ${price} FCFA`, type: 'new_order', read: false, orderId: oref.id, createdAt: new Date() }).catch(() => {});
        Promise.resolve(push(sellerId, { title: '🛍️ Réservation live', body: `${firstName(bd.name)} a réservé « ${it.name} » — ${quartier}`, tag: 'live-res-' + oref.id })).catch(() => {});
        if (typeof invalidateCache === 'function') invalidateCache();
        res.json({ success: true, orderId: oref.id, totalAmount, message: 'Réservé ! Ton argent est gardé par BLK. Le chrono de 6 h démarre à la fin du live.' });
      } finally { INFLIGHT.delete(flightKey); }
    } catch (e) {
      if (e.message === 'DEJA_RESERVE') return res.status(409).json({ success: false, message: "Cet article vient d'être réservé par quelqu'un d'autre." });
      if (e.message === 'SOLDE') return res.status(400).json({ success: false, message: 'Solde insuffisant' });
      console.error('[live] réservation:', e.message);
      res.status(500).json({ success: false, message: 'Erreur, réessaie.' });
    }
  });

  // ---------------------------------------------------------------- fin du live
  async function endLive(id) {
    const st = LIVES.get(id);
    if (!st || st.meta.status !== 'live') return null;
    st.meta.status = 'ended'; st.meta.endedAt = Date.now();
    const endTs = new Date(st.meta.endedAt);
    let reserved = 0;
    try {
      for (const it of st.items.values()) {   // les articles non réservés sont supprimés
        if (it.left >= (it.qty || 1)) await db().collection('products').doc(it.id).delete().catch(() => {});
        else if (it.left > 0) await db().collection('products').doc(it.id).update({ status: 'live_closed', liveLeft: 0 }).catch(() => {});
      }
      const snap = await db().collection('orders').where('liveId', '==', id).get();
      for (const d of snap.docs) {             // le chrono de 6 h démarre maintenant
        if (d.data().status === 'en attente de confirmation') {
          await d.ref.update({ createdAt: endTs, expiresAt: new Date(endTs.getTime() + orderDelayMs), liveHold: false });
          reserved++;
          Promise.resolve(push(d.data().buyerId, { title: 'Live terminé', body: 'Le chrono de 6 h a démarré pour ta réservation. Confirme quand tu reçois ton article.', tag: 'live-end-' + d.id })).catch(() => {});
        }
      }
      await db().collection('lives').doc(id).update({ status: 'ended', endedAt: endTs, reservedCount: reserved });
    } catch (e) { console.error('[live] fin du live:', e.message); }
    Promise.resolve(push(st.meta.sellerId, { title: 'Live terminé', body: `${reserved} réservation(s). Prépare tes articles : livraison sous 6 h.`, tag: 'live-end-seller-' + id })).catch(() => {});
    setTimeout(() => LIVES.delete(id), 3 * 60 * 1000);
    return { reserved };
  }
  app.post('/api/lives/:id/end', authenticate, async (req, res) => {
    const st = LIVES.get(req.params.id);
    if (!st) return res.json({ success: true, reserved: 0 });
    if (st.meta.sellerId !== req.userId) return res.status(403).json({ success: false });
    const r = await endLive(req.params.id);
    res.json({ success: true, reserved: r ? r.reserved : 0 });
  });
  setInterval(() => {
    const now = Date.now();
    for (const st of LIVES.values()) {
      if (st.meta.status !== 'live') continue;
      if (now - st.meta.startedAt > LIVE_MAX_MS || now - st.hostSeen > HOST_TIMEOUT_MS) endLive(st.meta.id).catch(e => console.error('[live] auto-fin:', e.message));
    }
  }, 20000);

  // Après un redémarrage du serveur : on retrouve les lives en cours
  let tries = 0;
  const boot = setInterval(async () => {
    if (++tries > 60) return clearInterval(boot);
    if (!isReady()) return;
    clearInterval(boot);
    try {
      const snap = await db().collection('lives').where('status', '==', 'live').get();
      for (const d of snap.docs) {
        const x = d.data();
        const st = newState({ id: d.id, sellerId: x.sellerId, sellerName: x.sellerName, sellerPhoto: x.sellerPhoto || '', city: x.city || '', country: x.country || '', coverUrl: x.coverUrl || '', status: 'live', startedAt: x.startedAt.toDate ? x.startedAt.toDate().getTime() : Date.now() });
        const items = await db().collection('products').where('liveId', '==', d.id).get();
        items.forEach(p => { const y = p.data(); if (y.status === 'live' || y.status === 'reserved') { const q = y.liveQty || 1, l = y.liveLeft != null ? y.liveLeft : (y.status === 'live' ? 1 : 0); st.items.set(p.id, { id: p.id, name: y.title, price: y.price, category: y.category, qty: q, left: l, status: l > 0 ? 'available' : 'sold' }); } });
        LIVES.set(d.id, st);
      }
    } catch (e) { console.error('[live] reprise après redémarrage:', e.message); }
  }, 2000);
};
