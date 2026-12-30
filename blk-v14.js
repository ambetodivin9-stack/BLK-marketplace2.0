/* BLK v15 : vocaux, non-lus et photo de groupe, bouton « Envoyer la commande », animation */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var st = document.createElement('style');
  st.textContent =
    '#blkBell{position:relative;background:none;border:none;color:var(--text);width:42px;height:42px;flex-shrink:0}#blkBell span{position:absolute;top:0;right:0;min-width:19px;height:19px;border-radius:99px;background:#FF0026;border:2px solid var(--bg);color:#fff;font:800 11px Arial;display:none;align-items:center;justify-content:center}' +
    '.v-rec{padding:8px 12px calc(10px + env(safe-area-inset-bottom,0px));background:var(--card-bg)}.v-top{display:flex;align-items:center;gap:10px;background:var(--input-bg);border-radius:99px;padding:8px 16px}.v-top canvas{flex:1;min-width:0;height:28px}.v-btm{display:flex;justify-content:space-between;padding-top:8px}.v-btm button{width:46px;height:46px;border-radius:50%;border:none;background:var(--input-bg);color:var(--text);display:flex;align-items:center;justify-content:center;padding:0}.v-btm .del{color:#E5484D}.v-btm .ok{background:#25D366;color:#000}' +
    '.v-pl{display:flex;align-items:center;gap:8px;background:#231F20;color:#fff;border-radius:99px;padding:5px 12px 5px 5px;width:250px;max-width:100%}.v-pl button{width:36px;height:36px;flex-shrink:0;border-radius:50%;border:none;background:#414042;color:#fff;display:flex;align-items:center;justify-content:center;padding:0}.v-pl .w{flex:1;display:flex;align-items:center;justify-content:space-between;height:28px;overflow:hidden}.v-pl i{width:2px;border-radius:2px;background:#fff;opacity:.4}.v-pl em{font:normal 11px Arial}' +
    '.v-art{display:block;width:170px;max-width:100%;border-radius:14px;margin:6px auto}.v-dots{float:right;background:none;border:none;font-size:28px;color:var(--accent);padding:0 8px}.v-note{background:var(--input-bg);border-radius:14px;padding:12px;margin-bottom:8px;font-size:14px}.v-note.new{border-left:4px solid #FF0026}.v-note small{display:block;color:#999;margin-top:4px}#blkIntro canvas{position:absolute;inset:0;width:100%;height:100%}' +
    '.v-mic,.v-x{border:none;border-radius:50%;width:42px;height:42px;flex-shrink:0;background:var(--input-bg);color:var(--accent);display:flex;align-items:center;justify-content:center;padding:0}' +
    '.v-mic.rec{width:auto;border-radius:22px;padding:0 14px;background:var(--accent);color:#fff;font-size:14px;font-weight:800}' +
    '.v-audio{width:220px;max-width:100%;height:40px;display:block}' +
    '.v-badge{background:#25D366;color:#fff;border-radius:999px;min-width:28px;height:28px;padding:0 6px;display:flex;align-items:center;justify-content:center;font-weight:700;margin-top:4px}' +
    '.v-send{margin-top:10px}' +
    '#blkIntro{position:fixed;inset:0;z-index:100000;background:#fff!important;transition:opacity .5s;overflow:hidden}#blkIntro .lg{position:absolute;left:50%;top:45%;width:180px;height:166px;margin:-100px 0 0 -90px}#blkIntro .lg img{position:absolute;inset:0;width:100%;height:100%}' +
    '#blkIntro .h{animation:vPop .8s cubic-bezier(.34,1.56,.64,1) 2s both}#blkIntro .b{animation:vPop .8s cubic-bezier(.34,1.56,.64,1) 2.2s both}' +
    '#blkIntro .nm{position:absolute;left:0;right:0;top:calc(45% + 85px);text-align:center;color:#DC2229;font:300 38px -apple-system,Helvetica,sans-serif;letter-spacing:-1.5px;animation:vWipe 1s ease 2.6s both}#blkIntro .nm b{font-weight:700}' +
    '@keyframes vPop{from{opacity:0;transform:scale(.2) rotate(-20deg)}}@keyframes vWipe{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0 0 0 0)}}';
  document.head.appendChild(st);

  // ---- animation d'ouverture : goutte, éclaboussures, coups de pinceau, logo
  (function () {
    var old = $('#blkIntro'); if (!old) return;
    old.remove();
    var d = document.createElement('div'); d.id = 'blkIntro';
    d.innerHTML = '<canvas></canvas><div class="lg"><img class="h" src="logo-anim-haut.png" alt=""><img class="b" src="logo-anim-bas.png" alt="BLK"></div><div class="nm"><b>BLK</b>marketplace<i></i></div>';
    document.body.appendChild(d);
    var cv = $('canvas', d), W = innerWidth, H = innerHeight, k = Math.min(2, devicePixelRatio || 1), c = cv.getContext('2d');
    cv.width = W * k; cv.height = H * k; c.scale(k, k);
    var R = '#DC2229', cols = [R, '#10E5E0', '#FFD60A', '#E5176B', '#F5A832'], cx = W / 2, cy = H * 0.45, t0 = performance.now();
    function p(t, a, b) { return Math.max(0, Math.min(1, (t - a) / (b - a))); }
    function dot(x, y, r, col) { if (r > 0) { c.fillStyle = col; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); } }
    (function frame(now) {
      var t = (now - t0) / 1000; c.clearRect(0, 0, W, H);
      if (t > .2 && t < .8) { var q = p(t, .2, .8); dot(cx, q * q * cy, 11, R); }
      if (t >= .8 && t < 1.9) {
        var s = p(t, .8, 1.9), e = 1 - Math.pow(1 - s, 3);
        for (var i = 0; i < 34; i++) { var an = i * 2.4, dist = e * (50 + (i * 37) % 150); c.globalAlpha = 1 - s * s; dot(cx + Math.cos(an) * dist, cy + Math.sin(an) * dist * .8 + s * s * 40, 2 + (i % 5) * 1.6, cols[i % 5]); }
        c.globalAlpha = 1;
      }
      if (t > 1.2 && t < 2.5) {
        [[R, 20, 0], ['#10E5E0', 7, -22], ['#FFD60A', 7, 22]].forEach(function (b, i) {
          var g = p(t, 1.2 + i * .08, 1.8 + i * .08); if (!g) return;
          c.globalAlpha = 1 - p(t, 2.1, 2.5); c.strokeStyle = b[0]; c.lineWidth = b[1]; c.lineCap = 'round';
          c.setLineDash([420, 420]); c.lineDashOffset = 420 * (1 - g);
          c.beginPath(); c.moveTo(cx - 120, cy + 40 + b[2]); c.quadraticCurveTo(cx, cy + 35 + b[2], cx + 125, cy - 25 + b[2]); c.stroke();
          c.setLineDash([]); c.globalAlpha = 1;
        });
      }
      if (t > 3.5) { var f = p(t, 3.9, 4.5), x = cx + W * .2, y = cy + 190; c.globalAlpha = 1 - f; dot(x, y + f * f * 90, 6 * p(t, 3.5, 3.9), R); c.globalAlpha = 1; }
      if (t < 4.6 && d.isConnected) requestAnimationFrame(frame);
    })(t0);
    setTimeout(function () { d.style.opacity = 0; }, 4600);
    setTimeout(function () { d.remove(); }, 5100);
  })();

  // ---- non lus, photo de groupe
  var groups = [], gid = '', priv = 0;
  var _badge = window.setTabBadge;
  function total() { return groups.reduce(function (n, g) { return n + (g.unread || 0); }, 0); }
  window.setTabBadge = function (page, n) {
    if (page === 'pageMessages') { priv = n; n += total(); }
    return _badge(page, n);
  };
  var _api = window.apiFetch;
  window.apiFetch = function (url, options) {
    var m = url.match(/^\/api\/groups\/([^\/?]+)(\/messages|\?|$)/);
    if (m && m[1] !== 'teammates' && m[1] !== 'by-seller') gid = m[1];
    var p = _api(url, options);
    if (url === '/api/groups' && (!options || !options.method)) p.then(function (r) {
      r.clone().json().then(function (d) { if (d.success) { groups = d.data; window.setTabBadge('pageMessages', priv); setTimeout(paint, 50); } });
    }).catch(function () {});
    return p;
  };
  function setPhoto(el, url) {
    if (!el || !url || el.dataset.ph === url) return;
    el.dataset.ph = url; el.innerHTML = '';
    var i = document.createElement('img'); i.src = url; i.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:50%'; el.appendChild(i);
  }
  function changePhoto(id) {
    var f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*';
    f.onchange = function () {
      if (!f.files[0]) return; showSpinner(true);
      compressImage(f.files[0], 500, 0.75)
        .then(function (u) { return uploadToImgbb(u.split(',')[1]); })
        .then(function (r) { if (!r.url) throw new Error(r.error); return apiFetch('/api/groups/' + id + '/photo', { method: 'POST', body: JSON.stringify({ photo: r.url }) }); })
        .then(function (r) { return r.json(); })
        .then(function (d) { showSpinner(false); showAlert(d.success ? 'Photo mise à jour.' : d.message, d.success ? 'success' : 'error'); if (window.blkFetchGroups) blkFetchGroups(); })
        .catch(function () { showSpinner(false); showAlert("La photo n'a pas pu être envoyée.", 'error'); });
    };
    f.click();
  }

  // ---- enregistrement façon WhatsApp
  var IC = {
    mic: '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M12 15a3.5 3.5 0 0 0 3.5-3.5v-6a3.5 3.5 0 0 0-7 0v6A3.5 3.5 0 0 0 12 15Zm6-3.5a1 1 0 1 0-2 0 4 4 0 0 1-8 0 1 1 0 1 0-2 0 6 6 0 0 0 5 5.9V20H9.5a1 1 0 1 0 0 2h5a1 1 0 1 0 0-2H13v-2.6a6 6 0 0 0 5-5.9Z"/></svg>',
    trash: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>',
    pause: '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>',
    rec: '<svg viewBox="0 0 24 24" width="22" height="22" fill="#E5484D"><circle cx="12" cy="12" r="7"/></svg>',
    play: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.9l10.5-6.5a1 1 0 0 0 0-1.8L9.5 4.6A1 1 0 0 0 8 5.5Z"/></svg>',
    send: '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M3.4 20.4 21 12 3.4 3.6a.8.8 0 0 0-1.1.9L4 10.5l9 1.5-9 1.5-1.7 6a.8.8 0 0 0 1.1.9Z"/></svg>'
  };
  function clock(s) { s = Math.floor(s || 0); return Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2); }
  function addMic(bar, send) {
    if (!bar || $('.v-mic', bar)) return;
    var mic = document.createElement('button'); mic.type = 'button'; mic.className = 'v-mic'; mic.innerHTML = IC.mic;
    bar.insertBefore(mic, bar.lastElementChild);
    var busy = false;
    mic.onclick = function () {
      if (busy) return;
      if (!window.MediaRecorder) return showAlert('Ton téléphone ne permet pas les vocaux ici.', 'error');
      busy = true;
      var AC = window.AudioContext || window.webkitAudioContext, ac = new AC();
      navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
        var an = ac.createAnalyser(); an.fftSize = 512; ac.createMediaStreamSource(stream).connect(an); ac.resume();
        var rec = new MediaRecorder(stream, { audioBitsPerSecond: 32000 }), chunks = [], levels = [], ms = 0, last = Date.now(), keep = false;
        var ui = document.createElement('div'); ui.className = 'v-rec';
        ui.innerHTML = '<div class="v-top"><b>0:00</b><canvas width="480" height="56"></canvas></div><div class="v-btm"><button type="button" class="del">' + IC.trash + '</button><button type="button" class="pau">' + IC.pause + '</button><button type="button" class="ok">' + IC.send + '</button></div>';
        bar.parentNode.appendChild(ui); bar.style.display = 'none';
        var c = $('canvas', ui).getContext('2d'), data = new Uint8Array(an.fftSize);
        var timer = setInterval(function () {
          var now = Date.now();
          if (rec.state === 'recording') {
            ms += now - last; an.getByteTimeDomainData(data);
            var peak = 0; for (var i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i] - 128));
            levels.push(Math.max(4, Math.min(52, peak * 1.3))); if (levels.length > 60) levels.shift();
            c.clearRect(0, 0, 480, 56); c.fillStyle = '#999';
            levels.forEach(function (h, i) { c.fillRect(480 - (levels.length - i) * 8, 28 - h / 2, 4, h); });
            $('b', ui).textContent = clock(ms / 1000);
          }
          last = now;
          if (!ui.isConnected) stop(false); else if (ms >= 120000) stop(true);
        }, 80);
        function stop(k) { if (rec.state !== 'inactive') { keep = k; rec.stop(); } }
        $('.del', ui).onclick = function () { stop(false); };
        $('.ok', ui).onclick = function () { stop(true); };
        $('.pau', ui).onclick = function () {
          if (rec.state === 'recording') { rec.pause(); this.innerHTML = IC.rec; } else { rec.resume(); this.innerHTML = IC.pause; }
        };
        rec.ondataavailable = function (e) { chunks.push(e.data); };
        rec.onstop = function () {
          clearInterval(timer); stream.getTracks().forEach(function (t) { t.stop(); }); ac.close();
          ui.remove(); bar.style.display = ''; busy = false;
          if (!keep) return;
          var type = (rec.mimeType || 'audio/mp4').split(';')[0], fr = new FileReader();
          fr.onload = function () {
            showAlert('Envoi du vocal…', 'info');
            apiFetch('/api/upload-audio', { method: 'POST', body: JSON.stringify({ base64: fr.result.split(',').pop(), mime: type }) })
              .then(function (r) { return r.json(); })
              .then(function (d) { if (!d.success) throw new Error(d.message); return send(d.url, Math.min(180, Math.round(ms / 1000))); })
              .then(function (r) { return r.json(); })
              .then(function (d) { if (!d.success) throw new Error(d.message); })
              .catch(function (e) { showAlert(e.message || 'Vocal non envoyé.', 'error'); });
          };
          fr.readAsDataURL(new Blob(chunks, { type: type }));
        };
        rec.start();
      }).catch(function () { busy = false; ac.close(); showAlert('Autorise le micro dans les réglages.', 'error'); });
    };
  }

  // ---- lecteur vocal : pilule noire, lecture/pause, onde blanche
  var playing = null;
  function player(url, dur) {
    var el = document.createElement('span'); el.className = 'v-pl';
    var h = 0, bars = '';
    for (var i = 0; i < url.length; i++) h = (h * 31 + url.charCodeAt(i)) >>> 0;
    for (var j = 0; j < 30; j++) { h = (h * 1103515245 + 12345) >>> 0; bars += '<i style="height:' + (4 + (h >>> 16) % 22) + 'px"></i>'; }
    el.innerHTML = '<button type="button">' + IC.play + '</button><span class="w">' + bars + '</span><em>' + clock(dur) + '</em>';
    var a = new Audio(), btn = $('button', el), em = $('em', el); a.preload = 'metadata'; a.src = url;
    a.onloadedmetadata = function () { if (isFinite(a.duration)) { dur = a.duration; em.textContent = clock(dur); } };
    a.onplay = function () { btn.innerHTML = IC.pause; };
    a.onpause = function () { btn.innerHTML = IC.play; };
    a.ontimeupdate = function () {
      if (!el.isConnected) return a.pause();
      var q = a.currentTime / (a.duration || dur || 1); em.textContent = clock(a.currentTime);
      $$('i', el).forEach(function (b, n) { b.style.opacity = n / 30 < q ? 1 : .4; });
    };
    a.onended = function () { em.textContent = clock(dur); $$('i', el).forEach(function (b) { b.style.opacity = ''; }); };
    btn.onclick = function () { if (!a.paused) return a.pause(); if (playing && playing !== a) playing.pause(); playing = a; a.play(); };
    return el;
  }

  // discussions privées : affiche aussi les vocaux
  var marked = 0;
  window.loadConversation = function (id) {
    if (!currentUserId || !id) return;
    apiFetch('/api/messages/' + currentUserId).then(function (r) { return r.json(); }).then(function (d) {
      var box = $('#messagesList'); if (!box || !d.success || activeConversationId !== id) return;
      var list = d.data.filter(function (m) { return (m.senderId === currentUserId && m.receiverId === id) || (m.senderId === id && m.receiverId === currentUserId); })
        .sort(function (a, b) { return parseServerDate(a.createdAt) - parseServerDate(b.createdAt); });
      var sig = id + list.map(function (m) { return m.id + (m.read ? 1 : 0); }).join();
      if (box.dataset.sig === sig || (playing && !playing.paused)) return; box.dataset.sig = sig;
      box.innerHTML = list.length ? list.map(function (m) {
        var mine = m.senderId === currentUserId, t = parseServerDate(m.createdAt);
        var body = m.audioUrl ? '<span class="v-slot" data-url="' + escapeHtml(m.audioUrl) + '" data-d="' + Number(m.audioDuration || 0) + '"></span>' : escapeHtml(m.text);
        return '<div class="message-row ' + (mine ? 'mine' : 'other') + '"><div class="message-bubble">' + body + '<span class="message-time">' + (t ? t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '') + (mine ? (m.read ? ' ✓✓' : ' ✓') : '') + '</span></div></div>';
      }).join('') : '<p class="empty">Aucun message</p>';
      paint(); box.scrollTop = box.scrollHeight;
      if (Date.now() - marked > 4000) { marked = Date.now(); apiFetch('/api/messages/read', { method: 'POST', body: JSON.stringify({ contactId: id }) }).catch(function () {}); }
    }).catch(function () {});
  };

  // ---- petites fenêtres
  function sheet(title) {
    var ov = document.createElement('div'); ov.className = 'blk-sheet-ov'; ov.style.zIndex = 9850;
    ov.innerHTML = '<div class="blk-sheet"><div class="blk-sheet-h"><strong>' + title + '</strong><button type="button" class="blk-x">✕</button></div><div class="v-body"></div></div>';
    document.body.appendChild(ov);
    ov.onclick = function (e) { if (e.target === ov || e.target.classList.contains('blk-x')) ov.remove(); };
    return { ov: ov, body: $('.v-body', ov) };
  }
  function button(box, label, cls, fn) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'btn ' + cls; b.style.marginBottom = '8px'; b.textContent = label; b.onclick = fn; box.appendChild(b); return b;
  }
  function post(url, body) {
    return apiFetch(url, { method: 'POST', body: JSON.stringify(body) }).then(function (r) { return r.json(); })
      .then(function (d) { if (!d.success) showAlert(d.message || 'Erreur.', 'error'); return d; })
      .catch(function () { showAlert('Erreur réseau.', 'error'); return {}; });
  }
  function kick(groupId, userId, name, done) {
    if (!confirm('Retirer ' + name + ' de la mini entreprise ?')) return;
    post('/api/groups/' + groupId + '/kick', { userId: userId }).then(function (d) { if (d.success) { showAlert(name + ' a été retiré.', 'success'); done(); loadOrders(); } });
  }

  // ---- ⋮ sur une commande : changer d'employeur ou le retirer
  function courierMenu(o) {
    var s = sheet('Employeur'), task = o.deliveryTask, oid = o.id || o.orderId;
    s.body.innerHTML = '<p class="note">Livraison confiée à <b>' + escapeHtml(task.toName || '') + '</b> (' + task.percent + ' %).</p>';
    button(s.body, 'Changer d’employeur', 'btn-primary', function () {
      apiFetch('/api/groups/teammates').then(function (r) { return r.json(); }).then(function (d) {
        var pct = 25, seen = {};
        s.body.innerHTML = '<div style="display:flex;gap:8px;margin-bottom:12px">' + [25, 30, 50].map(function (n) { return '<button type="button" class="blk-chip' + (n === 25 ? ' on' : '') + '" data-p="' + n + '" style="flex:1">' + n + ' %</button>'; }).join('') + '</div>';
        $$('.blk-chip', s.body).forEach(function (ch) { ch.onclick = function () { pct = +ch.dataset.p; $$('.blk-chip', s.body).forEach(function (x) { x.classList.toggle('on', x === ch); }); }; });
        (d.data || []).forEach(function (g) { g.members.forEach(function (m) {
          if (seen[m.id] || m.id === task.toUserId) return; seen[m.id] = 1;
          button(s.body, m.name, 'btn-outline', function () {
            post('/api/orders/change-courier', { orderId: oid, toUserId: m.id, percent: pct }).then(function (r) { if (r.success) { s.ov.remove(); showAlert('Employeur changé.', 'success'); loadOrders(); } });
          });
        }); });
        if (!Object.keys(seen).length) s.body.insertAdjacentHTML('beforeend', '<p class="empty">Aucun autre membre.</p>');
      });
    });
    if (blkHasOwnGroup()) button(s.body, 'Retirer cet employeur du groupe', 'btn-outline', function () { kick(task.groupId, task.toUserId, task.toName, function () { s.ov.remove(); }); });
  }

  // ---- cloche de notifications à l'accueil
  var BELL = '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M12 2a1.5 1.5 0 0 1 1.5 1.5v.7C16.6 5 18 7.6 18 11c0 4 .8 5 1.8 5.7.8.6.5 1.8-.5 1.8H4.7c-1 0-1.3-1.2-.5-1.8C5.2 16 6 15 6 11c0-3.4 1.4-6 4.5-6.8v-.7A1.5 1.5 0 0 1 12 2zM9.3 20h5.4a2.7 2.2 0 0 1-5.4 0z"/></svg><span></span>';
  function getJson(u) { return apiFetch(u).then(function (r) { return r.json(); }).catch(function () { return {}; }); }
  function notifData() { return Promise.all([getJson('/api/notifications/' + currentUserId), getJson('/api/group-requests')]); }
  function count() {
    if (!authToken || !currentUserId || document.hidden || !$('#blkBell')) return;
    notifData().then(function (r) {
      var n = (r[0].data || []).filter(function (x) { return !x.read && x.type !== 'new_message'; }).length + (r[1].data || []).length, b = $('#blkBell span');
      if (b) { b.textContent = n > 99 ? '99+' : n; b.style.display = n ? 'flex' : 'none'; }
    });
  }
  setInterval(count, 30000); setTimeout(count, 2000);
  function openBell() {
    var s = sheet('Notifications'); s.body.innerHTML = '<p class="empty">Chargement…</p>';
    Promise.all([notifData(), getJson('/api/lives')]).then(function (all) {
      var notes = (all[0][0].data || []).filter(function (n) { return n.type !== 'new_message'; }), reqs = all[0][1].data || [], lives = all[1].data || [];
      s.body.innerHTML = '<div class="lv"></div>';
      lives.forEach(function (l) {
        getJson('/api/follow/' + l.sellerId).then(function (f) {
          if (f.following) button($('.lv', s.body), '🔴 ' + l.sellerName + ' est en live', 'btn-primary', function () { s.ov.remove(); blkWatchLive(l.id); });
        });
      });
      reqs.forEach(function (q) {
        var box = document.createElement('div'); box.className = 'v-note';
        box.innerHTML = '<p><b>' + escapeHtml(q.name) + '</b> demande à intégrer ta mini entreprise.</p>'; s.body.appendChild(box);
        [['Accepter', 'btn-primary', true], ['Refuser', 'btn-outline', false]].forEach(function (a) {
          button(box, a[0], a[1], function () { post('/api/group-requests/' + q.id, { accept: a[2] }).then(function (d) { if (d.success) { box.remove(); count(); if (window.blkFetchGroups) blkFetchGroups(); } }); });
        });
      });
      notes.forEach(function (n) {
        var d = parseServerDate(n.createdAt);
        s.body.insertAdjacentHTML('beforeend', '<div class="v-note' + (n.read ? '' : ' new') + '"' + (n.fromId ? ' data-from="' + n.fromId + '"' : '') + '>' + escapeHtml(n.message) + '<small>' + (d ? d.toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '') + '</small></div>');
      });
      s.body.insertAdjacentHTML('beforeend', '<div class="v-note">Nouveautés : messages vocaux, demandes d’intégration et choix de l’employeur.</div>');
      Promise.all(notes.filter(function (n) { return !n.read; }).map(function (n) { return apiFetch('/api/notifications/read/' + n.id, { method: 'POST' }); })).then(count).catch(function () {});
    });
  }

  var lastOrder = null;
  ['touchstart', 'contextmenu'].forEach(function (ev) {
    document.addEventListener(ev, function (e) {
      var card = e.target.closest && e.target.closest('#ordersList > [data-oid]');
      if (card) lastOrder = (window.__blkOrders || []).filter(function (x) { return (x.id || x.orderId) === card.dataset.oid; })[0];
    }, true);
  });

  function paint() {
    // liste : photo + compteur non lus
    $$('.blk-group-row').forEach(function (row, i) {
      var g = groups[i]; if (!g) return;
      setPhoto($('.contact-row-avatar', row), g.photo);
      var side = row.lastElementChild, b = $('.v-badge', side);
      if (g.unread) { if (!b) { b = document.createElement('span'); b.className = 'v-badge'; side.appendChild(b); } if (b.textContent !== String(g.unread)) b.textContent = g.unread; }
      else if (b) b.remove();
    });
    // micro
    addMic($('#chatFullscreen .chat-input-bar'), function (url, sec) {
      return apiFetch('/api/messages', { method: 'POST', body: JSON.stringify({ receiverId: activeConversationId, audioUrl: url, audioDuration: sec }) })
        .then(function (r) { loadConversation(activeConversationId); return r; });
    });
    var bar = $('#blkGC .gc-bar'), id = gid;
    addMic(bar, function (url) { return apiFetch('/api/groups/' + id + '/messages', { method: 'POST', body: JSON.stringify({ audioUrl: url }) }); });
    $$('#blkGC .gc-t').forEach(function (el) {
      var m = el.textContent.match(/^🎤 (https:\/\/res\.cloudinary\.com\/\S+)$/); if (!m) return;
      el.textContent = ''; el.appendChild(player(m[1], 0));
    });
    $$('.v-slot').forEach(function (el) { el.replaceWith(player(el.dataset.url, +el.dataset.d)); });
    $$('#blkGC .gc-sys').forEach(function (el) {
      var m = el.textContent.match(/^📷 (https:\/\/\S+)$/); if (!m) return;
      var i = document.createElement('img'); i.src = m[1]; i.className = 'v-art'; el.textContent = ''; el.appendChild(i);
    });
    // fiche de tâche : image de l'article, et une seule tâche par commande
    var first = $('.tk-send'), art = lastOrder && lastOrder.article && lastOrder.article.image;
    if (first && art && !$('.v-art', first.closest('.blk-sheet'))) {
      var im = document.createElement('img'); im.src = art; im.className = 'v-art';
      first.closest('.blk-sheet').insertBefore(im, first.closest('.blk-sheet').children[1]);
    }
    if (lastOrder && lastOrder.deliveryTask) $$('.tk-send').forEach(function (b) { b.closest('.mb-row').remove(); });
    // demande d'intégration envoyée : on ferme la fenêtre
    var je = $('#jnErr');
    if (je && /Demande envoyée|déjà membre/.test(je.textContent)) { showAlert(je.textContent, 'success'); je.closest('.blk-sheet-ov').remove(); }
    var brand = $('#pageHome .brand-row');
    if (brand && !$('#blkBell')) {
      var bell = document.createElement('button'); bell.type = 'button'; bell.id = 'blkBell'; bell.setAttribute('aria-label', 'Notifications'); bell.innerHTML = BELL; bell.onclick = openBell;
      brand.appendChild(bell); count();
    }
    // le chef peut retirer un membre depuis la liste
    if ($('#gmDel')) $$('.mb-row[data-id]').forEach(function (row) {
      if (row.dataset.id === currentUserId || $('.v-kick', row)) return;
      var b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-sm btn-outline v-kick'; b.textContent = 'Retirer';
      var target = gid; b.onclick = function (e) { e.stopPropagation(); kick(target, row.dataset.id, row.dataset.n, function () { row.remove(); }); };
      row.appendChild(b);
    });
    // bouton photo : la feuille du chef est la seule à contenir #gmDel
    var del = $('#gmDel');
    if (del && !$('#gmPhoto')) {
      var p = document.createElement('button'); p.id = 'gmPhoto'; p.type = 'button'; p.className = 'btn btn-primary'; p.style.marginBottom = '8px'; p.textContent = 'Changer la photo du groupe';
      var target = gid; p.onclick = function () { changePhoto(target); };
      del.parentNode.insertBefore(p, del);
    }
    // bouton « Envoyer la commande » : uniquement pour un chef de mini entreprise, sur ses ventes en attente
    var leader = window.blkHasOwnGroup && blkHasOwnGroup();
    $$('#ordersList > [data-oid]').forEach(function (card) {
      var o = (window.__blkOrders || []).filter(function (x) { return (x.id || x.orderId) === card.dataset.oid; })[0];
      var mineSale = o && o.sellerId === currentUserId && o.status === 'en attente de confirmation', task = mineSale && o.deliveryTask, b = $('.v-send', card), dots = $('.v-dots', card);
      var show = leader && mineSale && !task;
      if (task && !dots) {
        dots = document.createElement('button'); dots.type = 'button'; dots.className = 'v-dots'; dots.textContent = '⋮';
        dots.onclick = function (e) { e.stopPropagation(); var cur = (window.__blkOrders || []).filter(function (x) { return (x.id || x.orderId) === card.dataset.oid; })[0]; if (cur && cur.deliveryTask) courierMenu(cur); };
        card.appendChild(dots);
      } else if (!task && dots) dots.remove();
      if (show && !b) {
        b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-primary v-send'; b.textContent = 'Envoyer la commande';
        b.onclick = function (e) { e.stopPropagation(); lastOrder = o; card.dispatchEvent(new MouseEvent('contextmenu', { cancelable: true })); };
        card.appendChild(b);
      } else if (!show && b) b.remove();
    });
  }
  var pending = false;
  new MutationObserver(function () {
    if (pending) return; pending = true;
    requestAnimationFrame(function () { pending = false; try { paint(); } catch (e) { console.warn('v14', e); } });
  }).observe(document.body, { childList: true, subtree: true });
})();

/* avertissements et bannissement : c'est le serveur qui décide */
(function () {
  'use strict';
  window.containsForbiddenContent = function () { return null; };   // remplace l'ancien filtre de mots
  try { localStorage.removeItem('blk_banned_emails'); } catch (e) {}
  var shown = false, _api = window.apiFetch;
  window.apiFetch = function (url, options) {
    var p = _api(url, options);
    if (options && options.method && options.method !== 'GET') p.then(function (res) {
      res.clone().json().then(function (d) {
        if (d.warning) showCenterWarning('Avertissement ' + d.warning + '/3', d.message, false);
        else if (d.banned && (!shown || url === '/api/articles')) { shown = true; showCenterWarning('Compte banni', d.message, false); }
      }).catch(function () {});
    }).catch(function () {});
    return p;
  };
})();

/* commission : plus rien pour l'acheteur ; test anti-robot à l'inscription */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  function num(t) { return parseInt(String(t).replace(/\D/g, ''), 10) || 0; }
  function dots(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  function fix() {
    Array.prototype.slice.call(document.querySelectorAll('.modal-content div, .blk-sheet div')).forEach(function (r) {
      var a = r.children[0];
      if (r.children.length !== 2 || !a || !/^Commission BLK \(3\s?%\)/.test(a.textContent.trim())) return;
      var box = r.parentNode, price = 0;
      Array.prototype.forEach.call(box.children, function (c) { if (c.children.length === 2 && /^(Article|Prix)$/.test(c.children[0].textContent.trim())) price = num(c.children[1].textContent); });
      r.remove();
      Array.prototype.forEach.call(box.children, function (c) { if (price && c.children.length === 2 && /^Total/.test(c.children[0].textContent.trim())) c.children[1].textContent = dots(price) + ' FCFA'; });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.terms-body p'), function (p) {
      p.textContent = p.textContent.replace('est appliquée à l\'acheteur', 'est appliquée au vendeur sur chaque vente');
    });
  }

  function cfErr(box, code) {
    var d = box.nextSibling && box.nextSibling.className === 'v-cferr' ? box.nextSibling : null;
    if (!d) { d = document.createElement('div'); d.className = 'v-cferr'; box.parentNode.insertBefore(d, box.nextSibling); }
    var c = String(code || ''), hint = /^1102/.test(c) ? 'Ce domaine n’est pas autorisé dans ton widget Turnstile : ajoute-le dans Cloudflare.' : /^1101/.test(c) ? 'La clé du site Turnstile est invalide.' : 'Vérifie la clé du site et les domaines autorisés du widget.';
    d.textContent = 'Cloudflare, erreur ' + c + ' (site : ' + location.hostname + '). ' + hint;
  }
  var cfg = { rc: '', cf: '' }, ids = {}, tokens = {}, loaded = {};
  var P = {
    rc: { field: 'captcha', src: 'https://www.google.com/recaptcha/api.js?render=explicit&hl=fr',
      api: function () { return window.grecaptcha && window.grecaptcha.render ? window.grecaptcha : null; },
      render: function (g, box, key, ok, ko) { return g.render(box, { sitekey: key, callback: ok, 'expired-callback': ko }); } },
    cf: { field: 'captchaCf', src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
      api: function () { return window.turnstile && window.turnstile.render ? window.turnstile : null; },
      render: function (g, box, key, ok, ko) { return g.render(box, { sitekey: key, theme: 'light', language: 'fr', callback: ok, 'expired-callback': ko, 'error-callback': function (code) { cfErr(box, code); return true; } }); } }
  };
  function mount(p, anchor, name) {
    var g = P[p].api(), k = p + '_' + name, id = 'cap_' + k; if (!g || !anchor || (ids[k] !== undefined && document.getElementById(id))) return;
    var box = document.createElement('div'); box.id = id; box.style.cssText = 'display:flex;justify-content:center;margin:10px 0;min-height:70px';
    anchor.parentNode.insertBefore(box, anchor);
    ids[k] = P[p].render(g, box, cfg[p], function (t) { tokens[k] = t; }, function () { tokens[k] = ''; });
  }
  function tick() {
    Object.keys(P).forEach(function (p) {
      if (!cfg[p]) return;
      if (!P[p].api()) { if (!loaded[p]) { loaded[p] = true; var s = document.createElement('script'); s.src = P[p].src; s.async = true; document.head.appendChild(s); } return; }
      var l = $('#onbLogin.active #loginSubmitOnb'); if (l) mount(p, l, 'login');
      var s3 = $('#onbRegisterStep3.active #finalizeRegisterBtn'); if (s3) mount(p, s3, 'reg');
      var g = $('#gsGo'); if (g) mount(p, g, 'goo');
    });
  }
  fetch(BACKEND_URL + '/api/security/config').then(function (r) { return r.json(); }).then(function (d) { cfg.rc = d.recaptchaSiteKey || ''; cfg.cf = d.turnstileSiteKey || ''; }).catch(function () {});
  setInterval(function () { try { tick(); fix(); } catch (e) { console.warn('v14 sécurité', e); } }, 700);

  var _api = window.apiFetch;
  window.apiFetch = function (url, options) {
    var name = url === '/api/auth/login' ? 'login' : url === '/api/auth/register' ? 'reg' : url === '/api/auth/google/register' ? 'goo' : '';
    var need = Object.keys(P).filter(function (p) { return cfg[p]; });
    if (!name || !need.length) return _api(url, options);
    var b = JSON.parse(options.body);
    for (var i = 0; i < need.length; i++) {
      var t = tokens[need[i] + '_' + name];
      if (!t) return Promise.resolve(new Response(JSON.stringify({ success: false, message: need[i] === 'cf' ? 'Termine la vérification Cloudflare.' : 'Coche la case « Je ne suis pas un robot ».' }), { status: 400, headers: { 'Content-Type': 'application/json' } }));
      b[P[need[i]].field] = t;
    }
    var p = _api(url, Object.assign({}, options, { body: JSON.stringify(b) }));
    var reset = function () { need.forEach(function (x) { tokens[x + '_' + name] = ''; try { P[x].api().reset(ids[x + '_' + name]); } catch (e) {} }); };
    p.then(reset, reset);
    return p;
  };
})();

/* inscription : champs plus clairs (mot de passe / code secret) et flèche sur la liste des pays */
(function () {
  'use strict';
  var arrow = function (c) { return 'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'16\' height=\'10\' viewBox=\'0 0 16 10\'%3E%3Cpath d=\'M2 2l6 6 6-6\' fill=\'none\' stroke=\'' + c + '\' stroke-width=\'2.5\' stroke-linecap=\'round\' stroke-linejoin=\'round\'/%3E%3C/svg%3E")'; };
  var st = document.createElement('style');
  st.textContent =
    '.onboard-input-group select{-webkit-appearance:none;appearance:none;min-height:54px;padding-right:48px!important;background-image:' + arrow('%23fff') + '!important;background-repeat:no-repeat!important;background-position:right 18px center!important;background-size:16px!important;pointer-events:auto;cursor:pointer}' +
    '.blk-code-card select,.blk-sheet select{-webkit-appearance:none;appearance:none;padding-right:44px!important;background-image:' + arrow('%23888') + '!important;background-repeat:no-repeat!important;background-position:right 16px center!important;background-size:16px!important}' +
    '.v-lab{display:block;color:rgba(255,255,255,.95);font-size:12.5px;font-weight:700;margin:6px 4px -4px;text-align:left}';
  document.head.appendChild(st);

  function label(input, text) {
    if (!input) return;
    var g = input.closest('.onboard-input-group');
    if (!g || g.previousElementSibling && g.previousElementSibling.classList.contains('v-lab')) return;
    var l = document.createElement('span'); l.className = 'v-lab'; l.textContent = text; g.parentNode.insertBefore(l, g);
  }
  setInterval(function () {
    label(document.getElementById('regPassword'), 'Mot de passe : 8 caractères minimum');
    label(document.getElementById('regCountry'), 'Ton pays (touche pour choisir)');
    label(document.getElementById('regPin'), 'Code secret : exactement 8 chiffres (≠ mot de passe)');
    var pin = document.getElementById('regPin'); if (pin) pin.placeholder = '8 chiffres';
    var pin2 = document.getElementById('regPin2'); if (pin2) pin2.placeholder = 'Les mêmes 8 chiffres';
    ['regCountry', 'gsCountry', 'pubCountry'].forEach(function (id) {
      var o = document.querySelector('#' + id + ' option[value=""]'); if (o && o.textContent === 'Pays') o.textContent = 'Choisis ton pays';
    });
  }, 700);
})();

/* cadre de l'accueil : solde du Wallet + graphique pendant 3 secondes, puis affichage habituel */
(function () {
  'use strict';
  var SHOW_MS = 3000;   // durée d'affichage (en millisecondes)
  var st = document.createElement('style');
  st.textContent =
    '.promo-banner .v-wal{position:absolute!important;inset:0;z-index:9;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:16px 20px;color:#fff;opacity:0;pointer-events:none;transition:opacity .5s;background:linear-gradient(135deg,var(--accent2) 0%,var(--accent) 75%)}' +
    '.promo-banner .v-wal.on{opacity:1}' +
    '.v-wal small{display:block;font-size:11px;letter-spacing:1.5px;font-weight:700;opacity:.85}' +
    '.v-wal b{display:block;font-size:28px;font-weight:900;margin-top:4px;line-height:1.1}.v-wal b i{font-style:normal;font-size:14px;margin-left:4px}' +
    '.v-wal svg{width:44%;height:84px;flex-shrink:0}.v-wal .ln{stroke-dasharray:400;stroke-dashoffset:400}.v-wal.on .ln{animation:vDraw 1.6s ease .3s forwards}' +
    '@keyframes vDraw{to{stroke-dashoffset:0}}';
  document.head.appendChild(st);

  function dots(n) { return String(Math.round(n) || 0).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  function chart() {
    var h = (typeof statsData !== 'undefined' && statsData && Array.isArray(statsData.history)) ? statsData.history.slice(-7).map(function (x) { return x.revenu || 0; }) : [];
    while (h.length < 2) h.unshift(0);
    var max = Math.max.apply(null, h.concat([1])), w = 120, ht = 60, pts = h.map(function (v, i) { return [i * w / (h.length - 1), 6 + (ht - 12) * (1 - v / max)]; });
    var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ');
    return '<svg viewBox="0 0 ' + w + ' ' + ht + '" preserveAspectRatio="none"><path d="' + d + ' L' + w + ',' + ht + ' L0,' + ht + ' Z" fill="rgba(255,255,255,.22)"/><path class="ln" d="' + d + '" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }
  var timer = null;
  function show(banner, box) {
    clearTimeout(timer);
    var el = document.getElementById('walletBalanceNew'), bal = el ? parseInt(String(el.textContent).replace(/\D/g, ''), 10) || 0 : 0;
    function paint(b) { box.innerHTML = '<div><small>WALLET BLK</small><b>' + dots(b) + '<i>FCFA</i></b></div>' + chart(); }
    paint(bal); box.classList.remove('on'); void box.offsetWidth; box.classList.add('on');
    apiFetch('/api/wallet/' + (typeof currentUserId !== 'undefined' && currentUserId || localStorage.getItem('currentUserId'))).then(function (r) { return r.json(); }).then(function (d) {
      if (d && typeof d.balance === 'number' && d.balance !== bal && box.classList.contains('on')) { paint(d.balance); box.classList.add('on'); }
    }).catch(function () {});
    timer = setTimeout(function () { box.classList.remove('on'); }, SHOW_MS);
  }
  var born = Date.now(), told = false;
  setInterval(function () {
    try {
      var b = document.querySelector('.promo-banner');
      var app = document.querySelector('#appContainer.active');
      if (!b || !app || b.dataset.wal || Date.now() - born < 4000) return;
      if (!told) { told = true; try { showAlert('Mise à jour 26 chargée ✓', 'info'); } catch (e) {} }
      b.dataset.wal = '1';
      var box = document.createElement('div'); box.className = 'v-wal'; b.appendChild(box);
      b.addEventListener('click', function () { show(b, box); });   // toucher le cadre le réaffiche
      setTimeout(function () { show(b, box); }, 800);
    } catch (e) { console.error('cadre wallet :', e); }
  }, 700);
})();

/* statuts photo 24 h avec musique, logo en haut à gauche */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var esc = escapeHtml;
  function J(r) { return r.json(); }
  var st = document.createElement('style');
  st.textContent =
    '#pageHome .brand-row #brandLogoImg{display:none}.v-logo{position:relative;width:48px;height:44px;flex-shrink:0;margin-right:4px}.v-logo img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}' +
    '.v-full{position:fixed;inset:0;z-index:9900;background:#000;color:#fff;display:flex;flex-direction:column;user-select:none;-webkit-user-select:none}' +
    '.v-stage{position:relative;flex:1;min-height:0;overflow:hidden}.v-stage>img.bg{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}' +
    '.v-ly{position:absolute;width:84%;height:30%;overflow:hidden;transform:translate(-50%,0) scale(var(--s,1));transform-origin:50% 0;text-align:center;font-weight:800;font-size:22px;line-height:1.35;text-shadow:0 2px 10px rgba(0,0,0,.9);touch-action:none}' +
    '.v-ly .in{animation:vLy 26s linear infinite}.v-ly p{margin:0 0 8px}@keyframes vLy{from{transform:translateY(80%)}to{transform:translateY(-100%)}}' +
    '.v-cap{position:absolute;left:0;right:0;bottom:0;padding:40px 16px calc(14px + env(safe-area-inset-bottom,0px));background:linear-gradient(transparent,rgba(0,0,0,.7));text-align:center;font-size:16px;z-index:2}' +
    '.v-bars{position:absolute;top:calc(env(safe-area-inset-top,0px) + 8px);left:8px;right:8px;display:flex;gap:4px;z-index:3}.v-bars i{flex:1;height:3px;border-radius:2px;background:rgba(255,255,255,.35);overflow:hidden}.v-bars b{display:block;height:100%;width:0;background:#fff}' +
    '.v-head{position:absolute;top:calc(env(safe-area-inset-top,0px) + 18px);left:10px;right:10px;display:flex;align-items:center;gap:10px;z-index:3}.v-head .nm{flex:1;font-weight:800;text-shadow:0 1px 6px #000}.v-head small{display:block;font-weight:500;opacity:.85}' +
    '.v-ib{border:none;background:rgba(0,0,0,.45);color:#fff;border-radius:50%;width:40px;height:40px;font-size:18px}' +
    '.v-side{position:absolute;right:12px;bottom:110px;display:flex;flex-direction:column;gap:12px;align-items:center;z-index:3}.v-mus{position:absolute;left:12px;bottom:84px;z-index:3;font-size:12px;background:rgba(0,0,0,.5);padding:5px 10px;border-radius:99px;max-width:62%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.v-ed{padding:10px 12px calc(10px + env(safe-area-inset-bottom,0px));background:#111;display:flex;flex-direction:column;gap:8px}.v-ed input[type=text]{padding:12px 14px;border-radius:99px;border:none;font-size:16px;background:#2a2a2a;color:#fff}' +
    '.v-ed .row,.v-tools{display:flex;gap:8px;align-items:center;font-size:13px}.v-ed button,.v-tools button{border:none;border-radius:99px;padding:11px 12px;font-weight:800;font-size:13px;background:#333;color:#fff}.v-ed .row button{flex:1}.v-ed .pub{background:#25D366!important;color:#000!important}.v-tools input{flex:1;min-width:40px}' +
    '.v-res{display:flex;gap:10px;align-items:center;padding:8px;border-radius:12px;background:var(--input-bg);margin-bottom:6px;cursor:pointer}.v-res img{width:44px;height:44px;border-radius:8px}.v-res b{display:block;font-size:14px}.v-res small{color:#999}' +
    '.v-has .blk-sp-avatar{box-shadow:0 0 0 3px var(--bg),0 0 0 6px #25D366}';
  document.head.appendChild(st);

  function ago(t) { var m = Math.max(1, Math.round((Date.now() - t) / 60000)); return m < 60 ? 'il y a ' + m + ' min' : 'il y a ' + Math.round(m / 60) + ' h'; }
  function sheet(html) {
    var ov = document.createElement('div'); ov.className = 'blk-sheet-ov'; ov.style.zIndex = 9950;
    ov.innerHTML = '<div class="blk-sheet">' + html + '</div>'; document.body.appendChild(ov);
    ov.onclick = function (e) { if (e.target === ov) ov.remove(); }; return ov;
  }
  function lyEl(lines, x, y, scale) {
    var d = document.createElement('div'); d.className = 'v-ly'; d.style.left = x + '%'; d.style.top = y + '%'; d.style.setProperty('--s', scale);
    d.innerHTML = '<div class="in">' + lines.map(function (l) { return '<p>' + esc(l) + '</p>'; }).join('') + '</div>'; return d;
  }

  // ---------- création d'un statut (photos seulement)
  function compose() {
    if ($('#vSt')) return;
    var inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = function () {
      var f = inp.files[0]; if (!f) return;
      if (!/^image\//.test(f.type)) return showAlert('Seulement des photos, pas de vidéos.', 'error');
      edit(f);
    };
    inp.click();
  }
  function edit(file) {
    var S = { music: null, lines: null, on: true, x: 50, y: 30, scale: 1 }, audio = null, url = URL.createObjectURL(file);
    var ov = document.createElement('div'); ov.id = 'vSt'; ov.className = 'v-full';
    ov.innerHTML = '<div class="v-stage" id="vStage"><img class="bg" src="' + url + '"><div class="v-head"><span class="nm">Nouveau statut · 24 h</span><button class="v-ib" id="vX" type="button">✕</button></div></div>' +
      '<div class="v-ed"><div class="v-tools" id="vTools" style="display:none"></div><input type="text" id="vCap" maxlength="140" placeholder="Écris une petite note…"><div class="row"><button type="button" id="vMus">🎵 Musique</button><button type="button" class="pub" id="vPub">Publier</button></div></div>';
    document.body.appendChild(ov);
    function stop() { if (audio) { audio.pause(); audio = null; } }
    function close() { stop(); URL.revokeObjectURL(url); ov.remove(); }
    $('#vX', ov).onclick = close;
    function drag(d) {
      d.addEventListener('pointerdown', function (e) {
        var stg = d.parentNode; d.setPointerCapture(e.pointerId);
        function mv(ev) { var r = stg.getBoundingClientRect(); S.x = Math.max(8, Math.min(92, (ev.clientX - r.left) / r.width * 100)); S.y = Math.max(0, Math.min(68, (ev.clientY - r.top) / r.height * 100 - 6)); d.style.left = S.x + '%'; d.style.top = S.y + '%'; }
        function up() { d.removeEventListener('pointermove', mv); d.removeEventListener('pointerup', up); }
        d.addEventListener('pointermove', mv); d.addEventListener('pointerup', up);
      });
    }
    function draw() {
      var o = $('.v-ly', ov); if (o) o.remove();
      var t = $('#vTools', ov); t.style.display = S.music ? 'flex' : 'none';
      if (!S.music) return;
      t.innerHTML = '<span style="max-width:30%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">🎵 ' + esc(S.music.title) + '</span>' +
        (S.lines ? '<button type="button" id="vLy">Paroles : ' + (S.on ? 'ON' : 'OFF') + '</button><input type="range" id="vSz" min="60" max="200" value="' + Math.round(S.scale * 100) + '">' : '<span style="opacity:.7">Pas de paroles</span>') + '<button type="button" id="vNo">✕</button>';
      var b = $('#vLy', ov); if (b) b.onclick = function () { S.on = !S.on; draw(); };
      var z = $('#vSz', ov); if (z) z.oninput = function () { S.scale = z.value / 100; var l = $('.v-ly', ov); if (l) l.style.setProperty('--s', S.scale); };
      $('#vNo', ov).onclick = function () { stop(); S.music = S.lines = null; draw(); };
      if (S.lines && S.on) { var d = lyEl(S.lines, S.x, S.y, S.scale); $('#vStage', ov).appendChild(d); drag(d); }
    }
    $('#vMus', ov).onclick = function () {
      var p = sheet('<div class="blk-sheet-h"><strong>Musique</strong><button class="blk-x" type="button">✕</button></div><input class="fld" id="vQ" type="text" placeholder="Titre et artiste, ex : Fally Ipupa Eloko Oyo" autocomplete="off" style="width:100%;padding:13px;border:1.5px solid var(--border);border-radius:14px;font-size:16px;background:var(--input-bg);color:var(--text);margin-bottom:10px"><div id="vR"></div>');
      $('.blk-x', p).onclick = function () { p.remove(); };
      var timer; $('#vQ', p).oninput = function () {
        clearTimeout(timer); var q = this.value.trim(), box = $('#vR', p); if (q.length < 2) { box.innerHTML = ''; return; }
        timer = setTimeout(function () {
          apiFetch('/api/status/music?q=' + encodeURIComponent(q)).then(J).then(function (d) {
            box.innerHTML = (d.data || []).length ? '' : '<p class="empty">Aucun résultat.</p>';
            (d.data || []).forEach(function (m) {
              var r = document.createElement('div'); r.className = 'v-res'; r.innerHTML = '<img src="' + esc(m.cover) + '" alt=""><div><b>' + esc(m.title) + '</b><small>' + esc(m.artist) + '</small></div>';
              r.onclick = function () {
                p.remove(); stop(); S.music = m; S.lines = null; S.on = true;
                audio = new Audio(m.preview); audio.loop = true; audio.play().catch(function () {}); draw();
                apiFetch('/api/status/lyrics?title=' + encodeURIComponent(m.title) + '&artist=' + encodeURIComponent(m.artist)).then(J).then(function (l) {
                  if (S.music === m && l.lines && l.lines.length) { S.lines = l.lines; draw(); }
                }).catch(function () {});
              };
              box.appendChild(r);
            });
          }).catch(function () {});
        }, 450);
      };
    };
    $('#vPub', ov).onclick = function () {
      var b = this; b.disabled = true; showSpinner(true);
      compressImage(file, 900, 0.78).then(function (d) { return uploadToImgbb(d.split(',')[1].replace(/\s/g, '')); })
        .then(function (r) {
          if (!r.url) throw new Error(r.error || 'Photo non envoyée');
          return apiFetch('/api/status', { method: 'POST', body: JSON.stringify({ image: r.url, caption: $('#vCap', ov).value.trim(), music: S.music, lyrics: (S.lines && S.on) ? { lines: S.lines, x: S.x, y: S.y, scale: S.scale } : null }) });
        }).then(J).then(function (d) {
          showSpinner(false);
          if (d.success) { close(); showAlert('Statut publié pour 24 h.', 'success'); } else { b.disabled = false; showAlert(d.message || 'Erreur.', 'error'); }
        }).catch(function (e) { showSpinner(false); b.disabled = false; showAlert((e && e.message) || 'Photo illisible ou erreur réseau.', 'error'); });
    };
  }

  // ---------- lecture des statuts
  function view(uid) {
    if ($('#vSv')) return;
    apiFetch('/api/status/user/' + uid).then(J).then(function (d) {
      var list = d.data || []; if (!list.length) return showAlert('Aucun statut en ce moment.', 'info');
      var i = 0, audio = null, timer = null, t0 = 0, held = false, DUR = 5000;
      var ov = document.createElement('div'); ov.id = 'vSv'; ov.className = 'v-full';
      ov.innerHTML = '<div class="v-stage" id="vS"></div><div class="v-bars">' + list.map(function () { return '<i><b></b></i>'; }).join('') + '</div><div class="v-head"><span class="nm">' + esc(d.user.name) + '<small id="vAgo"></small></span><button class="v-ib" id="vDel" type="button" style="display:none">🗑</button><button class="v-ib" id="vC" type="button">✕</button></div><div class="v-side"><button class="v-ib" id="vFl" type="button" style="width:52px;height:52px;font-size:22px">🔥</button><span id="vFn" style="font-weight:800"></span></div>';
      document.body.appendChild(ov);
      function stopAudio() { if (audio) { audio.pause(); audio = null; } }
      function close() { clearInterval(timer); stopAudio(); ov.remove(); }
      function show() {
        var s = list[i]; if (!s) return close();
        var stg = $('#vS', ov); stg.innerHTML = '<img class="bg" src="' + esc(s.image) + '" alt="">' + (s.caption ? '<div class="v-cap">' + esc(s.caption) + '</div>' : '') + (s.music ? '<div class="v-mus">🎵 ' + esc(s.music.title) + ' · ' + esc(s.music.artist) + '</div>' : '');
        if (s.lyrics) stg.appendChild(lyEl(s.lyrics.lines, s.lyrics.x, s.lyrics.y, s.lyrics.scale));
        $('#vAgo', ov).textContent = ago(s.createdAt); $('#vFn', ov).textContent = s.flames ? s.flames : '';
        $('#vFl', ov).style.display = s.mine ? 'none' : ''; $('#vFl', ov).style.opacity = s.flamed ? .5 : 1; $('#vDel', ov).style.display = s.mine ? '' : 'none';
        Array.prototype.forEach.call(ov.querySelectorAll('.v-bars b'), function (b, n) { b.style.width = n < i ? '100%' : '0'; });
        stopAudio(); if (s.music) { audio = new Audio(s.music.preview); audio.loop = true; audio.play().catch(function () {}); }
        t0 = Date.now();
      }
      function go(n) { i = n; if (i < 0) i = 0; if (i >= list.length) return close(); show(); }
      timer = setInterval(function () {
        if (held) { t0 += 100; return; }
        var p = Math.min(1, (Date.now() - t0) / DUR), b = ov.querySelectorAll('.v-bars b')[i]; if (b) b.style.width = p * 100 + '%';
        if (p >= 1) go(i + 1);
      }, 100);
      $('#vS', ov).addEventListener('touchstart', function () { held = true; }, { passive: true });
      ['touchend', 'touchcancel'].forEach(function (ev) { $('#vS', ov).addEventListener(ev, function () { held = false; }, { passive: true }); });
      $('#vS', ov).onclick = function (e) { go(e.clientX < window.innerWidth * 0.35 ? i - 1 : i + 1); };
      $('#vC', ov).onclick = close;
      $('#vFl', ov).onclick = function () {
        var s = list[i]; if (s.flamed) return showAlert('Flamme déjà donnée.', 'info');
        apiFetch('/api/status/' + s.id + '/flame', { method: 'POST', body: '{}' }).then(J).then(function (r) {
          if (r.success) { s.flamed = true; s.flames = r.flames; show(); showAlert('Flamme envoyée 🔥', 'success'); } else showAlert(r.message || 'Erreur.', 'error');
        });
      };
      $('#vDel', ov).onclick = function () {
        if (!confirm('Supprimer ce statut ?')) return;
        apiFetch('/api/status/' + list[i].id + '/delete', { method: 'POST', body: '{}' }).then(J).then(function (r) {
          if (r.success) { list.splice(i, 1); showAlert('Statut supprimé.', 'success'); if (!list.length) close(); else { ov.querySelector('.v-bars').innerHTML = list.map(function () { return '<i><b></b></i>'; }).join(''); go(Math.min(i, list.length - 1)); } } else showAlert(r.message || 'Erreur.', 'error');
        });
      };
      show();
    }).catch(function () { showAlert('Erreur réseau.', 'error'); });
  }
  window.blkViewStatus = view; window.blkComposeStatus = compose;

  document.addEventListener('click', function (e) {
    var n = e.target.closest && e.target.closest('.v-note[data-from]'); if (n) return view(n.dataset.from);
    var a = e.target.closest && e.target.closest('#blkSP .blk-sp-avatar'), pg = $('#blkSP');
    if (a && pg && pg.classList.contains('v-has')) view(pg.dataset.sid);
  });

  // ---------- boutons et logo
  var wrapped = false;
  setInterval(function () {
    try {
      var brand = $('#pageHome .brand-row');
      if (brand && !$('.v-logo', brand)) {
        var l = document.createElement('div'); l.className = 'v-logo'; l.innerHTML = '<img src="logo-anim-haut.png" alt=""><img src="logo-anim-bas.png" alt="BLK">'; brand.insertBefore(l, brand.firstChild);
      }
      var pub = $('#btnPublish');
      if (pub && !$('#vStBtn')) {
        var b = document.createElement('button'); b.id = 'vStBtn'; b.type = 'button'; b.className = 'btn btn-outline'; b.style.marginBottom = '16px'; b.textContent = 'Publier sur son statut';
        b.onclick = compose; pub.insertAdjacentElement('afterend', b);
      }
      var av = $('#profileAvatarContainer');
      if (av && !av.dataset.vs) {
        av.dataset.vs = '1';
        av.addEventListener('click', function (e) {
          e.stopImmediatePropagation(); e.preventDefault();
          var s = sheet('<div class="blk-sheet-h"><strong>Photo de profil</strong><button class="blk-x" type="button">✕</button></div><div id="vM"></div>');
          $('.blk-x', s).onclick = function () { s.remove(); };
          [['Ajouter un statut', 'btn-primary', compose], ['Voir mes statuts', 'btn-outline', function () { view(currentUserId); }], ['Changer la photo de profil', 'btn-outline', function () { $('#profilePhotoInput').click(); }]].forEach(function (x) {
            var bt = document.createElement('button'); bt.type = 'button'; bt.className = 'btn ' + x[1]; bt.style.marginBottom = '8px'; bt.textContent = x[0];
            bt.onclick = function () { s.remove(); x[2](); }; $('#vM', s).appendChild(bt);
          });
        }, true);
      }
      if (!wrapped && window.blkShowSellerProfile) {
        wrapped = true; var orig = window.blkShowSellerProfile;
        window.blkShowSellerProfile = function (id, name) {
          orig(id, name);
          setTimeout(function () {
            var pg = $('#blkSP'); if (!pg) return; pg.dataset.sid = id;
            apiFetch('/api/status/user/' + id).then(J).then(function (d) { if (d.success && d.data.length) pg.classList.add('v-has'); }).catch(function () {});
          }, 60);
        };
      }
    } catch (e) { console.warn('statuts :', e); }
  }, 800);
})();


/* code secret à 8 chiffres, blocage après 5 erreurs (bouton Instagram), contrôle de version */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); }, P8 = {}, swapped = [], asked = false, toasted = false, born = Date.now();
  function weak6(t) { return /^(\d)\1{5}$/.test(t) || '01234567890123'.indexOf(t) >= 0 || '98765432109876'.indexOf(t) >= 0; }
  function h6(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; return String(h % 1000000).padStart(6, '0'); }
  function tok(p) { for (var i = 0; i < 30; i++) { var t = h6(p + ':' + i); if (!weak6(t)) return t; } return '482913'; }
  function isPin(el) { return el && el.tagName === 'INPUT' && el.type === 'password' && el.getAttribute('inputmode') === 'numeric'; }
  function pins() { return Array.prototype.slice.call(document.querySelectorAll('input[type=password][inputmode=numeric]')); }

  // les champs de code acceptent 8 chiffres (les anciens scripts les coupaient à 6)
  document.addEventListener('input', function (e) { if (isPin(e.target)) e.target.__raw = e.target.value.replace(/\D/g, '').slice(0, 8); }, true);
  document.addEventListener('input', function (e) { var t = e.target; if (isPin(t) && t.__raw !== undefined && t.value !== t.__raw) t.value = t.__raw; });
  // au moment de valider, les anciens contrôles voient un code de 6 chiffres ; le vrai code part dans « pinMap »
  function swap() {
    pins().forEach(function (el) {
      var r = el.__raw;
      if (r && r.length === 8 && el.value === r) { var t = tok(r); P8[t] = { p: r, at: Date.now() }; swapped.push([el, r]); el.value = t; }
    });
    if (swapped.length) setTimeout(function () { swapped.forEach(function (x) { x[0].value = x[1]; }); swapped = []; }, 0);
  }
  ['click', 'submit'].forEach(function (ev) { document.addEventListener(ev, swap, true); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Enter') swap(); }, true);

  var lockUntil = 0, lockTimer = null;
  function showLock(d) {
    var box = $('#loginErrorOnb'); if (!box) return;
    var until = Number(d.until) || (Date.now() + 14 * 3600000), total = 14 * 3600000; lockUntil = until;
    box.style.display = 'block'; clearInterval(lockTimer);
    box.innerHTML = '<div class="v-lock"><svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10.5" width="16" height="10.5" rx="3"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/><circle cx="12" cy="15.7" r="1.3" fill="currentColor"/></svg>' +
      '<b>Compte verrouillé</b><span>Trop d’erreurs de code. Tu pourras réessayer dans</span>' +
      '<div class="v-cd"><div><i id="vlH">00</i><small>heures</small></div><em>:</em><div><i id="vlM">00</i><small>min</small></div><em>:</em><div><i id="vlS">00</i><small>sec</small></div></div>' +
      '<div class="v-bar"><u id="vlB"></u></div><a href="https://www.instagram.com/blk.marketplace" target="_blank" rel="noopener">Besoin d’aide ? Écris-nous sur Instagram</a></div>';
    function pad(n) { return ('0' + n).slice(-2); }
    function step() {
      var left = lockUntil - Date.now();
      if (left <= 0) { clearInterval(lockTimer); lockUntil = 0; box.style.display = 'none'; box.innerHTML = ''; return; }
      var s = Math.floor(left / 1000);
      $('#vlH', box).textContent = pad(Math.floor(s / 3600)); $('#vlM', box).textContent = pad(Math.floor(s % 3600 / 60)); $('#vlS', box).textContent = pad(s % 60);
      $('#vlB', box).style.width = Math.max(0, Math.min(100, left / total * 100)) + '%';
    }
    step(); lockTimer = setInterval(step, 1000);
  }
  document.addEventListener('submit', function (e) {
    if (lockUntil > Date.now() && e.target && e.target.id === 'loginFormOnb') { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  window.__blkPinMap = function () { var m = {}, any = false, n = Date.now(); Object.keys(P8).forEach(function (k) { if (n - P8[k].at > 600000) delete P8[k]; else { m[k] = P8[k].p; any = true; } }); return any ? m : null; };
  var _a = window.apiFetch;
  window.apiFetch = function (url, options) {
    options = options || {};
    if (options.method === 'POST' && typeof options.body === 'string') {
      var m = {}, any = false, n = Date.now();
      Object.keys(P8).forEach(function (k) { if (n - P8[k].at > 600000) delete P8[k]; else { m[k] = P8[k].p; any = true; } });
      if (any) { try { var b = JSON.parse(options.body); b.pinMap = m; options = Object.assign({}, options, { body: JSON.stringify(b) }); } catch (e) {} }
    }
    var p = _a(url, options);
    if (url === '/api/auth/login' || url === '/api/auth/google') p.then(function (r) {
      r.clone().json().then(function (d) {
        if (d && d.locked) setTimeout(function () { showLock(d); }, 80);
      }).catch(function () {});
    }).catch(function () {});
    return p;
  };

  setInterval(function () {
    try {
      pins().forEach(function (el) {
        if (el.maxLength !== 8) el.maxLength = 8;
        if (/6 chiffres/.test(el.placeholder)) el.placeholder = el.placeholder.replace('6 chiffres', '8 chiffres');
      });
      Array.prototype.forEach.call(document.querySelectorAll('.blk-code-card p.s, .blk-sheet .note'), function (p) { if (/6 chiffres/.test(p.textContent)) p.textContent = p.textContent.replace(/6 chiffres/g, '8 chiffres'); });
      // connexion : le code est demandé tout de suite, avant le test anti-robot
      var f = $('#loginFormOnb'), err = $('#loginErrorOnb');
      if (f && err && !$('#loginPinOnb')) {
        var g = document.createElement('div'); g.className = 'onboard-input-group';
        g.innerHTML = '<input type="password" id="loginPinOnb" inputmode="numeric" maxlength="8" placeholder="Code secret (8 chiffres)" autocomplete="off">';
        err.parentNode.insertBefore(g, err);
      }
      var app = $('#appContainer.active');
      if (app && !toasted && Date.now() - born > 4000) { toasted = true; showAlert('Version 20 chargée ✓', 'info'); }
      // anciens comptes : passage obligatoire au code à 8 chiffres
      if (app && !asked && typeof authToken !== 'undefined' && authToken && typeof currentUserId !== 'undefined' && currentUserId && Date.now() - born > 6000) {
        asked = true;
        apiFetch('/api/users/' + currentUserId).then(function (r) { return r.json(); }).then(function (d) {
          if (d && d.success && d.data && d.data.hasPin && d.data.pin8 === false && window.blkOpenPinSetup) {
            showAlert('Pour ta sécurité, choisis un nouveau code secret à 8 chiffres.', 'info'); window.blkOpenPinSetup({ change: true, required: true });
          }
        }).catch(function () {});
      }
    } catch (e) { console.warn('code 8 chiffres :', e); }
  }, 600);
})();


/* toutes les requêtes portent le vrai code à 8 chiffres (y compris le changement de compte) + choix du nouveau compte / compte existant */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var _f = window.fetch;
  window.fetch = function (url, o) {
    try {
      if (o && o.method === 'POST' && typeof o.body === 'string' && o.body.indexOf('"pin"') > -1 && o.body.indexOf('pinMap') < 0 && String(url).indexOf('/api/') > -1) {
        var map = window.__blkPinMap && window.__blkPinMap();
        if (map) { var b = JSON.parse(o.body); b.pinMap = map; o = Object.assign({}, o, { body: JSON.stringify(b) }); }
      }
    } catch (e) {}
    return _f.call(this, url, o);
  };

  function go(mode) {
    try {
      if (authToken) fetch(BACKEND_URL + '/api/users/online', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken }, body: JSON.stringify({ online: false }), keepalive: true }).catch(function () {});
      localStorage.setItem('blk_add_account', '1'); localStorage.setItem('blk_add_mode', mode);
      ['authToken', 'currentUserId', 'currentUser', 'blk_push_endpoint'].forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) {}
    location.reload();
  }
  function choose() {
    var ov = document.createElement('div'); ov.className = 'blk-sheet-ov'; ov.style.zIndex = 9950;
    ov.innerHTML = '<div class="blk-sheet"><div class="blk-sheet-h"><strong>Ajouter un compte</strong><button class="blk-x" type="button">✕</button></div>' +
      '<button class="btn btn-primary" id="vNew" type="button" style="margin-bottom:8px">Créer un nouveau compte</button>' +
      '<button class="btn btn-outline" id="vOld" type="button">Me connecter à un compte existant</button></div>';
    document.body.appendChild(ov);
    ov.onclick = function (e) { if (e.target === ov || e.target.classList.contains('blk-x')) ov.remove(); };
    $('#vNew', ov).onclick = function () { go('register'); };
    $('#vOld', ov).onclick = function () { go('login'); };
  }
  document.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('#acAdd')) { e.stopImmediatePropagation(); e.preventDefault(); var s = $('.blk-sheet-ov'); choose(); }
  }, true);
  var mode = localStorage.getItem('blk_add_mode');
  if (mode) {
    localStorage.removeItem('blk_add_mode');
    if (mode === 'login') setTimeout(function () { try { goToOnboardScreen('onbLogin'); } catch (e) {} }, 400);
  }
})();


/* code en 8 cadres, logo d'accueil, rendez-vous des lives, compte à rebours */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var st = document.createElement('style');
  st.textContent =
    '.v-cferr{font-size:12px;color:#fff;background:rgba(0,0,0,.4);padding:8px 10px;border-radius:10px;margin:6px 0;line-height:1.4}.v-pinlab{display:block;font-size:12.5px;font-weight:700;margin:4px 4px 6px;color:inherit}.onboard-input-group .v-pinlab{color:rgba(255,255,255,.95)}.v-pinwrap{position:relative;width:100%}.v-pinwrap input{position:absolute!important;inset:0;width:100%!important;height:100%!important;opacity:0;font-size:16px!important;z-index:2;padding:0!important;margin:0!important;border:0!important;background:transparent!important}' +
    '.v-boxes{display:flex;gap:6px;pointer-events:none}.v-boxes i{flex:1;height:52px;border-radius:11px;background:#fff;border:1.5px solid rgba(0,0,0,.08);box-shadow:0 2px 8px rgba(0,0,0,.1);display:flex;align-items:center;justify-content:center;transition:border-color .15s,box-shadow .15s}' +
    '.v-boxes i.f::after{content:"";width:11px;height:11px;border-radius:50%;background:#0b0b1a}.v-boxes i.a{border-color:#7f86c6;box-shadow:0 0 0 3px rgba(127,134,198,.3)}' +
    '.v-lock{background:rgba(0,0,0,.3);border:1px solid rgba(255,255,255,.4);border-radius:22px;padding:18px 14px;text-align:center;color:#fff;display:flex;flex-direction:column;align-items:center;gap:8px;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}' +
    '.v-lock b{font-size:18px}.v-lock span{font-size:13px;opacity:.92}.v-cd{display:flex;align-items:center;gap:6px;margin:4px 0}.v-cd div{background:#fff;color:#C0392B;border-radius:14px;width:70px;padding:8px 0;display:flex;flex-direction:column;align-items:center;box-shadow:0 4px 12px rgba(0,0,0,.2)}' +
    '.v-cd i{font-style:normal;font-size:30px;font-weight:800;line-height:1.1;font-variant-numeric:tabular-nums}.v-cd small{font-size:10px;opacity:.7;letter-spacing:.5px}.v-cd em{font-style:normal;font-size:26px;font-weight:800}' +
    '.v-bar{width:100%;height:6px;border-radius:6px;background:rgba(255,255,255,.3);overflow:hidden}.v-bar u{display:block;height:100%;background:#fff;border-radius:6px;transition:width 1s linear}.v-lock a{color:#fff;font-weight:700;font-size:12.5px;text-decoration:underline;margin-top:4px}' +
    '#onbLogoImg,#onbWelcomeLogoImg{display:none!important}.v-wlogo{position:relative;width:150px;height:140px;background:#fff;border-radius:34px;box-shadow:0 14px 34px rgba(0,0,0,.28)}.v-wlogo img{position:absolute;left:16px;top:16px;width:calc(100% - 32px);height:calc(100% - 32px);object-fit:contain}' +
    '.v-rdv{margin-bottom:10px}.v-rdv label{display:block;font-size:12.5px;font-weight:700;margin-bottom:6px}.v-rdv select{width:100%;padding:13px;border:1.5px solid var(--border);border-radius:14px;font-size:16px;background:var(--input-bg);color:var(--text)}';
  document.head.appendChild(st);

  function paint(el) { var n = (el.value || '').length, on = document.activeElement === el, bx = el.parentNode.firstChild; Array.prototype.forEach.call(bx.children, function (b, i) { b.className = (i < n ? 'f' : '') + (on && i === Math.min(n, 7) ? ' a' : ''); }); }
  function make(el) {
    el.dataset.vb = '1';
    var w = document.createElement('div'), bx = document.createElement('div'); w.className = 'v-pinwrap'; bx.className = 'v-boxes';
    for (var i = 0; i < 8; i++) bx.appendChild(document.createElement('i'));
    var lab = document.createElement('span'); lab.className = 'v-pinlab'; lab.textContent = (/ancien|actuel/i.test(el.placeholder) ? 'Code actuel' : (el.id === 'regPin2' || el.id === 'bp2' || el.id === 'gsPin2' ? 'Confirme ton code secret (8 chiffres)' : 'Code secret (8 chiffres)'));
    el.parentNode.insertBefore(lab, el); el.parentNode.insertBefore(w, el); w.appendChild(bx); w.appendChild(el); paint(el);
  }
  ['input', 'focusin', 'focusout'].forEach(function (ev) { document.addEventListener(ev, function (e) { if (e.target && e.target.dataset && e.target.dataset.vb) paint(e.target); }); });

  function rdvOptions() {
    var now = Date.now(), out = '', t = Math.ceil((now + 20 * 60000) / 1800000) * 1800000, today = new Date().getDate();
    for (; t <= now + 6 * 3600000; t += 1800000) {
      var d = new Date(t), hh = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
      out += '<option value="' + t + '">' + (d.getDate() === today ? 'Aujourd’hui' : 'Demain') + ' à ' + hh + '</option>';
    }
    return out;
  }
  setInterval(function () {
    try {
      Array.prototype.slice.call(document.querySelectorAll('input[type=password][inputmode=numeric]')).forEach(function (el) { if (!el.dataset.vb) make(el); else paint(el); });
      ['#onbWelcome', '#onbWelcomeName'].forEach(function (s) {
        var c = $(s + ' .onboard-center'); if (c && !$('.v-wlogo', c)) { var w = document.createElement('div'); w.className = 'v-wlogo'; w.innerHTML = '<img src="logo-anim-haut.png" alt=""><img src="logo-anim-bas.png" alt="BLK">'; c.insertBefore(w, c.firstChild); }
      });
      var pin = $('#rsPin');
      if (pin && !$('#rsTime')) {
        var d = document.createElement('div'); d.className = 'v-rdv'; d.innerHTML = '<label>Heure de rendez-vous (dans les 6 prochaines heures)</label><select id="rsTime">' + rdvOptions() + '</select>';
        var tg = pin.closest('.v-pinwrap') || pin; tg.parentNode.insertBefore(d, tg);
      }
    } catch (e) { console.warn('v18', e); }
  }, 500);

  var _a = window.apiFetch;
  window.apiFetch = function (url, options) {
    if (/\/api\/lives\/[^\/]+\/items\/[^\/]+\/reserve$/.test(url) && options && typeof options.body === 'string') {
      var s = $('#rsTime'); if (!s || !s.value) return Promise.resolve(new Response(JSON.stringify({ success: false, message: 'Choisis une heure de rendez-vous.' }), { status: 400, headers: { 'Content-Type': 'application/json' } }));
      var b = JSON.parse(options.body); b.rdv = Number(s.value); b.rdvLabel = s.options[s.selectedIndex].text;
      options = Object.assign({}, options, { body: JSON.stringify(b) });
    }
    return _a(url, options);
  };
})();
