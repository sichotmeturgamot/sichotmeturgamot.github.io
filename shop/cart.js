/* סל קניות של החנות: נשמר בדפדפן (localStorage) ומשותף לכל דפי החנות */
(function () {
  var KEY = 'shop-cart';
  var MAXQ = { milon: 50, milonit: 20 };
  /* אם הדפדפן חוסם אחסון, הסל עובר בקישור (#c=milon.1-milonit.2) */
  var store = true; try { localStorage.setItem(KEY + '-t', '1'); localStorage.removeItem(KEY + '-t'); } catch (e) { store = false; }
  var mem = {};
  (location.hash.match(/c=([\w.-]+)/) || [, ''])[1].split('-').forEach(function (p) {
    var kv = p.split('.'); if (MAXQ[kv[0]]) mem[kv[0]] = parseInt(kv[1], 10) || 0;
  });
  function get() {
    if (!store) return Object.assign({}, mem);
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; }
  }
  function set(c) {
    var out = {};
    Object.keys(MAXQ).forEach(function (k) { var n = Math.max(0, Math.min(MAXQ[k], parseInt(c[k], 10) || 0)); if (n) out[k] = n; });
    mem = out;
    if (store) try { localStorage.setItem(KEY, JSON.stringify(out)); } catch (e) {}
    paint();
  }
  function count() { var c = get(), n = 0; Object.keys(c).forEach(function (k) { n += +c[k] || 0; }); return n; }
  function paint() {
    var n = count();
    if (!store) {
      var c = get(), h = Object.keys(c).map(function (k) { return k + '.' + c[k]; }).join('-');
      Array.prototype.forEach.call(document.querySelectorAll('a[href^="shop-order.html"]'), function (a) {
        a.setAttribute('href', 'shop-order.html' + (h ? '#c=' + h : ''));
      });
    }
    Array.prototype.forEach.call(document.querySelectorAll('[data-cart-count]'), function (el) {
      el.textContent = n ? String(n) : ''; el.style.display = n ? '' : 'none';
    });
  }
  var st = document.createElement('style');
  st.textContent = '.cart-n{display:inline-block;min-width:1.5em;margin-inline-start:6px;padding:0 6px;border-radius:999px;background:#fff;color:#1b2540;border:1px solid rgba(0,0,0,.15);font-size:.8em;line-height:1.5;text-align:center}' +
    '.cart-toast{position:fixed;inset-inline:16px;bottom:18px;margin:auto;max-width:420px;z-index:50;background:#fff;color:#1b2540;border:1px solid #e6dfcf;border-radius:12px;box-shadow:0 8px 28px rgba(0,0,0,.14);padding:14px 16px;display:flex;align-items:center;gap:12px;justify-content:space-between;font-size:.95rem}' +
    '.cart-toast a{background:#1b2540;color:#fff;border-radius:8px;padding:8px 14px;font-weight:600;white-space:nowrap;text-decoration:none}';
  document.head.appendChild(st);
  var tEl, tTimer;
  function toast(name) {
    if (!tEl) {
      tEl = document.createElement('div'); tEl.className = 'cart-toast'; tEl.setAttribute('role', 'status');
      tEl.innerHTML = '<span></span><a href="shop-order.html">לסל ולהזמנה</a>';
      document.body.appendChild(tEl); paint();
    }
    tEl.firstChild.textContent = (name || 'המוצר') + ' נוסף לסל';
    tEl.style.display = 'flex';
    clearTimeout(tTimer); tTimer = setTimeout(function () { tEl.style.display = 'none'; }, 6000);
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('[data-add]'); if (!a) return;
    e.preventDefault();
    var k = a.getAttribute('data-add'), c = get();
    c[k] = (+c[k] || 0) + 1; set(c); toast(a.getAttribute('data-name'));
  });
  window.ShopCart = { get: get, set: set, count: count };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', paint); else paint();
})();
