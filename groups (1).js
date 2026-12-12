// groups.js - Mini entreprises : groupes de messagerie, membres, tâches de livraison
module.exports = function setupGroups(app, ctx) {
  const { admin, getDb, isReady, authenticate, push } = ctx;
  const db = () => getDb();
  const FV = admin.firestore.FieldValue;
  const MAX_DESC = 800, MAX_MSG = 1000, MAX_MEMBERS = 50;
  const ok = (res, o) => res.json(Object.assign({ success: true }, o || {}));
  const fail = (res, code, message) => res.status(code).json({ success: false, message });
  const firstName = (n) => String(n || 'Quelqu\'un').trim().split(' ')[0];
  const pushSafe = (uid, p) => { try { Promise.resolve(push(uid, p)).catch(() => {}); } catch (e) {} };

  async function userCard(uid) {
    const s = await db().collection('users').doc(uid).get();
    const x = s.data() || {};
    return { id: uid, name: x.name || 'Membre', photo: x.photo || '' };
  }
  async function addSystem(gid, text) {
    const ts = Date.now();
    await db().collection('groups').doc(gid).collection('messages').add({ system: true, text, ts });
    await db().collection('groups').doc(gid).update({ lastMessage: text, lastMessageAt: ts }).catch(() => {});
  }
  const publicGroup = (id, g, me) => ({
    id, name: g.name, description: g.description || '', percent: g.percent === 50 ? 50 : 25,
    leaderId: g.leaderId, leaderName: g.leaderName || '', memberCount: (g.memberIds || []).length,
    isMember: (g.memberIds || []).includes(me), lastMessage: g.lastMessage || '', lastMessageAt: g.lastMessageAt || 0
  });
  async function getMemberGroup(gid, uid) {
    const ref = db().collection('groups').doc(gid); const s = await ref.get();
    if (!s.exists) return { err: [404, 'Mini entreprise introuvable.'] };
    const g = s.data();
    if (!(g.memberIds || []).includes(uid)) return { err: [403, 'Tu ne fais pas partie de cette mini entreprise.'] };
    return { ref, g };
  }

  // ---- créer une mini entreprise (le chef décrit comment ça fonctionne et choisit 25 % ou 50 %)
  app.post('/api/groups', authenticate, async (req, res) => {
    if (!isReady()) return fail(res, 500, 'Service indisponible');
    try {
      const description = String(req.body.description || '').replace(/\s+/g, ' ').trim().slice(0, MAX_DESC);
      const percent = Number(req.body.percent) === 50 ? 50 : 25;
      if (description.length < 10) return fail(res, 400, 'Décris en quelques mots comment fonctionne ta mini entreprise.');
      const existing = await db().collection('groups').where('leaderId', '==', req.userId).limit(1).get();
      if (!existing.empty) return fail(res, 409, 'Tu as déjà créé une mini entreprise.');
      const me = await userCard(req.userId);
      const ref = db().collection('groups').doc();
      const g = { name: 'Mini entreprise de ' + firstName(me.name), description, percent, leaderId: req.userId, leaderName: me.name, memberIds: [req.userId], createdAt: new Date(), lastMessage: '', lastMessageAt: Date.now() };
      await ref.set(g);
      await addSystem(ref.id, me.name + ' a créé la mini entreprise.');
      ok(res, { group: publicGroup(ref.id, g, req.userId) });
    } catch (e) { console.error('[groups] create:', e.message); fail(res, 500, 'Erreur, réessaie.'); }
  });

  // ---- mes mini entreprises
  app.get('/api/groups', authenticate, async (req, res) => {
    if (!isReady()) return fail(res, 500, 'Service indisponible');
    try {
      const snap = await db().collection('groups').where('memberIds', 'array-contains', req.userId).get();
      const list = snap.docs.map(d => publicGroup(d.id, d.data(), req.userId)).sort((a, b) => b.lastMessageAt - a.lastMessageAt);
      ok(res, { data: list });
    } catch (e) { console.error('[groups] list:', e.message); fail(res, 500, 'Erreur, réessaie.'); }
  });

  // ---- coéquipiers (pour envoyer une tâche de livraison)
  app.get('/api/groups/teammates', authenticate, async (req, res) => {
    if (!isReady()) return fail(res, 500, 'Service indisponible');
    try {
      const snap = await db().collection('groups').where('memberIds', 'array-contains', req.userId).get();
      const out = [];
      for (const d of snap.docs) {
        const g = d.data(); const ids = (g.memberIds || []).filter(x => x !== req.userId);
        const docs = ids.length ? await db().getAll(...ids.map(id => db().collection('users').doc(id))) : [];
        out.push({ groupId: d.id, groupName: g.name, percent: g.percent === 50 ? 50 : 25, members: docs.filter(u => u.exists).map(u => ({ id: u.id, name: u.data().name || 'Membre', photo: u.data().photo || '' })) });
      }
      ok(res, { data: out });
    } catch (e) { console.error('[groups] teammates:', e.message); fail(res, 500, 'Erreur, réessaie.'); }
  });

  // ---- la mini entreprise d'un vendeur (bouton « Intégrer la mini entreprise » sur la fiche article)
  app.get('/api/groups/by-seller/:sellerId', authenticate, async (req, res) => {
    if (!isReady()) return fail(res, 500, 'Service indisponible');
    try {
      const snap = await db().collection('groups').where('memberIds', 'array-contains', req.params.sellerId).limit(1).get();
      if (snap.empty) return ok(res, { group: null });
      ok(res, { group: publicGroup(snap.docs[0].id, snap.docs[0].data(), req.userId) });
    } catch (e) { console.error('[groups] by-seller:', e.message); fail(res, 500, 'Erreur, réessaie.'); }
  });

  // ---- détails + liste des membres (réservé aux membres)
  app.get('/api/groups/:id', authenticate, async (req, res) => {
    if (!isReady()) return fail(res, 500, 'Service indisponible');
    try {
      const r = await getMemberGroup(req.params.id, req.userId); if (r.err) return fail(res, r.err[0], r.err[1]);
      const ids = r.g.memberIds || [];
      const docs = await db().getAll(...ids.map(id => db().collection('users').doc(id)));
      const members = docs.filter(u => u.exists).map(u => ({ id: u.id, name: u.data().name || 'Membre', photo: u.data().photo || '', flames: u.data().flames || 0, isLeader: u.id === r.g.leaderId }));
      members.sort((a, b) => (b.isLeader ? 1 : 0) - (a.isLeader ? 1 : 0));
      ok(res, { group: publicGroup(req.params.id, r.g, req.userId), members });
    } catch (e) { console.error('[groups] get:', e.message); fail(res, 500, 'Erreur, réessaie.'); }
  });

  // ---- rejoindre (après avoir accepté les conditions)
  app.post('/api/groups/:id/join', authenticate, async (req, res) => {
    if (!isReady()) return fail(res, 500, 'Service indisponible');
    try {
      if (req.body.accepted !== true) return fail(res, 400, 'Tu dois accepter les conditions de la mini entreprise.');
      const ref = db().collection('groups').doc(req.params.id); const s = await ref.get();
      if (!s.exists) return fail(res, 404, 'Mini entreprise introuvable.');
      const g = s.data();
      if ((g.memberIds || []).includes(req.userId)) return ok(res, { group: publicGroup(s.id, g, req.userId), already: true });
      if ((g.memberIds || []).length >= MAX_MEMBERS) return fail(res, 400, 'Cette mini entreprise est complète.');
      await ref.update({ memberIds: FV.arrayUnion(req.userId) });
      const me = await userCard(req.userId);
      await addSystem(s.id, me.name + ' a rejoint la mini entreprise.');
      pushSafe(g.leaderId, { title: g.name, body: me.name + ' a rejoint ta mini entreprise.', tag: 'grp-join-' + s.id });
      const fresh = (await ref.get()).data();
      ok(res, { group: publicGroup(s.id, fresh, req.userId) });
    } catch (e) { console.error('[groups] join:', e.message); fail(res, 500, 'Erreur, réessaie.'); }
  });

  app.post('/api/groups/:id/leave', authenticate, async (req, res) => {
    if (!isReady()) return fail(res, 500, 'Service indisponible');
    try {
      const r = await getMemberGroup(req.params.id, req.userId); if (r.err) return fail(res, r.err[0], r.err[1]);
      if (r.g.leaderId === req.userId) return fail(res, 400, 'Le chef ne peut pas quitter. Tu peux supprimer la mini entreprise.');
      await r.ref.update({ memberIds: FV.arrayRemove(req.userId) });
      const me = await userCard(req.userId);
      await addSystem(req.params.id, me.name + ' a quitté la mini entreprise.');
      ok(res);
    } catch (e) { console.error('[groups] leave:', e.message); fail(res, 500, 'Erreur, réessaie.'); }
  });

  app.post('/api/groups/:id/percent', authenticate, async (req, res) => {
    if (!isReady()) return fail(res, 500, 'Service indisponible');
    try {
      const r = await getMemberGroup(req.params.id, req.userId); if (r.err) return fail(res, r.err[0], r.err[1]);
      if (r.g.leaderId !== req.userId) return fail(res, 403, 'Seul le chef peut choisir le pourcentage.');
      const percent = Number(req.body.percent) === 50 ? 50 : 25;
      await r.ref.update({ percent });
      await addSystem(req.params.id, 'Le chef a choisi ' + percent + ' % pour la personne qui fait la livraison.');
      ok(res, { percent });
    } catch (e) { console.error('[groups] percent:', e.message); fail(res, 500, 'Erreur, réessaie.'); }
  });

  app.post('/api/groups/:id/delete', authenticate, async (req, res) => {
    if (!isReady()) return fail(res, 500, 'Service indisponible');
    try {
      const r = await getMemberGroup(req.params.id, req.userId); if (r.err) return fail(res, r.err[0], r.err[1]);
      if (r.g.leaderId !== req.userId) return fail(res, 403, 'Seul le chef peut supprimer la mini entreprise.');
      await r.ref.delete();
      ok(res);
    } catch (e) { console.error('[groups] delete:', e.message); fail(res, 500, 'Erreur, réessaie.'); }
  });

  // ---- messages du groupe
  app.get('/api/groups/:id/messages', authenticate, async (req, res) => {
    if (!isReady()) return fail(res, 500, 'Service indisponible');
    try {
      const r = await getMemberGroup(req.params.id, req.userId); if (r.err) return fail(res, r.err[0], r.err[1]);
      const since = parseInt(req.query.since, 10) || 0;
      const col = r.ref.collection('messages');
      let docs;
      if (since > 0) docs = (await col.where('ts', '>', since).orderBy('ts').limit(100).get()).docs;
      else docs = (await col.orderBy('ts', 'desc').limit(60).get()).docs.reverse();
      ok(res, { data: docs.map(d => Object.assign({ id: d.id }, d.data())) });
    } catch (e) { console.error('[groups] messages:', e.message); fail(res, 500, 'Erreur, réessaie.'); }
  });

  app.post('/api/groups/:id/messages', authenticate, async (req, res) => {
    if (!isReady()) return fail(res, 500, 'Service indisponible');
    try {
      const r = await getMemberGroup(req.params.id, req.userId); if (r.err) return fail(res, r.err[0], r.err[1]);
      const text = String(req.body.text || '').trim().slice(0, MAX_MSG);
      if (!text) return fail(res, 400, 'Message vide.');
      const me = await userCard(req.userId);
      const ts = Date.now();
      const m = { senderId: req.userId, senderName: me.name, senderPhoto: me.photo, text, ts };
      const doc = await r.ref.collection('messages').add(m);
      await r.ref.update({ lastMessage: firstName(me.name) + ' : ' + text.slice(0, 80), lastMessageAt: ts }).catch(() => {});
      (r.g.memberIds || []).filter(x => x !== req.userId).forEach(uid => pushSafe(uid, { title: r.g.name, body: firstName(me.name) + ' : ' + text.slice(0, 120), tag: 'grp-' + req.params.id }));
      ok(res, { message: Object.assign({ id: doc.id }, m) });
    } catch (e) { console.error('[groups] send:', e.message); fail(res, 500, 'Erreur, réessaie.'); }
  });

  // ---- tâche de livraison : le vendeur l'envoie à un membre de sa mini entreprise
  app.post('/api/orders/delivery-task', authenticate, async (req, res) => {
    if (!isReady()) return fail(res, 500, 'Service indisponible');
    try {
      const orderId = String(req.body.orderId || ''), toUserId = String(req.body.toUserId || '');
      if (!orderId) return fail(res, 400, 'Commande manquante.');
      const oref = db().collection('orders').doc(orderId), od = await oref.get();
      if (!od.exists) return fail(res, 404, 'Commande introuvable.');
      const o = od.data();
      if (o.sellerId !== req.userId) return fail(res, 403, 'Seul le vendeur peut envoyer la tâche de livraison.');
      if (o.status !== 'en attente de confirmation') return fail(res, 400, 'Cette commande est déjà traitée.');
      if (req.body.cancel === true) { await oref.update({ deliveryTask: FV.delete() }); return ok(res, { cancelled: true }); }
      if (!toUserId || toUserId === req.userId) return fail(res, 400, 'Choisis un autre membre de ta mini entreprise.');
      const gs = await db().collection('groups').where('memberIds', 'array-contains', req.userId).get();
      const g = gs.docs.find(d => (d.data().memberIds || []).includes(toUserId));
      if (!g) return fail(res, 403, 'Cette personne n’est pas dans ta mini entreprise.');
      const percent = g.data().percent === 50 ? 50 : 25;
      const [to, me, prod] = await Promise.all([userCard(toUserId), userCard(req.userId), db().collection('products').doc(o.articleId).get()]);
      const title = (prod.data() && prod.data().title) || 'article';
      await oref.update({ deliveryTask: { toUserId, toName: to.name, percent, groupId: g.id, assignedAt: new Date(), assignedBy: req.userId } });
      await db().collection('notifications').add({ userId: toUserId, message: 'Nouvelle tâche de livraison : « ' + title + ' » (' + percent + ' % de la vente pour toi).', type: 'delivery_task', read: false, orderId, createdAt: new Date() }).catch(() => {});
      pushSafe(toUserId, { title: 'Nouvelle tâche de livraison', body: '« ' + title + ' » : tu recevras ' + percent + ' % de la vente.', tag: 'task-' + orderId });
      await addSystem(g.id, me.name + ' a envoyé la livraison de « ' + title + ' » à ' + to.name + ' (' + percent + ' %).');
      ok(res, { percent, toName: to.name });
    } catch (e) { console.error('[groups] task:', e.message); fail(res, 500, 'Erreur, réessaie.'); }
  });

  // ---- mes livraisons à faire
  app.get('/api/deliveries', authenticate, async (req, res) => {
    if (!isReady()) return fail(res, 500, 'Service indisponible');
    try {
      const snap = await db().collection('orders').where('deliveryTask.toUserId', '==', req.userId).get();
      const items = [];
      for (const d of snap.docs) {
        const o = d.data(); const pct = (o.deliveryTask && o.deliveryTask.percent) || 25;
        const [prod, from] = await Promise.all([db().collection('products').doc(o.articleId).get(), userCard(o.sellerId)]);
        const p = prod.data() || {};
        const base = o.amount - (o.sellerCommission || 0);
        const toMs = (v) => (v && v.toDate ? v.toDate().getTime() : (v ? new Date(v).getTime() : 0));
        items.push({ orderId: d.id, status: o.status, title: p.title || 'Article', image: p.image || '', percent: pct, share: Math.round(base * pct / 100), seller: from, buyerPhone: o.buyerPhone || '', quartier: o.quartier || '', details: o.deliveryDetails || '', expiresAt: toMs(o.expiresAt), createdAt: toMs(o.createdAt) });
      }
      items.sort((a, b) => b.createdAt - a.createdAt);
      ok(res, { data: items.slice(0, 50) });
    } catch (e) { console.error('[groups] deliveries:', e.message); fail(res, 500, 'Erreur, réessaie.'); }
  });
};
