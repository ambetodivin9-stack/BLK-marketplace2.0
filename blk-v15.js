(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var norm = function (s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, ''); };
  var TAG = 'Quartier ';
  var CITIES = ['Brazzaville', 'Pointe-Noire', 'Dolisie', 'Nkayi', 'Oyo', 'Owando', 'Ouesso'];
  var Q = {
    brazzaville: ['Makélékélé', 'Bacongo', 'Poto-Poto', 'Moungali', 'Ouenzé', 'Talangaï', 'Mfilou', 'Madibou', 'Djiri'],
    pointenoire: ['Lumumba', 'Mvou-Mvou', 'Tié-Tié', 'Loandjili', 'Mongo-Mpoukou', 'Ngoyo']
  };
  var city = '', quartier = '';
  try { localStorage.setItem('blk_scope', 'mine'); } catch (e) {}

  var st = document.createElement('style');
  st.textContent =
    '.pcard .pc-img img,.pcard .pc-img.fx img{object-fit:cover!important}.pc-img{background:transparent!important}' +
    '.pcard.mine{box-shadow:0 0 0 2px rgba(231,76,60,.75),0 0 18px 4px rgba(231,76,60,.45)!important}' +
    '#blkScope{display:none!important}#blkPlace{display:flex;gap:8px;margin-bottom:10px}' +
    '#blkPlace select{flex:1;min-width:0;padding:10px 12px;border-radius:999px;border:1.5px solid var(--accent);background:var(--card-bg);color:var(--accent);font-weight:700;font-size:16px}' +
    '#brandLogoImg{background:none!important;box-shadow:none!important}';
  document.head.appendChild(st);

  function products() { try { return allProducts || []; } catch (e) { return []; } }
  function quartierOf(p) {
    var t = (p.hashtags || []).filter(function (h) { return String(h).indexOf(TAG) === 0; })[0];
    return t ? t.slice(TAG.length) : '';
  }
  function options(first, list, sel) {
    return '<option value="">' + first + '</option>' + list.map(function (v) {
      return '<option' + (v === sel ? ' selected' : '') + '>' + escapeHtml(v) + '</option>';
    }).join('');
  }
  function unique(list) {
    var seen = {};
    return list.filter(function (v) { var k = norm(v); if (!k || seen[k]) return false; seen[k] = 1; return true; });
  }
  var sig = '';
  function bar() {
    var gf = $('#genderFilters'); if (!gf) return;
    var b = $('#blkPlace');
    if (!b) {
      b = document.createElement('div'); b.id = 'blkPlace';
      b.innerHTML = '<select aria-label="Ville"></select><select aria-label="Quartier"></select>';
      gf.parentNode.insertBefore(b, gf); sig = '';
      b.addEventListener('change', function () {
        var s = $$('select', b);
        if (s[0].value !== city) { city = s[0].value; quartier = ''; } else quartier = s[1].value;
        apply();
      });
    }
    var cities = unique(CITIES.concat(products().map(function (p) { return p.city; })));
    var qs = unique((Q[norm(city)] || []).concat(products().filter(function (p) { return !city || norm(p.city) === norm(city); }).map(quartierOf)));
    var now = [cities, qs, city, quartier].join('|');
    if (now === sig) return; sig = now;
    var s = $$('select', b);
    s[0].innerHTML = options('📍 Toutes les villes', cities, city);
    s[1].innerHTML = options('Tous les quartiers', qs, quartier);
  }

  function apply() {
    bar();
    var shown = 0, cards = $$('#productsGrid .pcard');
    cards.forEach(function (c) {
      if (!c._p) {
        var img = $('img', c), src = img && img.getAttribute('src');
        c._p = products().filter(function (p) { return p.image === src || (p.images || []).indexOf(src) >= 0; })[0];
      }
      var p = c._p; if (!p) return;
      c.classList.toggle('mine', p.sellerId === currentUserId);
      var ok = (!city || norm(p.city) === norm(city)) && (!quartier || norm(quartierOf(p)) === norm(quartier));
      c.style.display = ok ? '' : 'none'; if (ok) shown++;
    });
    var e = $('#emptyHome'); if (e && cards.length) e.style.display = shown ? 'none' : 'block';
    $$('.contact-row-preview').forEach(function (el) { if (!el.textContent.trim()) el.textContent = '🎤 Note vocale'; });
    var pc = $('#pubCity');
    if (pc && !$('#pubQuartier')) {
      var d = document.createElement('div'); d.className = 'publish-field';
      d.innerHTML = '<label>Quartier</label><input type="text" id="pubQuartier" list="blkQ" maxlength="40" placeholder="Ex: Bacongo"><datalist id="blkQ"></datalist>';
      pc.closest('.publish-field').insertAdjacentElement('afterend', d);
      var fill = function () { $('#blkQ').innerHTML = (Q[norm(pc.value)] || []).map(function (q) { return '<option value="' + q + '">'; }).join(''); };
      pc.addEventListener('input', fill); fill();
    }
  }

  var api = window.apiFetch;
  window.apiFetch = function (url, o) {
    var i = $('#pubQuartier');
    if (url === '/api/articles' && o && o.method === 'POST' && i && i.value.trim()) {
      try {
        var b = JSON.parse(o.body); b.hashtags = [TAG + i.value.trim()].concat(b.hashtags || []);
        o = Object.assign({}, o, { body: JSON.stringify(b) });
      } catch (e) {}
    }
    return api(url, o);
  };

  var wait = false;
  new MutationObserver(function () {
    if (!wait) { wait = true; requestAnimationFrame(function () { wait = false; apply(); }); }
  }).observe(document.body, { childList: true, subtree: true });
  apply();document.head.insertAdjacentHTML('beforeend', '<style>.onboard-content{padding-bottom:30px!important}</style>');
})();
