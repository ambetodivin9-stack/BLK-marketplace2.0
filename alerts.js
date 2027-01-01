// Alerte par e-mail quand des tentatives suspectes sont détectées
const axios = require('axios');
module.exports = function (app) {
  const hits = new Map(), sent = new Map();
  async function mail(subject, text) {
    const key = process.env.BREVO_API_KEY, from = process.env.MAIL_FROM, to = process.env.ALERT_EMAIL;
    if (!key || !from || !to) return console.warn('[alerte] e-mail non configuré :', subject, text);
    await axios.post('https://api.brevo.com/v3/smtp/email',
      { sender: { name: 'BLK Sécurité', email: from }, to: [{ email: to }], subject, textContent: text },
      { headers: { 'api-key': key }, timeout: 15000 });
  }
  app.use((req, res, next) => {
    const path = req.originalUrl.split('?')[0], ip = req.ip;
    res.on('finish', () => {
      const code = res.statusCode;
      if (![401, 403, 423, 429].includes(code)) return;
      const now = Date.now(), h = (hits.get(ip) || []).filter((t) => now - t < 600000);
      h.push(now); hits.set(ip, h);
      if (code !== 423 && h.length < 25) return;
      if (now - (sent.get(ip) || 0) < 3600000) return;
      sent.set(ip, now);
      mail(code === 423 ? 'BLK : un compte vient d’être verrouillé' : 'BLK : activité suspecte',
        `Adresse IP : ${ip}\nRequête : ${req.method} ${path}\nCode : ${code}\nRefus en 10 minutes : ${h.length}\nDate : ${new Date().toISOString()}`)
        .catch((e) => console.error('[alerte]', e.message));
    });
    next();
  });
};
