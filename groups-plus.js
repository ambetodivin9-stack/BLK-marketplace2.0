// groups-plus.js : vocaux, messages non lus et photo des mini entreprises (charge aussi groups.js)
module.exports = function (app, ctx) {
  const { getDb, authenticate } = ctx;
  const ref = (id) => getDb().collection('groups').doc(id);
  const isAudio = (u) => /^https:\/\/res\.cloudinary\.com\/[^\s"'<>]+$/.test(u);

  app.get('/api/groups', authenticate, async (req, res) => {
    try {
      const snap = await getDb().collection('groups').where('memberIds', 'array-contains', req.userId).get();
      const data = await Promise.all(snap.docs.map(async (d) => {
        const g = d.data(), read = (g.reads || {})[req.userId] || 0;
        let unread = 0;
        if ((g.lastMessageAt || 0) > read) {
          const m = await d.ref.collection('messages').where('ts', '>', read).limit(100).get();
          unread = m.docs.filter(x => !x.data().system && x.data().senderId !== req.userId).length;
        }
        return { id: d.id, name: g.name, description: g.description || '', percent: g.percent === 50 ? 50 : 25,
          leaderId: g.leaderId, leaderName: g.leaderName || '', memberCount: (g.memberIds || []).length, isMember: true,
          lastMessage: g.lastMessage || '', lastMessageAt: g.lastMessageAt || 0, photo: g.photo || '', unread };
      }));
      data.sort((a, b) => b.lastMessageAt - a.lastMessageAt);
      res.json({ success: true, data });
    } catch (e) { console.error('[groups+] list:', e.message); res.status(500).json({ success: false }); }
  });

  // Ouvrir la discussion = messages lus
  app.get('/api/groups/:id/messages', authenticate, async (req, res, next) => {
    try {
      const s = await ref(req.params.id).get(), g = s.data();
      if (g && (g.memberIds || []).includes(req.userId) && (g.lastMessageAt || 0) > ((g.reads || {})[req.userId] || 0)) {
        await s.ref.update({ ['reads.' + req.userId]: Date.now() });
      }
    } catch (e) { console.error('[groups+] read:', e.message); }
    next();
  });

  // Message vocal : transformé en texte « 🎤 adresse », puis traité par groups.js
  app.post('/api/groups/:id/messages', (req, res, next) => {
    const u = String((req.body && req.body.audioUrl) || '');
    if (u && isAudio(u)) req.body.text = '🎤 ' + u;
    next();
  });

  // Photo : seul le chef
  app.post('/api/groups/:id/photo', authenticate, async (req, res) => {
    try {
      const s = await ref(req.params.id).get();
      if (!s.exists) return res.status(404).json({ success: false, message: 'Mini entreprise introuvable.' });
      if (s.data().leaderId !== req.userId) return res.status(403).json({ success: false, message: 'Seul le chef peut changer la photo.' });
      const photo = String(req.body.photo || '');
      if (!/^https:\/\/[^\s"'<>]{1,600}$/.test(photo)) return res.status(400).json({ success: false, message: 'Photo invalide.' });
      await s.ref.update({ photo });
      res.json({ success: true });
    } catch (e) { console.error('[groups+] photo:', e.message); res.status(500).json({ success: false, message: 'Erreur.' }); }
  });

  require('./groups')(app, ctx);
};
