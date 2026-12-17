/* BLK v14 : vocaux, non-lus et photo de groupe, bouton « Envoyer la commande », animation */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var st = document.createElement('style');
  st.textContent =
    '.v-mic,.v-x{border:none;border-radius:50%;width:42px;height:42px;flex-shrink:0;background:var(--input-bg);color:var(--accent);font-size:19px}' +
    '.v-mic.rec{width:auto;border-radius:22px;padding:0 14px;background:var(--accent);color:#fff;font-size:14px;font-weight:800}' +
    '.v-audio{width:220px;max-width:100%;height:40px;display:block}' +
    '.v-badge{background:#25D366;color:#fff;border-radius:999px;min-width:28px;height:28px;padding:0 6px;display:flex;align-items:center;justify-content:center;font-weight:700;margin-top:4px}' +
    '.v-send{margin-top:10px}' +
    '#blkIntro{position:fixed;inset:0;z-index:100000;background:#fff!important;display:flex;flex-direction:column;align-items:center;justify-content:center;transition:opacity .5s}' +
    '#blkIntro .lg{position:relative;width:220px;height:203px}#blkIntro .lg img{position:absolute;inset:0;width:100%;height:100%}' +
    '#blkIntro .h{animation:vTop .9s cubic-bezier(.34,1.4,.5,1) .2s both,vShine 1s ease 1.7s}' +
    '#blkIntro .b{animation:vBot .9s cubic-bezier(.34,1.4,.5,1) .2s both}' +
    '#blkIntro .nm{font:300 32px -apple-system,Arial,sans-serif;color:#E0272C;margin-top:20px;animation:vName .7s ease 1.2s both}#blkIntro .nm b{font-weight:800}' +
    '@keyframes vTop{from{opacity:0;transform:translateY(-120px)}}@keyframes vBot{from{opacity:0;transform:translateY(120px)}}' +
    '@keyframes vShine{50%{transform:scale(1.06);filter:drop-shadow(0 0 18px #F5A832)}}@keyframes vName{from{opacity:0;transform:translateY(14px)}}';
  document.head.appendChild(st);

  // ---- animation d'ouverture avec le logo
  (function () {
    var old = $('#blkIntro'); if (!old) return;   // déjà vue pendant cette visite
    old.remove();
    var d = document.createElement('div'); d.id = 'blkIntro';
    d.innerHTML = '<div class="lg"><img class="h" src="logo-anim-haut.png" alt=""><img class="b" src="logo-anim-bas.png" alt="BLK"></div><div class="nm"><b>BLK</b>marketplace</div>';
    document.body.appendChild(d);
    setTimeout(function () { d.style.opacity = 0; }, 3100);
    setTimeout(function () { d.remove(); }, 3650);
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

  // ---- notes vocales
  function addMic(bar, send) {
    if (!bar || $('.v-mic', bar)) return;
    var b = document.createElement('button'); b.type = 'button'; b.className = 'v-mic'; b.textContent = '🎤';
    var x = document.createElement('button'); x.type = 'button'; x.className = 'v-x'; x.textContent = '✕'; x.style.display = 'none';
    bar.insertBefore(x, bar.lastElementChild); bar.insertBefore(b, bar.lastElementChild);
    var rec = null, timer = null, cancel = false, wait = false;
    function stop(c) { cancel = c; if (rec && rec.state !== 'inactive') rec.stop(); }
    x.onclick = function () { stop(true); };
    b.onclick = function () {
      if (rec) return stop(false);
      if (wait) return;
      if (!window.MediaRecorder) return showAlert('Ton téléphone ne permet pas les vocaux ici.', 'error');
      wait = true;
      navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
        var chunks = [], sec = 0; cancel = false; wait = false;
        rec = new MediaRecorder(stream, { audioBitsPerSecond: 32000 });
        rec.ondataavailable = function (e) { chunks.push(e.data); };
        rec.onstop = function () {
          clearInterval(timer); stream.getTracks().forEach(function (t) { t.stop(); });
          var type = (rec.mimeType || 'audio/mp4').split(';')[0]; rec = null;
          b.className = 'v-mic'; b.textContent = '🎤'; x.style.display = 'none';
          if (cancel) return;
          var fr = new FileReader();
          fr.onload = function () {
            showAlert('Envoi du vocal…', 'info');
            apiFetch('/api/upload-audio', { method: 'POST', body: JSON.stringify({ base64: fr.result.split(',').pop(), mime: type }) })
              .then(function (r) { return r.json(); })
              .then(function (d) { if (!d.success) throw new Error(d.message); return send(d.url, Math.min(180, sec)); })
              .then(function (r) { return r.json(); })
              .then(function (d) { if (!d.success) throw new Error(d.message); })
              .catch(function (e) { showAlert(e.message || 'Vocal non envoyé.', 'error'); });
          };
          fr.readAsDataURL(new Blob(chunks, { type: type }));
        };
        rec.start(); b.className = 'v-mic rec'; b.textContent = 'Envoyer 0 s'; x.style.display = '';
        timer = setInterval(function () { sec++; b.textContent = 'Envoyer ' + sec + ' s'; if (sec >= 120 || !b.isConnected) stop(!b.isConnected); }, 1000);
      }).catch(function () { wait = false; showAlert('Autorise le micro dans les réglages.', 'error'); });
    };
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
      if (box.dataset.sig === sig) return; box.dataset.sig = sig;
      box.innerHTML = list.length ? list.map(function (m) {
        var mine = m.senderId === currentUserId, t = parseServerDate(m.createdAt);
        var body = m.audioUrl ? '<audio class="v-audio" controls preload="metadata" src="' + escapeHtml(m.audioUrl) + '"></audio>' : escapeHtml(m.text);
        return '<div class="message-row ' + (mine ? 'mine' : 'other') + '"><div class="message-bubble">' + body + '<span class="message-time">' + (t ? t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '') + (mine ? (m.read ? ' ✓✓' : ' ✓') : '') + '</span></div></div>';
      }).join('') : '<p class="empty">Aucun message</p>';
      box.scrollTop = box.scrollHeight;
      if (Date.now() - marked > 4000) { marked = Date.now(); apiFetch('/api/messages/read', { method: 'POST', body: JSON.stringify({ contactId: id }) }).catch(function () {}); }
    }).catch(function () {});
  };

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
      var a = document.createElement('audio'); a.controls = true; a.className = 'v-audio'; a.src = m[1];
      el.textContent = ''; el.appendChild(a);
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
      var show = leader && o && o.sellerId === currentUserId && o.status === 'en attente de confirmation', b = $('.v-send', card);
      if (show && !b) {
        b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-primary v-send'; b.textContent = 'Envoyer la commande';
        b.onclick = function (e) { e.stopPropagation(); card.dispatchEvent(new MouseEvent('contextmenu', { cancelable: true })); };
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
