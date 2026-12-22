/* הורדת חלקי PDF מהשרת + מטמון בדפדפן. משותף לקורא (rayatz-read.html) ולרשימה (rayatz.html).
   כל בקשה לשרת עולה כשנייה, והקצב נמוך. לכן: מעט סבבים, ומעט בתים בכל סבב.
   הקובץ מחולק לבלוקים של 32KB; ברצף חסר נשלחת בקשה אחת, עם קריאה-קדימה. */
(function () {
  var API = 'https://sichos-translate.doviber.workers.dev', BL = 1 << 15, HEAD = 1 << 17, TAIL = 1 << 15;
  var CN = 'rz-pdf-v2', TTL = 3 * 864e5, MAXN = 3000;
  var URLK = true;
  var key = function () { try { return localStorage.getItem('rayatz-key') || ''; } catch (e) { return ''; } };
  var on = function () { return !!(window.caches && window.RZ_CONFIG && window.RZ_CONFIG.live); };
  try { if (window.caches) caches.delete('rz-pdf-v1'); } catch (e) {}

  // בקשת GET פשוטה (הטווח בכתובת), בלי בקשת בדיקה מקדימה של הדפדפן. רק אם נדחתה: בכותרות.
  async function getK(path, rg) {
    var k = key(), opt = rg ? { cache: 'no-store' } : {};
    if (URLK) {
      var r = await fetch(API + path + (rg ? '&r=' + rg : '') + (k ? '&k=' + encodeURIComponent(k) : ''), opt);
      if (r.status !== 401) return r;
      URLK = false;
    }
    var hd = { 'x-key': k }; if (rg) hd.Range = 'bytes=' + rg;
    return fetch(API + path, { headers: hd, cache: 'no-store' });
  }
  async function net(book, rg) {
    var r = await getK('/yid/pdf?book=' + encodeURIComponent(book), rg), e;
    if (r.status === 401) { e = new Error('unauthorized'); e.status = 401; throw e; }
    if (r.status === 200) { var all = new Uint8Array(await r.arrayBuffer()); return { a: 0, buf: all, size: all.length }; }
    if (r.status !== 206) throw new Error('pdf ' + r.status);
    var m = /bytes (\d+)-(\d+)\/(\d+)/.exec(r.headers.get('Content-Range') || ''); if (!m) throw new Error('pdf no-range');
    return { a: +m[1], buf: new Uint8Array(await r.arrayBuffer()), size: +m[3] };
  }
  var pre = function (book) { return '/__rzpdf/' + encodeURIComponent(book) + '/'; };
  async function drop(book) { try { var c = await caches.open(CN), ks = await c.keys(); for (var i = 0; i < ks.length; i++) if (new URL(ks[i].url).pathname.indexOf(pre(book)) === 0) await c.delete(ks[i]); } catch (e) {} }
  async function cget(book, name) {
    if (!on()) return null;
    try {
      var r = await (await caches.open(CN)).match(pre(book) + name); if (!r || Date.now() - r.headers.get('x-t') > TTL) return null;
      var buf = new Uint8Array(await r.arrayBuffer()), size = +r.headers.get('x-size');
      return buf.length && size ? { a: +r.headers.get('x-a'), buf: buf, size: size } : null;
    } catch (e) { return null; }
  }
  async function cput(book, name, a, buf, size) {
    if (!on()) return;
    try { await (await caches.open(CN)).put(pre(book) + name, new Response(buf.slice(), { headers: { 'x-a': String(a), 'x-size': String(size), 'x-t': String(Date.now()) } })); } catch (e) {}
  }
  setTimeout(async function () { try { if (on() && (await (await caches.open(CN)).keys()).length > MAXN) await caches.delete(CN); } catch (e) {} }, 8000);

  // תחילת הקובץ וסופו: בלעדיהם אי אפשר לפתוח אותו. הרשימה מביאה אותם מראש.
  var ends = {};
  function part(book, name, rg) {
    return cget(book, name).then(function (h) { return h || net(book, rg).then(function (R) { cput(book, name, R.a, R.buf, R.size); return R; }); });
  }
  function getEnds(book) {
    if (ends[book]) return ends[book];
    var o = ends[book] = { head: part(book, 'head', '0-' + (HEAD - 1)), tail: part(book, 'tail', '-' + TAIL).catch(function () { return null; }) };
    o.head.catch(function () { delete ends[book]; });
    return o;
  }

  // קורא טווחים מתוך ספר שגודלו ידוע
  function Reader(book, H, tail, log) {
    var size = H.size, mem = [], runEnd = {};   // mem[i]: הבטחה לבלוק i
    var len = function (i) { return Math.min(BL, size - i * BL); };
    var seed = function (a, buf) { for (var i = Math.ceil(a / BL); i * BL + len(i) <= a + buf.length && len(i) > 0; i++) if (!mem[i]) mem[i] = Promise.resolve(buf.subarray(i * BL - a, i * BL - a + len(i))); };
    seed(0, H.buf);
    var T = tail, last = Math.ceil(size / BL);
    async function fetchRun(i, j) {   // [i, j)
      var a = i * BL, e = Math.min(j * BL, size);
      for (var k = 0; ; k++) {
        try {
          var R = await net(book, a + '-' + (e - 1));
          if (R.size !== size) { var x = new Error('pdf changed'); x.changed = true; throw x; }
          if (R.a !== a || R.buf.length !== e - a) throw new Error('pdf bad-range');
          for (var n = i; n < j; n++) cput(book, 'b' + n, n * BL, R.buf.subarray(n * BL - a, n * BL - a + len(n)), size);
          if (log) log('pdf blocks ' + i + '-' + (j - 1) + ' body ' + (R.buf.length >> 10) + 'KB');
          return R.buf;
        } catch (err) { if (err.status === 401 || err.changed || k >= 2) throw err; await new Promise(function (r) { setTimeout(r, 400 * (k + 1)); }); }
      }
    }
    async function need(i0, i1) {   // מוודא שבלוקים [i0,i1) בדרך; מרחיב קדימה
      var grow = runEnd[i0] || 4, want = Math.min(Math.max(i1, i0 + grow), last), miss = [], i;
      var idx = []; for (i = i0; i < want; i++) if (!mem[i]) idx.push(i);
      if (!idx.length) return;
      // סימון מיידי, כדי שבקשות מקבילות לא יורידו פעמיים
      var defs = {}; idx.forEach(function (n) { mem[n] = new Promise(function (ok, no) { defs[n] = { ok: ok, no: no }; }); mem[n].catch(function () {}); });
      var hits = await Promise.all(idx.map(function (n) { return cget(book, 'b' + n); }));
      idx.forEach(function (n, q) { var h = hits[q]; if (h && h.size === size && h.buf.length === len(n)) { defs[n].ok(h.buf); if (log) log('cache block ' + n); } else miss.push(n); });
      for (var p = 0; p < miss.length;) {
        var s = p; while (p + 1 < miss.length && miss[p + 1] === miss[p] + 1) p++; p++;
        (function (a, b) {
          runEnd[b] = Math.min(grow * 2, 8);   // מי שממשיך בדיוק מכאן קורא תמונה גדולה: להביא יותר
          fetchRun(a, b).then(function (buf) { for (var n = a; n < b; n++) defs[n].ok(buf.subarray((n - a) * BL, (n - a) * BL + len(n))); }, function (e) { for (var n = a; n < b; n++) { mem[n] = null; defs[n].no(e); } });
        })(miss[s], miss[p - 1] + 1);
      }
    }
    return {
      read: async function (begin, end) {
        var t = await T; if (t && t.size === size) { if (begin >= t.a) return t.buf.slice(begin - t.a, end - t.a); seed(t.a, t.buf); }
        if (end <= H.buf.length) return H.buf.slice(begin, end);
        var i0 = Math.floor(begin / BL), i1 = Math.ceil(end / BL);
        need(i0, i1);
        var ps = []; for (var i = i0; i < i1; i++) ps.push(mem[i]);
        var bs = await Promise.all(ps), out = new Uint8Array(end - begin);
        bs.forEach(function (b, q) { var o = (i0 + q) * BL, x = Math.max(begin, o), y = Math.min(end, o + b.length); out.set(b.subarray(x - o, y - o), x - begin); });
        return out;
      }
    };
  }
  // ---------- קריאה מהירה: עמוד = תמונת סריקה אחת, בבקשה אחת, בלי PDF.js ----------
  // ספרים שיש להם "מפתח עמודים" (rz-idx/<book>.json): היכן נמצאת תמונת כל עמוד בתוך ה-PDF.
  var FAST = {'ak-10': 2, 'ak-11': 2, 'ak-12': 2, 'ak-13': 2, 'ak-14': 2, 'ak-2': 2, 'ak-4': 2, 'ak-5': 2, 'ak-6': 2, 'ak-7': 2, 'ak-8': 2, 'ak-9': 1, 'ld-1': 2, 'ld-2': 2, 'ld-3': 2, 'ld-4': 2, 'ld-5': 2, 'tartzab': 2, 'tartzag': 2};   // ספר: גרסת המפתח
  var fidx = {}, fbytes = {};
  function fastIndex(book) {
    if (!FAST[book]) return Promise.reject(new Error('no-index'));
    if (!fidx[book]) { fidx[book] = fetch('/rz-idx/' + encodeURIComponent(book) + '.json?v=' + FAST[book]).then(function (r) { if (!r.ok) throw new Error('idx ' + r.status); return r.json(); }); fidx[book].catch(function () { delete fidx[book]; }); }
    return fidx[book];
  }
  async function fastBytes(book, I, n) {   // n: מספר עמוד (מ-1)
    var e = I.p[n - 1]; if (!e) throw new Error('no-page');
    var name = 'g' + n, k = book + '/' + name;
    if (fbytes[k]) return fbytes[k];
    return (fbytes[k] = (async function () {
      var h = await cget(book, name); if (h && h.size === I.size && h.buf.length === e[1]) return h.buf;
      for (var t = 0; ; t++) {
        try {
          var R = await net(book, e[0] + '-' + (e[0] + e[1] - 1));
          if (R.size !== I.size) { var x = new Error('pdf changed'); x.changed = true; throw x; }
          if (R.a !== e[0] || R.buf.length !== e[1]) throw new Error('bad-range');
          cput(book, name, R.a, R.buf, R.size); return R.buf;
        } catch (err) { if (err.status === 401 || err.changed || t >= 2) throw err; await new Promise(function (r) { setTimeout(r, 400 * (t + 1)); }); }
      }
    })()).catch(function (err) { delete fbytes[k]; throw err; });
  }
  var pool = [], jobs = {}, jid = 0;
  function worker(i) {
    if (!pool[i]) { pool[i] = new Worker('/rz-fast-worker.js?v=1'); pool[i].onmessage = function (ev) { var j = jobs[ev.data.id]; if (j) { delete jobs[ev.data.id]; ev.data.ok ? j.ok(ev.data) : j.no(new Error(ev.data.err)); } }; }
    return pool[i];
  }
  function fastDraw(bytes, I, n, tw, th) {   // מחזיר פיקסלים (RGBA) בגודל tw×th
    var e = I.p[n - 1], id = ++jid, w = worker(id % 2);
    return new Promise(function (ok, no) { jobs[id] = { ok: ok, no: no }; var b = bytes.slice().buffer; w.postMessage({ id: id, bytes: b, W: e[2], H: e[3], P: I.P[e[6]], tw: tw, th: th }, [b]); });
  }
  window.RZPDF = {
    fast: function (book) { return !!FAST[book]; }, fastIndex: fastIndex, fastBytes: fastBytes, fastDraw: fastDraw,
    // מהרשימה / מראש הדף: מפתח העמודים, ואם ידוע העמוד — גם הבתים שלו
    fastPrefetch: function (book, page) { if (!FAST[book]) return; var p = fastIndex(book); p.catch(function () {}); if (page) p.then(function (I) { if (page >= 1 && page <= I.p.length) return fastBytes(book, I, page); }).catch(function () {}); },
    getK: getK, ends: getEnds, reader: Reader, drop: drop,
    prefetch: function (book) { if (FAST[book]) { if (!(navigator.connection && navigator.connection.saveData)) RZPDF.fastPrefetch(book); return; } if (on() && !(navigator.connection && navigator.connection.saveData)) getEnds(book).head.catch(function () {}); }
  };
})();
