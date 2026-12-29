// התראות דחיפה — OneSignal
// מציע לגולש להירשם (תזמון ההצעה נקבע בלוח הבקרה של OneSignal)
// כל רכיב עם data-notify-btn הופך לכפתור הרשמה להתראות.
(function () {
  var APP_ID = '466f3fcf-f74e-4a0d-a6c8-d469728121ad';

  var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  var supported = 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;

  // הצגה מחדש של ההצעה, פעם אחת בכל דפדפן, למי שלא רשום, גם אם דחה אותה בעבר.
  // כדי להציג שוב לכולם בעתיד: משנים את התאריך. מי שחסם התראות בדפדפן, או ביטל הרשמה, לא יראה אותה.
  var REASK = '2026-12-29';
  function reask(OneSignal) {
    var KEY = 'notify-reask', shown = false;
    try { if (localStorage.getItem(KEY) === REASK) return; } catch (e) { return; }
    OneSignal.Slidedown.addEventListener('slidedownShown', function () {
      shown = true;
      try { localStorage.setItem(KEY, REASK); } catch (e) {}
    });
    // ההצעה הרגילה מופיעה אחרי 3 שניות; אם היא כבר הופיעה, אין צורך בעוד אחת
    setTimeout(function () {
      if (shown || !supported || Notification.permission === 'denied' || OneSignal.User.PushSubscription.optedIn) return;
      OneSignal.Slidedown.promptPush({ force: true });
    }, 5000);
  }

  var ready = null;   // הבטחה אחת ל-OneSignal מאותחל
  function load() {
    if (ready) return ready;
    ready = new Promise(function (resolve, reject) {
      window.OneSignalDeferred = window.OneSignalDeferred || [];
      window.OneSignalDeferred.push(async function (OneSignal) {
        try {
          await OneSignal.init({
            appId: APP_ID,
            promptOptions: {
              slidedown: {
                prompts: [{
                  type: 'push',
                  autoPrompt: true,
                  delay: { pageViews: 1, timeDelay: 3 },
                  text: {
                    actionMessage: 'רוצים לקבל התראה כשעולה שיחה חדשה מתורגמת?',
                    acceptButton: 'כן, עדכנו אותי',
                    cancelButton: 'לא עכשיו'
                  }
                }]
              }
            }
          });
          reask(OneSignal);
          resolve(OneSignal);
        } catch (e) { reject(e); }
      });
      var s = document.createElement('script');
      s.src = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js';
      s.defer = true;
      s.onerror = function () { reject(new Error('OneSignal blocked')); };
      document.head.appendChild(s);
    });
    ready.catch(function () { ready = null; });
    return ready;
  }

  function show(title, html) {
    var m = document.createElement('div');
    m.setAttribute('role', 'dialog');
    m.setAttribute('aria-modal', 'true');
    m.dir = 'rtl';
    m.style.cssText = 'position:fixed;inset:0;z-index:400;background:rgba(20,28,45,.55);display:flex;align-items:center;justify-content:center;padding:20px;font-family:Heebo,sans-serif';
    m.innerHTML =
      '<div style="background:#fff;color:#2a2a2a;border-radius:10px;padding:26px 24px;max-width:350px;text-align:center;box-shadow:0 20px 50px rgba(23,35,61,.25)">' +
        '<h3 style="margin:0 0 10px;color:#1a2942;font-size:1.2rem">' + title + '</h3>' +
        '<div style="line-height:1.7;margin-bottom:18px;font-size:1rem">' + html + '</div>' +
        '<button type="button" style="background:#1a2942;color:#fff;border:0;border-radius:8px;padding:10px 28px;font:inherit;cursor:pointer">הבנתי</button>' +
      '</div>';
    document.body.appendChild(m);
    var btn = m.querySelector('button');
    m.addEventListener('click', function (e) { if (e.target === m || e.target === btn) m.remove(); });
    btn.focus();
  }

  var IOS_HELP = '<ol style="text-align:right;margin:0;padding-inline-start:1.3em">' +
    '<li>לחצו על כפתור <b>השיתוף</b> בספארי (ריבוע עם חץ למעלה).</li>' +
    '<li>בחרו <b>"הוספה למסך הבית"</b>.</li>' +
    '<li>פתחו את האתר מהסמל החדש שבמסך הבית, היכנסו ל<b>"הצטרפות לעדכונים"</b> ולחצו שם על כפתור ההתראות.</li></ol>';
  var OTHER_WAY = 'אפשר לקבל עדכונים במייל או בווטסאפ, בעמוד <a href="/subscribe.html" style="color:#93690f">הצטרפות לעדכונים</a>.';

  function buttons() { return document.querySelectorAll('[data-notify-btn]'); }
  function markOn() {
    buttons().forEach(function (b) {
      b.textContent = 'ההתראות פועלות ✓';
      b.disabled = true;
    });
  }

  async function subscribe() {
    if (!supported) {
      if (isIOS && !standalone) show('התראות באייפון', IOS_HELP);
      else show('הדפדפן הזה לא תומך בהתראות', OTHER_WAY);
      return;
    }
    // הבקשה נשלחת מיד עם הלחיצה, לפני טעינת OneSignal: יש דפדפנים שחוסמים בקשה שמגיעה מאוחר יותר
    var perm = await Notification.requestPermission();
    if (perm === 'denied') {
      show('ההתראות חסומות בדפדפן', 'כדי לפתוח אותן: לחצו על הסמל שליד כתובת האתר, בחרו <b>הרשאות</b>, ואשרו <b>התראות</b>. אחר כך לחצו שוב על הכפתור.');
      return;
    }
    if (perm !== 'granted') return;   // סגרו את החלונית בלי לבחור
    try {
      var OneSignal = await load();
      await OneSignal.User.PushSubscription.optIn();
      markOn();
      show('נרשמתם בהצלחה', 'תקבלו התראה כשעולה שיחה חדשה מתורגמת.');
    } catch (e) {
      show('ההרשמה לא הושלמה', 'ייתכן שחוסם פרסומות מונע אותה. ' + OTHER_WAY);
    }
  }

  function wire() {
    buttons().forEach(function (b) {
      b.addEventListener('click', function () {
        if (b.dataset.busy) return;
        b.dataset.busy = '1';
        subscribe().finally(function () { delete b.dataset.busy; });
      });
    });
    load().then(function (OneSignal) {
      if (OneSignal.User.PushSubscription.optedIn) markOn();
      OneSignal.User.PushSubscription.addEventListener('change', function (e) { if (e.current.optedIn) markOn(); });
    }).catch(function () {});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
})();
