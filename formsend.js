/* שליחת טפסים: קודם ישירות ל-FormSubmit; אם הוא לא זמין — לשרת הגיבוי של האתר (Cloudflare),
   ששומר את הפנייה ומעביר אותה למייל ברגע ש-FormSubmit חוזר. */
(function () {
  var BACKUP = 'https://sichos-feedback.doviber.workers.dev/';
  function post(url, data, ms) {
    var ctl = window.AbortController ? new AbortController() : null;
    var t = ctl ? setTimeout(function () { ctl.abort(); }, ms) : 0;
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(data),
      signal: ctl ? ctl.signal : undefined
    }).then(function (r) {
      clearTimeout(t);
      return r.json().catch(function () { return {}; }).then(function (j) { return { r: r, j: j }; });
    }, function (e) { clearTimeout(t); throw e; });
  }
  window.formSend = function (endpoint, data) {
    var to = endpoint.indexOf('@') < 0 ? 'orders' : 'main';
    return post(endpoint, data, 12000).then(function (x) {
      if (!x.r.ok || x.j.success === false || x.j.success === 'false') throw new Error(x.j.message || ('status ' + x.r.status));
      return x.j;
    }).catch(function (e) {
      return post(BACKUP + '?to=' + to, data, 15000).then(function (x) {
        if (!x.r.ok || !x.j.ok) throw e;
        return x.j;
      }, function () { throw e; });
    });
  };
})();
