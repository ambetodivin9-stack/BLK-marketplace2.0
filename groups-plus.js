// groups-plus.js : changement de compte, demandes d'intégration, livreurs, vocaux, non-lus, photo (charge aussi groups.js)
const bcrypt = require('bcrypt');
module.exports = function (app, ctx) {
  const { admin, getDb, authenticate, push } = ctx;
  const db = () => getDb();
  const FV = admin.firestore.FieldValue;
  const G = (id) => db().collection('groups').doc(id);
  const user = async (id) => (await db().collection('users').doc(id).get()).data() || {};
  const no = (res, c, message) => res.status(c).json({ success: false, message });
  const safe = (fn) => (req, res, next) => fn(req, res, next).catch((e) => { console.error('[groups+]', e.message); no(res, 500, 'Erreur, réessaie.'); });
  const tell = async (userId, message, type, extra) => {
    await db().collection('notifications').add(Object.assign({ userId, message, type, read: false, createdAt: new Date() }, extra || {}));
    try { Promise.resolve(push(userId, { title: 'BLKmarketplace', body: message, tag: type })).catch(() => {}); } catch (e) {}
  };
  const system = async (gid, text) => {
    await G(gid).collection('messages').add({ system: true, text, ts: Date.now() });
    await G(gid).update({ lastMessage: text, lastMessageAt: Date.now() });
  };

  // ---- Changer de compte : vérification du code secret (5 essais puis blocage 15 min)
  app.post('/api/auth/pin/verify', authenticate, safe(async (req, res) => {
    const ref = db().collection('users').doc(req.userId), u = (await ref.get()).data() || {};
    if (!u.pinHash) return no(res, 403, "Ce compte n'a pas encore de code secret.");
    if ((u.pinLockedUntil || 0) > Date.now()) return no(res, 423, "Trop d'erreurs. Réessaie dans 15 min.");
    if (await bcrypt.compare(String(req.body.pin || '') + ':' + req.userId, u.pinHash)) {
      await ref.update({ pinAttempts: 0 }); return res.json({ success: true });
    }
    const n = (u.pinAttempts || 0) + 1;
    await ref.update(n >= 5 ? { pinAttempts: 0, pinLockedUntil: Date.now() + 900000 } : { pinAttempts: n });
    no(res, 403, 'Code secret incorrect.');
  }));

  // ---- La mini entreprise porte le nom du chef
  app.get('/api/groups', authenticate, safe(async (req, res) => {
    const snap = await db().collection('groups').where('memberIds', 'array-contains', req.userId).get();
    const data = await Promise.all(snap.docs.map(async (d) => {
      const g = d.data(), read = (g.reads || {})[req.userId] || 0;
      let unread = 0;
      if ((g.lastMessageAt || 0) > read) {
        const m = await d.ref.collection('messages').where('ts', '>', read).limit(100).get();
        unread = m.docs.filter((x) => !x.data().system && x.data().senderId !== req.userId).length;
      }
      return { id: d.id, name: (await user(g.leaderId)).name || g.name, description: g.description || '', percent: g.percent === 50 ? 50 : 25,
        leaderId: g.leaderId, memberCount: (g.memberIds || []).length, isMember: true,
        lastMessage: g.lastMessage || '', lastMessageAt: g.lastMessageAt || 0, photo: g.photo || '', unread };
    }));
    res.json({ success: true, data: data.sort((a, b) => b.lastMessageAt - a.lastMessageAt) });
  }));
  const rename = (req, res, next) => {
    const send = res.json.bind(res);
    res.json = (body) => {
      if (!body || !body.group) return send(body);
      user(body.group.leaderId).then((u) => { body.group.name = u.name || body.group.name; send(body); }).catch(() => send(body));
    };
    next();
  };
  app.get('/api/groups/by-seller/:sellerId', rename);
  app.get('/api/groups/:id', rename);

  app.get('/api/groups/:id/messages', authenticate, safe(async (req, res, next) => {
    const g = (await G(req.params.id).get()).data();
    if (g && (g.memberIds || []).includes(req.userId) && (g.lastMessageAt || 0) > ((g.reads || {})[req.userId] || 0)) {
      await G(req.params.id).update({ ['reads.' + req.userId]: Date.now() });
    }
    next();
  }));
  app.post('/api/groups/:id/messages', (req, res, next) => {
    const u = String((req.body && req.body.audioUrl) || '');
    if (/^https:\/\/res\.cloudinary\.com\/[^\s"'<>]+$/.test(u)) req.body.text = '🎤 ' + u;
    next();
  });
  app.post('/api/groups/:id/photo', authenticate, safe(async (req, res) => {
    const g = (await G(req.params.id).get()).data(), photo = String(req.body.photo || '');
    if (!g || g.leaderId !== req.userId) return no(res, 403, 'Seul le chef peut changer la photo.');
    if (!/^https:\/\/[^\s"'<>]{1,600}$/.test(photo)) return no(res, 400, 'Photo invalide.');
    await G(req.params.id).update({ photo }); res.json({ success: true });
  }));

  // ---- Intégration : une demande est envoyée au chef
  app.post('/api/groups/:id/join', authenticate, safe(async (req, res) => {
    const g = (await G(req.params.id).get()).data();
    if (!g) return no(res, 404, 'Mini entreprise introuvable.');
    if ((g.memberIds || []).includes(req.userId)) return res.json({ success: false, pending: true, message: 'Tu es déjà membre.' });
    const ref = db().collection('groupRequests').doc(req.params.id + '_' + req.userId);
    if (!(await ref.get()).exists) {
      const u = await user(req.userId);
      await ref.set({ groupId: req.params.id, userId: req.userId, leaderId: g.leaderId, name: u.name || 'Membre', createdAt: new Date() });
      await tell(g.leaderId, (u.name || 'Quelqu’un') + ' demande à intégrer ta mini entreprise.', 'group_request');
    }
    res.json({ success: false, pending: true, message: 'Demande envoyée au chef.' });
  }));
  app.get('/api/group-requests', authenticate, safe(async (req, res) => {
    const s = await db().collection('groupRequests').where('leaderId', '==', req.userId).get();
    res.json({ success: true, data: s.docs.map((d) => ({ id: d.id, name: d.data().name })) });
  }));
  app.post('/api/group-requests/:id', authenticate, safe(async (req, res) => {
    const ref = db().collection('groupRequests').doc(req.params.id), r = (await ref.get()).data();
    if (!r || r.leaderId !== req.userId) return no(res, 404, 'Demande introuvable.');
    const g = (await G(r.groupId).get()).data();
    if (req.body.accept === true && g) {
      if ((g.memberIds || []).length >= 50) return no(res, 400, 'La mini entreprise est complète.');
      await G(r.groupId).update({ memberIds: FV.arrayUnion(r.userId), ['reads.' + r.userId]: Date.now() });
      await system(r.groupId, r.name + ' a rejoint la mini entreprise.');
    }
    await ref.delete();
    await tell(r.userId, req.body.accept === true ? 'Ta demande est acceptée : tu fais partie de la mini entreprise.' : 'Ta demande d’intégration a été refusée.', 'group_answer');
    res.json({ success: true });
  }));

  // ---- Livreur : une seule tâche par commande, puis « changer d'employeur »
  async function sendImage(gid, articleId) {
    const p = (await db().collection('products').doc(articleId).get()).data() || {};
    if (/^https:\/\//.test(p.image || '')) await G(gid).collection('messages').add({ system: true, text: '📷 ' + p.image, ts: Date.now() });
  }
  app.post('/api/orders/delivery-task', authenticate, safe(async (req, res, next) => {
    const ref = db().collection('orders').doc(String(req.body.orderId || '-'));
    const o = (await ref.get()).data();
    if (o && o.deliveryTask) return no(res, 409, 'Tâche déjà envoyée. Utilise ⋮ pour changer d’employeur.');
    res.on('finish', () => {
      if (res.statusCode !== 200) return;
      ref.get().then((s) => { const t = s.data().deliveryTask; return t && sendImage(t.groupId, o.articleId); }).catch((e) => console.error('[groups+] image', e.message));
    });
    next();
  }));
  app.post('/api/orders/change-courier', authenticate, safe(async (req, res) => {
    const ref = db().collection('orders').doc(String(req.body.orderId || '-')), o = (await ref.get()).data();
    const to = String(req.body.toUserId || ''), percent = Number(req.body.percent);
    if (!o || o.sellerId !== req.userId) return no(res, 403, 'Non autorisé.');
    if (o.status !== 'en attente de confirmation') return no(res, 400, 'Commande déjà traitée.');
    if (![25, 30, 50].includes(percent) || !to || to === req.userId) return no(res, 400, 'Choix invalide.');
    const gs = await db().collection('groups').where('memberIds', 'array-contains', req.userId).get();
    const g = gs.docs.find((d) => d.data().memberIds.includes(to));
    if (!g) return no(res, 403, 'Cette personne n’est pas dans ta mini entreprise.');
    const u = await user(to);
    await ref.update({ deliveryTask: { toUserId: to, toName: u.name || 'Membre', percent, groupId: g.id, assignedAt: new Date(), assignedBy: req.userId } });
    await tell(to, 'Nouvelle tâche de livraison (' + percent + ' % pour toi).', 'delivery_task', { orderId: ref.id });
    await system(g.id, 'La livraison est confiée à ' + (u.name || 'un membre') + ' (' + percent + ' %).');
    await sendImage(g.id, o.articleId);
    res.json({ success: true });
  }));

  // ---- Le chef retire un employé du groupe
  app.post('/api/groups/:id/kick', authenticate, safe(async (req, res) => {
    const g = (await G(req.params.id).get()).data(), uid = String(req.body.userId || '');
    if (!g || g.leaderId !== req.userId) return no(res, 403, 'Seul le chef peut retirer un membre.');
    if (!uid || uid === req.userId || !g.memberIds.includes(uid)) return no(res, 400, 'Membre invalide.');
    await G(req.params.id).update({ memberIds: FV.arrayRemove(uid) });
    const tasks = await db().collection('orders').where('deliveryTask.toUserId', '==', uid).get();
    await Promise.all(tasks.docs.filter((d) => d.data().deliveryTask.groupId === req.params.id && d.data().status === 'en attente de confirmation')
      .map((d) => d.ref.update({ deliveryTask: FV.delete() })));
    await system(req.params.id, ((await user(uid)).name || 'Un membre') + ' a été retiré de la mini entreprise.');
    await tell(uid, 'Tu as été retiré d’une mini entreprise.', 'group_kick');
    res.json({ success: true });
  }));

  require('./groups')(app, ctx);

  // ---- Modération : branchée ici, puis placée AVANT les routes de server.js
  const stack = app._router.stack;
  if (!stack.some((l) => l.route && l.route.path === '/api/admin/unban')) {
    const from = stack.length;
    require('./moderation')(app, ctx);
    require('./status')(app, ctx);
    const added = stack.splice(from);
    const json = stack.findIndex((l) => l.name === 'jsonParser');
    if (json < 0) throw new Error('express.json introuvable : modération non branchée');
    stack.splice(json + 1, 0, ...added);
    console.log('Modération des photos branchée');
  }
};
