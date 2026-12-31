// reload phrase + 17 sichos 20261231
// שרת החיפוש הסמנטי — גרסה 17: חיפוש דו־שלבי (ביטים ואז מדויק). גרסה 15: סינון לפי מקור (src) ו"עוד תוצאות" (more). גרסה 10 (הטקסט לתצוגה נשלח מהשרת): חיפוש מקורות (Claude בוחר קטעים) + "שאל את ה-AI" (תשובה מנוסחת עם מראי מקומות)
// Claude חושב מעט (effort: low) לפני שהוא בוחר
// דרוש: Binding מסוג Workers AI בשם AI, וסוד בשם ANTHROPIC_API_KEY
const SITE = 'https://sichotmeturgamot.com/';
const ALLOWED = ['https://sichotmeturgamot.com', 'https://www.sichotmeturgamot.com',
                 'https://sichotmeturgamot.github.io', 'http://localhost:8000', 'http://127.0.0.1:8000'];
const GOOGLE_CLIENT_ID = '696641021937-mqm27b0nkh18t82oh17su951btii7l3f.apps.googleusercontent.com', ADMINS = ['doviber@gmail.com'], USER_DAILY = 10, GLOBAL_DAILY = 300;
const MAX_Q = 200, TOP = 5, CAND = 60, PER_MIN = 12, SCALE = 400;
const A_CAND = 80, A_X = 30, A_TOP = 12, A_PER_MIN = 6;   // מצב תשובה
const MODEL = 'claude-haiku-5-5';

let IDX = null, TXT = null, GRP = null, BITS = null;
const K1 = 300;   // שלב 1 (ביטים) בוחר את 300 הקטעים המובילים; רק עליהם החישוב המדויק
const pop = x => { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24; };
const hits = new Map();

let DATA = null;   // R2: קבצי החיפוש הגדולים (לא ציבוריים)
async function getBuf(name) {
  if (DATA) { const o = await DATA.get(name); if (o) return o.arrayBuffer(); }
  const res = await fetch(SITE + name + '?v=58', { cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!res.ok) throw new Error(name + ' ' + res.status);
  return res.arrayBuffer();
}
async function loadIdx() {
  if (IDX) return IDX;
  const buf = await getBuf('search-vectors.bin');
  const h = new Uint32Array(buf, 0, 4);
  const N = h[0], dim = h[1], np = h[2], delta = h[3] / 1000;
  const parent = new Uint16Array(buf, 16, N), kids = Array.from({ length: np }, () => []);
  for (let i = np; i < N; i++) kids[parent[i]].push(i);
  return (IDX = { N, dim, np, delta, parent, kids, vec: new Int8Array(buf, 16 + 2 * N) });
}
async function loadBits() {   // search-bits.bin: לכל וקטור ביט לכל ממד (חיובי/לא) — לסינון ראשוני מהיר
  if (BITS) return BITS;
  return (BITS = new Uint32Array(await getBuf('search-bits.bin'), 8));
}
// search-tx.bin: רק טבלת ההיסטים בזיכרון; הטקסטים נקראים מ-R2 לפי הצורך (בלוק אחד לכל קטע)
const TXC = new Map(), TXC_MAX = 4000;
async function loadTxt() {
  if (TXT) return TXT;
  const { N, np, parent, kids } = await loadIdx(), ns = N - np;
  const h0 = await (await DATA.get('search-tx.bin', { range: { offset: 0, length: 8 } })).arrayBuffer();
  const [tnp] = new Uint32Array(h0, 0, 2);
  if (tnp !== np) throw new Error('search-tx.bin np mismatch ' + tnp + ' ' + np);
  const off = new Uint32Array(await (await DATA.get('search-tx.bin', { range: { offset: 8, length: 4 * (np + 1) } })).arrayBuffer());
  const base = 8 + 4 * (np + 1), dec = new TextDecoder();
  const kpos = new Int32Array(ns); for (let p = 0; p < np; p++) kids[p].forEach((i, j) => { kpos[i - np] = j; });
  const block = p => { const b = TXC.get(p); if (!b) throw new Error('text block not loaded ' + p); return b; };
  const txt = i => {
    if (i < np) return block(i)[0];
    if (i < np + ns) { const m = i - np; return block(parent[i])[3 + kpos[m]]; }
    if (i < 2 * np + ns) return block(i - np - ns)[2];
    return block(i - 2 * np - ns)[1];
  };
  txt.pre = async ps => {
    const need = [...new Set(ps)].filter(p => Number.isInteger(p) && p >= 0 && p < np && !TXC.has(p));
    await Promise.all(need.map(async p => {
      const o = await DATA.get('search-tx.bin', { range: { offset: base + off[p], length: off[p + 1] - off[p] } });
      TXC.set(p, dec.decode(await o.arrayBuffer()).split('\x1e'));
    }));
    if (TXC.size > TXC_MAX) { let k = TXC.size - TXC_MAX; for (const key of TXC.keys()) { if (k-- <= 0) break; TXC.delete(key); } }
    return txt;
  };
  return (TXT = txt);
}
async function loadGrp() {   // search-groups.bin: קוד מקור וסימון יידיש לכל קטע (קובץ קטן)
  if (GRP) return GRP;
  const b = await getBuf('search-groups.bin'), np = new Uint32Array(b, 0, 1)[0];
  return (GRP = { g: new Uint8Array(b, 4, np), yi: new Uint8Array(b, 4 + np, np) });
}

function cors(origin) {
  const ok = ALLOWED.includes(origin);
  return { 'Access-Control-Allow-Origin': ok ? origin : ALLOWED[0], 'Vary': 'Origin',
           'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
}
const json = (o, status, h) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...h } });

async function claude(env, prompt, maxTokens, ms, model, effort) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms || 25000);
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: ctl.signal,
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: model || MODEL, max_tokens: maxTokens, output_config: { effort: effort || 'low' }, messages: [{ role: 'user', content: prompt }] })
    });
    const j = await r.json();
    if (!r.ok) throw new Error((j.error && j.error.message) || ('status ' + r.status));
    return j.content.filter(c => c.type === 'text').map(c => c.text).join('');
  } finally { clearTimeout(t); }
}

// ביטוי מדויק: מחפש את מילות השאלה ברצף בטקסט (בלי ניקוד, גרשיים, פיסוק ורווחים) ומחזיר את הקטע שסביבן, או null
const PH_MIN = 3, PH_MAX = 100, PH_TOP = 5;
function phToks(s) {
  const out = [];
  for (const m of s.matchAll(/[א-ת\u0591-\u05C7"'״׳]+/g)) { const w = m[0].replace(/[\u0591-\u05C7"'״׳]/g, ''); if (w) out.push({ w, a: m.index, b: m.index + m[0].length }); }
  return out;
}
function phFind(x, qt) {
  const t = phToks(x);
  for (let i = 0; i + qt.length <= t.length; i++) {
    let j = 0; while (j < qt.length && t[i + j].w === qt[j].w) j++;
    if (j < qt.length) continue;
    let a = Math.max(0, t[i].a - 180), b = Math.min(x.length, t[i + j - 1].b + 180);
    if (a > 0) { const k = x.indexOf(' ', a); if (k >= 0 && k < t[i].a) a = k + 1; }
    if (b < x.length) { const k = x.lastIndexOf(' ', b); if (k >= t[i + j - 1].b) b = k; }
    return (a > 0 ? '… ' : '') + x.slice(a, b).trim() + (b < x.length ? ' …' : '');
  }
  return null;
}

async function rerank(env, q, cands, txt, np, ns) {
  await txt.pre(cands.map(c => c.p));
  const list = cands.map((c, k) => {
    const head = txt(c.p);                                  // "שם השיחה | תיאור"
    const body = c.m >= 0 ? txt(np + c.m) : txt(np + ns + c.p).slice(0, 700); // החתיכה שהתאימה, או תחילת הקטע
    return `[${k + 1}] ${head}\n${body}`;
  }).join('\n\n');
  const prompt = `להלן קטעים משיחות כ"ק אדמו"ר הריי"צ (ספר השיחות ולקוטי דיבורים). לכל קטע: שם השיחה, תקציר הנושאים שלו, ומובאה מהטקסט.

<קטעים>
${list}
</קטעים>

שאלת הלומד: ${q}

בחר עד ${TOP} קטעים שעוסקים ישירות בנושא השאלה או עונים עליה — גם אם הם משתמשים במילים אחרות (שים לב לתקציר הנושאים). דרג מהמתאים ביותר. אל תבחר קטעים שהקשר שלהם לשאלה רחוק.
כתוב בתשובה רק את מספרי הקטעים, מופרדים בפסיקים. אם אין אף קטע מתאים — כתוב 0.`;
  const out = await claude(env, prompt, 3000);
  rerank.last = out;
  const lastLine = out.trim().split('\n').pop();
  const nums = (lastLine.match(/\d+/g) || []).map(Number).filter(n => n >= 1 && n <= cands.length);
  return [...new Set(nums)].slice(0, TOP).map(n => cands[n - 1]);
}


// מצב שיחה (ניסוי, רק למנהל עם מפתח): שאלת המשך → שאלה עצמאית לחיפוש
async function rewriteQ(env, hist, q) {
  const conv = hist.map(t => `שאלה: ${t.q}\nתשובה: ${t.a.slice(0, 600)}`).join('\n\n');
  const prompt = `להלן שיחה בין לומד ל-AI על שיחות ואגרות כ"ק אדמו"ר הריי"צ, ואחריה שאלת המשך.
<שיחה>
${conv}
</שיחה>
שאלת ההמשך: ${q}

נסח את שאלת ההמשך מחדש כשאלה עצמאית ומלאה בעברית (עד 25 מילים), שמובנת בלי השיחה — עם הנושא, האנשים והפרטים שהיא מתייחסת אליהם. החזר רק את השאלה.`;
  return (await claude(env, prompt, 200, 15000)).trim().replace(/^["״]|["״]$/g, '');
}

async function answer(env, q, cands, txt, np, ns, chat) {
  await txt.pre(cands.map(c => c.p)); const grp = await loadGrp();
  const list = cands.map((c, k) => {
    const head = txt(c.p);
    const body = c.m >= 0 ? txt(np + c.m) : txt(np + ns + c.p).slice(0, 700);
    const yi = isYi(grp, c.p) ? ' (הקטע כתוב ביידיש)' : '';
    return `[${k + 1}] ${head}${yi}\n${body}`;
  }).join('\n\n');
  const prompt = `להלן קטעים משיחות כ"ק אדמו"ר הריי"צ (ספר השיחות ולקוטי דיבורים, בלשון הקודש). לכל קטע: מספר, שם השיחה, תקציר הנושאים, ומובאה מהטקסט.

<קטעים>
${list}
</קטעים>

${chat && chat.hist.length ? `<שיחה קודמת>
${chat.hist.map(t => `שאלה: ${t.q}\nתשובה: ${t.a}`).join('\n\n')}
</שיחה קודמת>

שאלת ההמשך של הלומד: ${chat.q}
(כלומר: ${q})
ענה על שאלת ההמשך בהקשר של השיחה הקודמת. אל תחזור על מה שכבר נאמר בה, אלא אם צריך בקצרה להקשר.` : 'שאלת הלומד: ' + q}

מי מדבר ועל מי — חשוב מאוד, אל תתבלבל:
- הדובר בשיחות הוא אדמו"ר הריי"צ. כשהוא אומר "אני", "שלי", "אלי" — הכוונה לאדמו"ר הריי"צ.
- "כ"ק אדמו"ר שליט"א" או "אד"ש" (ברשימות ובכותרות של השומעים) — זה אדמו"ר הריי"צ, הדובר.
- "כ"ק אאמו"ר", "הוד כ"ק אאמו"ר הרה"ק", "אבי", "כ"ק אדמו"ר נ"ע", "אדנ"ע", "הרבי נ"ע" — זה אביו, אדמו"ר הרש"ב, ולא אדמו"ר הריי"צ.
- "כ"ק אאזמו"ר", "זקני", "מוהר"ש" — אדמו"ר מהר"ש. "הצ"צ" — אדמו"ר הצמח צדק. "רבינו הזקן", "בעל התניא" — אדמו"ר הזקן.
- "הרבי" או "כ"ק אדמו"ר" בתוך סיפור על תקופה קודמת — הרבי של אותה תקופה לפי ההקשר (למשל לפני שנת תר"ף — אדמו"ר הרש"ב), ולא בהכרח אדמו"ר הריי"צ.
- בתשובה כתוב תמיד את השם המפורש (אדמו"ר הרש"ב, אדמו"ר הריי"צ וכו'), ואם לא ברור מהקטע על מי מדובר — אל תנחש; כתוב "הרבי" כמו בקטע.

כתוב תשובה בעברית לשאלה, על סמך הקטעים בלבד.
כללים:
- כל טענה בתשובה חייבת להופיע בקטעים. אל תוסיף ידע מבחוץ, אל תשער ואל תפרש מעבר למה שכתוב.
- אחרי כל משפט או פרט — ציין בסוגריים מרובעים את מספר הקטע שממנו הוא לקוח, למשל [3] או [3][7].
- השתמש רק בקטעים שעוסקים ישירות בשאלה (עד ${A_TOP} קטעים). התעלם מקטעים לא רלוונטיים.
- אם יש כמה היבטים — חלק לפסקאות קצרות, ופתח כל פסקה בכותרת קצרה מודגשת בתבנית **כותרת.**
- לפני הכתיבה בדוק: האם שני קטעים או יותר מתארים את אותו אירוע (אותם אנשים, אותו מקום או זמן, אותה מטרה) — גם אם בניסוח אחר? שיחות נאמרו בשנים שונות, ואותו סיפור מסופר בהן כמה פעמים בפרטים שונים.
- כשכמה קטעים מספרים את אותו סיפור או אירוע בפרטים שונים או סותרים — אל תמזג אותם לסיפור אחד, ואל תציג אותם כאירועים נפרדים שקרו זה אחר זה. הצג אותם כגרסאות שונות של אותו סיפור: "בשיחת [שם השיחה] מסופר ש... [n], ואילו בשיחת [שם השיחה] מסופר ש... [m]", וציין במפורש במה הגרסאות שונות.
- כשהדובר מסייג ("כמדומה לי", "אינני זוכר בבירור") — שמור על הסייג בתשובה.
- ציטוט קצר מדויק מהקטע — במירכאות ״...״. מקטע שכתוב ביידיש — אל תצטט ביידיש; כתוב את הדברים בעברית והוסף "(בתרגום חופשי)".
- סגנון: עברית ברורה ומכובדת, בכינויים המפורשים (אדמו״ר הזקן, אדמו״ר הרש״ב, אדמו״ר הריי״צ וכו').
- אורך: עד כ-250 מילים. שאלה ממוקדת — תשובה קצרה.
- אם הקטעים לא עונים על השאלה — כתוב רק: לא נמצאה תשובה לשאלה זו בשיחות שבאתר.
כתוב רק את התשובה עצמה, בלי הקדמה.${chat ? `\nבסוף, בשורה נפרדת שמתחילה במילה המשך: — הצע 3 שאלות המשך קצרות (עד 10 מילים כל אחת) שהלומד עשוי לרצות לשאול ושאפשר לענות עליהן מהשיחות, מופרדות ב- | ` : ''}`;
  let out = (await claude(env, prompt, 6000, 55000)).trim();
  answer.last = out;
  let follow = [];
  const fm = out.match(/(?:^|\n)[ \t>#*_-]*המשך[*_]*[ \t]*[:：][*_]*[ \t]*([\s\S]*)$/);
  if (fm) { follow = fm[1].split(/\||\n/).map(s => s.trim().replace(/^[-•*\d.)\s]+/, '').replace(/[*_]+$/, '').trim()).filter(Boolean).slice(0, 3); out = out.slice(0, fm.index).trim(); }
  // מספור מחדש לפי סדר ההופעה
  const map = new Map(), used = [];
  const text = out.replace(/\[(\d+)\]/g, (all, d) => {
    const n = +d; if (n < 1 || n > cands.length) return '';
    if (!map.has(n)) { map.set(n, used.length + 1); used.push(cands[n - 1]); }
    return '[' + map.get(n) + ']';
  });
  return { text, used, follow };
}

// קטעים ביידיש: הכותרת מסתיימת ב"· אידיש". תרגום — רק בלחיצה על "תרגם", ונשמר במטמון
function isYi(grp, p) { return !!grp.yi[p]; }
const TR_MODEL = 'claude-sonnet-5-5';
async function translate(env, x) {
  const prompt = `תרגם לעברית את הקטע הבא מתוך ספר השיחות של כ"ק אדמו"ר הריי"צ (קה"ת), שנכתב ביידיש (לעיתים עם מילים וציטוטים בלשון הקודש ובארמית).
הכללים:
- תרגום נאמן ומדויק, משפט אחר משפט. אל תסכם, אל תקצר, אל תפרש, אל תשמיט מילים ואל תוסיף מילים שאינן במקור (כגון "לאחרונה", "כידוע", "לפני כמה זמן"). אם משהו במקור לא ברור — תרגם אותו כלשונו ואל תנחש.
- שים לב לזמנים, לגופים ולמספרים. דברי המספר בגוף ראשון נשארים בגוף ראשון. קרובי משפחה (טאטע, זיידע, מומע וכד') — תרגם כלשונם (אבי, זקני, דודתי וכו').
- מילים, ביטויים וציטוטים שכבר בעברית/ארמית — השאר כמו שהם, בלי לתרגם.
- שמות אנשים ומקומות, ראשי תיבות וכינויים (אדמו"ר הזקן, הצמח צדק, מהר"ש, הרש"ב, ר' פלוני) — כפי שהם.
- עברית ברורה ותקנית בסגנון ספרי חסידות חב"ד (לשון הקודש מודרנית ומכובדת), בתחביר עברי טבעי ולא העתקה מילולית של מבנה המשפט היידי.
- שמור על חלוקת הפסקאות ועל מספור הסעיפים (א. ב. ג.).
- אל תוסיף הסברים או הערות. החזר רק את התרגום.

<קטע>
${x}
</קטע>`;
  try { return (await claude(env, prompt, 4000, 55000, TR_MODEL, 'medium')).trim(); }
  catch (e) { return (await claude(env, prompt, 4000, 40000)).trim(); }   // גיבוי: המודל הרגיל
}

async function gEmail(cred) {
  try {
    const tr = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(String(cred || '')));
    const t = tr.ok ? await tr.json() : null;
    if (t && t.aud === GOOGLE_CLIENT_ID && t.email_verified === 'true' && +t.exp * 1000 > Date.now()) return String(t.email).toLowerCase();
  } catch (e) {}
  return null;
}

// ===== המילון: החיפוש נעשה כאן, והקובץ המלא לא נמסר לדפדפן =====
const M_KEY = 'dictionary/milon_en.txt', M_TOP = 80, M_WORDS = 30, M_MIN = 150, M_DAY = 4000;   // בדקה: 30 מילים (דב, 27.12.2026), ולא יותר מ-150 פניות
const M_OPEN = false;   // הקובץ המלא חסום (27.12.2026). true = הכתובת הישנה מוסרת את כולו
let MIL = null, milChk = 0;
const mDay = new Map(), mHits = new Map();
function milNorm(s) {   // זהה ל-normalize() שב-milon.html
  s = s.replace(/[\u05B0-\u05C7]/g, '').replace(/\(ר\.\)/g, '').replace(/ײ/g, 'יי').replace(/ױ/g, 'וי').replace(/װ/g, 'וו');
  s = s.replace(/[׳״'"\u00AD\-־ ]/g, '').replace(/וו/g, 'ו').replace(/עה/g, 'ע');
  if (s.endsWith('ען')) s = s.slice(0, -2) + 'ן';
  if (s.endsWith('יג')) s = s.slice(0, -1) + 'ק';
  return s;
}
async function milFetch() {
  const o = await DATA.get(M_KEY, MIL ? { onlyIf: { etagDoesNotMatch: MIL.etag } } : undefined);
  if (!o) throw new Error('milon missing');
  if (!o.body) return;                                    // לא השתנה
  const E = [];
  for (const l of (await o.text()).split('\n')) {
    const a = l.indexOf('|'); if (a < 0) continue;
    const b = l.indexOf('|', a + 1), y = l.slice(0, a);
    E.push({ k: milNorm(y), y, h: b < 0 ? l.slice(a + 1) : l.slice(a + 1, b), e: b < 0 ? '' : l.slice(b + 1) });
  }
  MIL = { etag: o.etag, E, D: null, T: null };
}
async function loadMilon(ctx) {
  const now = Date.now();
  if (!MIL) { await milFetch(); milChk = now; }
  else if (now - milChk > 60000) { milChk = now; ctx.waitUntil(milFetch().catch(() => {})); }   // בדיקת עדכון ברקע, בלי לעכב את הגולש
  return MIL;
}
const milCmp = new Intl.Collator('he').compare;
function milSearch(M, q) {
  const st = [], co = [];
  for (const e of M.E) { const p = e.k.indexOf(q); if (p === 0) st.push(e); else if (p > 0) co.push(e); }
  st.sort((a, b) => a.k.length - b.k.length || milCmp(a.k, b.k));
  if (st.length < M_TOP) co.sort((a, b) => milCmp(a.k, b.k));
  return { n: st.length + co.length, r: st.concat(co).slice(0, M_TOP).map(e => [e.y, e.h, e.e]) };
}
// הדגמת המילונית: אותו חיפוש כמו בקושחה (מדויק, תחילית, כתיב אחר), עד 8 תוצאות
function devNorm(s) {
  s = s.replace(/[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/g, '').replace(/\(ר\.\)/g, '');
  s = s.replace(/ײ/g, 'יי').replace(/ױ/g, 'וי').replace(/װ/g, 'וו').replace(/[׳״'"\u00AD\- ]/g, '');
  s = s.replace(/עה/g, 'ע').replace(/ייי/g, 'יי').replace(/ווו/g, 'וו');
  if (s.endsWith('ען')) s = s.slice(0, -2) + 'ן';
  if (s.endsWith('יג')) s = s.slice(0, -1) + 'ק';
  return s;
}
function editDist(a, b, maxD) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i]; let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, curr[j]);
    }
    if (rowMin > maxD) return maxD + 1;
    prev = curr;
  }
  return prev[b.length];
}
const skel = s => s.replace(/[אהעיו]/g, '');
function milDev(M) {
  return M.D || (M.D = M.E.map(e => ({ y: e.y.trim(), h: e.h.trim(), n: devNorm(e.y.trim()) })).filter(e => e.y && e.h)
    .sort((a, b) => (a.n < b.n ? -1 : a.n > b.n ? 1 : 0)));
}
function devSearch(M, target) {
  const L = milDev(M), q = devNorm(target), qs = skel(q); let res = [], p = [], a = false;
  if (!q) return { r: [], a };
  for (const e of L) {
    if (e.n === q) { if (res.length < 8) res.push(e); }
    else if (e.n.startsWith(q) && !res.length && p.length < 8) p.push(e);
  }
  if (!res.length && !p.length && q.length >= 2) {
    const sk = [];
    for (const e of L) {
      if (!e.n || e.n[0] !== q[0]) continue;
      if (qs.length >= 2 && skel(e.n) === qs) { if (sk.length < 8) sk.push(e); }
      else if (p.length < 8 && Math.abs(e.n.length - q.length) <= 2 && editDist(e.n, q, 2) <= 2) p.push(e);
    }
    if (sk.length) p = sk;
  }
  if (!res.length && !p.length && qs.length >= 2) for (const e of L) if (p.length < 8 && skel(e.n) === qs) p.push(e);
  if (!res.length && p.length) { res = p; a = true; }
  return { r: res.map(e => [e.y, e.h]), a };
}
function milTrivia(M) {   // רשימה קבועה של 300 מילים, תמיד אותן מילים
  if (M.T) return M.T;
  const L = milDev(M), seen = {}; for (const e of L) seen[e.n] = (seen[e.n] || 0) + 1;
  const ok = L.filter(e => seen[e.n] === 1 && !e.h.includes(';') && e.h.length <= 24), step = Math.max(1, Math.floor(ok.length / 300));
  return (M.T = { r: ok.filter((_, i) => i % step === 0).slice(0, 300).map(e => [e.y, e.h]) });
}
function milLimit(req, q) {   // הגבלת כמות לכל כתובת, נגד הורדה של כל המילון. q ריק = הכנה בלבד, לא נספר כמילה
  const ip = req.headers.get('CF-Connecting-IP') || 'x', now = Date.now(), day = Math.floor(now / 864e5);
  const arr = (mHits.get(ip) || []).filter(x => now - x.t < 60000), d = mDay.get(ip);
  const c = d && d[0] === day ? d[1] : 0;
  // הקלדת אותיות של אותה מילה היא חיפוש אחד: המשך או מחיקה של מה שנשלח בחמש השניות האחרונות
  const same = x => x.q && now - x.t < 5000 && Math.abs(x.q.length - q.length) <= 2 && (x.q.startsWith(q) || q.startsWith(x.q));
  const fresh = !!q && !arr.some(same);
  if (arr.length >= M_MIN || c >= M_DAY || (fresh && arr.filter(x => x.n).length >= M_WORDS)) return false;
  arr.push({ t: now, q, n: fresh }); mHits.set(ip, arr); mDay.set(ip, [day, c + 1]);
  if (mHits.size > 5000) mHits.clear();
  if (mDay.size > 20000) mDay.clear();
  return true;
}

export default {
  async fetch(req, env, ctx) {
    if (env.DATA) DATA = env.DATA;
    const origin = req.headers.get('Origin') || '';
    const h = cors(origin);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    const url = new URL(req.url);

    if (url.searchParams.has('check')) {                    // בדיקת חיבור המפתח
      if (!env.ANTHROPIC_API_KEY) return json({ ok: false, msg: 'הסוד ANTHROPIC_API_KEY לא מוגדר בשרת' }, 200, h);
      try { await claude(env, 'ענה במילה אחת: שלום', 5); return json({ ok: true, msg: 'המפתח עובד ✓' }, 200, h); }
      catch (e) { return json({ ok: false, msg: 'שגיאה: ' + e.message }, 200, h); }
    }
    if (origin && !ALLOWED.includes(origin)) return json({ error: 'forbidden' }, 403, h);

    if (url.searchParams.get('mode') === 'milon') {
      const P = url.searchParams, jh = { ...h, 'Cache-Control': 'private, max-age=60' };
      if (P.has('w') || P.has('d') || P.has('t')) {        // חיפוש: רק מהאתר עצמו, עם הגבלת כמות
        if (!origin) return json({ error: 'forbidden' }, 403, h);
        if (!milLimit(req, (P.get('w') || P.get('d') || '').slice(0, 60))) return json({ error: 'יותר מדי חיפושים, נסו שוב בעוד דקה' }, 429, h);
        try {
          const M = await loadMilon(ctx);
          if (P.has('t')) return json(milTrivia(M), 200, jh);
          if (P.has('d')) return json(devSearch(M, P.get('d').slice(0, 60)), 200, jh);
          const q = P.get('w').slice(0, 60);
          return json(q ? milSearch(M, q) : { n: 0, r: [] }, 200, jh);   // בלי מילה: רק הכנה של המילון בזיכרון
        } catch (e) { return json({ error: 'המילון אינו זמין כרגע' }, 503, h); }
      }
      if (!M_OPEN) return json({ error: 'gone' }, 410, h);          // קובץ המילון מ-R2 — הדפדפן בודק עדכון בכל טעינה (ETag)
      const key = 'dictionary/milon_en.txt', m = env.DATA && await env.DATA.head(key);
      if (!m) return json({ error: 'not found' }, 404, h);
      const hd = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache', 'ETag': m.httpEtag, ...h };
      if (req.headers.get('If-None-Match') === m.httpEtag) return new Response(null, { status: 304, headers: hd });
      const o = await env.DATA.get(key);
      return new Response(o.body, { headers: hd });
    }
    if (url.searchParams.has('tr')) {                       // תרגום קטע ביידיש — רק לפי בקשה
      const p = parseInt(url.searchParams.get('tr'), 10);
      const tkey = new Request('https://cache.sichos/tr2?p=' + p + '&v=' + (url.searchParams.get('v') || ''));
      const hit = await caches.default.match(tkey);
      if (hit) { const r = new Response(hit.body, hit); Object.entries(h).forEach(([k, v]) => r.headers.set(k, v)); return r; }
      const ip = (req.headers.get('CF-Connecting-IP') || 'x') + '#t', now = Date.now();
      const arr = (hits.get(ip) || []).filter(t => now - t < 60000);
      if (arr.length >= A_PER_MIN) return json({ error: 'יותר מדי בקשות, נסו שוב בעוד דקה' }, 429, h);
      arr.push(now); hits.set(ip, arr);
      try {
        const { N, np } = await loadIdx(), ns = N - np, txt = await loadTxt(), grp = await loadGrp();
        if (!Number.isInteger(p) || p < 0 || p >= np || !isYi(grp, p)) return json({ error: 'קטע לא מתאים לתרגום' }, 400, h);
        if (!env.ANTHROPIC_API_KEY) return json({ error: 'השירות אינו זמין כרגע' }, 503, h);
        await txt.pre([p]); const tr = await translate(env, txt(np + ns + p));
        const resp = json({ tr }, 200, { ...h, 'Cache-Control': 'public, max-age=2592000' });
        ctx.waitUntil(caches.default.put(tkey, resp.clone()));
        return resp;
      } catch (e) { return json({ error: 'התרגום נכשל, נסו שוב בעוד רגע' }, 502, h); }
    }

    if (req.method === 'POST' && url.searchParams.get('mode') === 'gadmin') {
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad request' }, 400, h); }
      const em = await gEmail(b.cred);
      if (!em || !ADMINS.includes(em)) return json({ error: 'אין הרשאה' }, 403, h);
      const stub = env.USERS.get(env.USERS.idFromName('main'));
      const r = await stub.fetch('https://do/admin?act=' + (['set', 'log', 'emails'].includes(b.act) ? b.act : 'stats'), { method: 'POST', body: JSON.stringify(b.cfg || {}) });
      return json(await r.json(), 200, h);
    }
    let chat = null, left = null, gem = null;
    const cm = url.searchParams.get('mode');
    if (req.method === 'POST' && (cm === 'chat' || cm === 'gchat')) {
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad request' }, 400, h); }
      if (cm === 'chat') {
        if (!env.CHAT_KEY || b.key !== env.CHAT_KEY) return json({ error: 'אין הרשאה' }, 403, h);
      } else {
        const em = await gEmail(b.cred);
        if (!em) return json({ error: 'ההתחברות פגה, התחברו מחדש' }, 401, h);
        if (b.q === '__quota__') return json({ email: em }, 200, h);
        const u = await env.USERS.get(env.USERS.idFromName('main')).fetch('https://do/use?e=' + encodeURIComponent(em) + '&a=' + (ADMINS.includes(em) ? 1 : 0));
        const ur = await u.json();
        if (!ur.ok) return json({ error: ur.why === 'user' ? 'הגעתם למכסה היומית (' + ur.lim + ' שאלות). חזרו מחר 🙂' : ur.why === 'blocked' ? 'הגישה שלכם לשירות הוגבלה' : 'השירות הגיע למכסה היומית הכללית, נסו שוב מחר', left: 0 }, 429, h);
        left = ur.left; gem = em;
      }
      if (!env.ANTHROPIC_API_KEY) return json({ error: 'השירות אינו זמין כרגע' }, 503, h);
      const hist = (Array.isArray(b.h) ? b.h : []).slice(-6).map(t => ({ q: String(t.q || '').slice(0, 300), a: String(t.a || '').replace(/\[\d+\]/g, '').slice(0, 1500) }));
      const cq = String(b.q || '').trim().slice(0, 300);
      if (cq.length < 2) return json({ error: 'שאלה קצרה מדי' }, 400, h);
      let sq = cq;
      if (hist.length) { try { sq = (await rewriteQ(env, hist, cq)).slice(0, MAX_Q) || cq; } catch (e) { sq = cq; } }
      chat = { hist, q: cq, sq };
    }
    const q = chat ? chat.sq : (url.searchParams.get('q') || '').trim().slice(0, MAX_Q);
    if (q.length < 2) return json({ error: 'שאלה קצרה מדי' }, 400, h);

    const mode = (chat || cm === 'answer') ? 'answer' : 'quotes';
    const src = ['s', 'l', 'r', 'z'].includes(url.searchParams.get('src')) ? url.searchParams.get('src') : '';
    const cache = caches.default, ckey = new Request('https://cache.sichos/v59?m=' + mode + '&src=' + src + '&q=' + encodeURIComponent(q) + '&x=' + (url.searchParams.get('x') || '') + (url.searchParams.get('e') ? '&e=' + url.searchParams.get('e') : ''));
    const debug = url.searchParams.has('debug');
    const cached = (debug || chat) ? null : await cache.match(ckey);
    if (cached) { const r = new Response(cached.body, cached); Object.entries(h).forEach(([k, v]) => r.headers.set(k, v)); return r; }

    const ip = (req.headers.get('CF-Connecting-IP') || 'x') + (mode === 'answer' ? '#a' : ''), now = Date.now();
    const arr = (hits.get(ip) || []).filter(t => now - t < 60000);
    if (!chat && arr.length >= (mode === 'answer' ? A_PER_MIN : PER_MIN)) return json({ error: 'יותר מדי חיפושים, נסו שוב בעוד דקה' }, 429, h);
    arr.push(now); hits.set(ip, arr);
    if (hits.size > 5000) hits.clear();

    try {
      const idx = await loadIdx();
      const r = await env.AI.run('@cf/baai/bge-m3', { text: [q] });
      const qv = (r.data || (r.result && r.result.data))[0];
      let n = 0; for (let i = 0; i < qv.length; i++) n += qv[i] * qv[i];
      n = (Math.sqrt(n) || 1) * SCALE;
      const { N, dim, np, delta, parent, vec } = idx;
      const qf = new Float32Array(dim); for (let k = 0; k < dim; k++) qf[k] = qv[k] / n;   // מהיר יותר (מערך מספרים + פריסת לולאה)
      // חיפוש דו־שלבי: (1) השוואת ביטים מהירה לכל הקטעים והחתיכות → 300 קטעים מובילים; (2) חישוב מדויק רק להם ולחתיכות שלהם
      const dot = (i) => { let s0 = 0, s1 = 0, s2 = 0, s3 = 0, o = i * dim;
        for (let k = 0; k < dim; k += 4, o += 4) { s0 += vec[o] * qf[k]; s1 += vec[o + 1] * qf[k + 1]; s2 += vec[o + 2] * qf[k + 2]; s3 += vec[o + 3] * qf[k + 3]; }
        return s0 + s1 + s2 + s3; };
      const ns = N - np, { kids } = idx, bits = await loadBits();
      const grp = src ? (await loadGrp()).g : null, want = src ? src.charCodeAt(0) : 0;
      const W4 = dim / 32, qb = new Uint8Array(dim / 8); for (let k = 0; k < dim; k++) if (qv[k] > 0) qb[k >> 3] |= 128 >> (k & 7);
      const q32 = new Uint32Array(qb.buffer), ap = new Int32Array(np).fill(-dim - 1);
      for (let i = 0; i < N; i++) {
        const p = i < np ? i : parent[i]; if (grp && grp[p] !== want) continue;
        let ham = 0; const o = i * W4; for (let j = 0; j < W4; j++) ham += pop(bits[o + j] ^ q32[j]);
        const sb = dim - 2 * ham; if (sb > ap[p]) ap[p] = sb;
      }
      const hist = new Int32Array(2 * dim + 2); for (let p = 0; p < np; p++) hist[ap[p] + dim + 1]++;
      let cnt = 0, t = 2 * dim + 1; for (; t > 1; t--) { cnt += hist[t]; if (cnt >= K1) break; }
      const bs = new Float32Array(np).fill(-1e9), bm = new Int32Array(np).fill(-1), sel = [];
      for (let p = 0; p < np; p++) if (ap[p] + dim + 1 >= t && ap[p] > -dim - 1) sel.push(p);
      for (const p of sel) { bs[p] = dot(p); for (const i of kids[p]) { const s = dot(i) - delta; if (s > bs[p]) { bs[p] = s; bm[p] = i - np; } } }
      const best = new Map(); for (const p of sel) best.set(p, [bs[p], bm[p]]);
      let cands = [...best.entries()].sort((a, b) => b[1][0] - a[1][0]).slice(0, mode === 'answer' ? A_CAND : CAND)
                    .map(([p, [s, m]]) => ({ p, m, s: +s.toFixed(3) }));
      const xs = (url.searchParams.get('x') || '').split(',').filter(Boolean).map(v => v.split(':').map(Number))   // מועמדים נוספים מהדפדפן: "קטע" או "קטע:חתיכה"
                   .filter(([p]) => Number.isInteger(p) && p >= 0 && p < np && (!grp || grp[p] === want)).slice(0, mode === 'answer' ? A_X : 10);
      for (const [p, xm] of xs) {
        const okm = Number.isInteger(xm) && xm >= 0 && xm < ns && parent[np + xm] === p ? xm : null;
        const c = cands.find(c => c.p === p);
        if (c) { if (okm !== null) c.m = okm; continue; }
        const b = best.get(p); cands.push({ p, m: okm !== null ? okm : (b ? b[1] : -1), s: b ? +b[0].toFixed(3) : +dot(p).toFixed(3) });
      }
      // הטקסט לתצוגה נשלח מהשרת — הדפדפן לא צריך להוריד את כל הטקסטים
      const full = (txt, r) => { const [f, u, t] = txt(2 * np + ns + r.p).split('\t'); const x = txt(np + ns + r.p);
        return { p: r.p, m: r.m, t, f, u, x, s: r.ph || (r.m >= 0 ? txt(np + r.m) : x), ...(r.ph ? { e: 1 } : {}) }; };
      if (mode === 'answer') {
        if (!env.ANTHROPIC_API_KEY) return json({ error: 'השירות אינו זמין כרגע' }, 503, h);
        const txt = await loadTxt();
        let a;
        try { a = await answer(env, q, cands, txt, np, N - np, chat); }
        catch (e) { return json({ error: 'לא הצלחתי לנסח תשובה, נסו שוב בעוד רגע' }, 502, h); }
        await txt.pre(a.used.map(r => r.p));
        if (debug) return json({ q, raw: answer.last, answer: a.text, results: a.used.map(r => full(txt, r)),
          cands: cands.map((c, k) => (k + 1) + '. ' + txt(c.p).slice(0, 70)) }, 200, h);
        if (chat && gem) ctx.waitUntil(env.USERS.get(env.USERS.idFromName('main')).fetch('https://do/log', { method: 'POST', body: JSON.stringify({ e: gem, q: chat.q, a: a.text }) }));
        if (chat) return json({ answer: a.text, results: a.used.map(r => full(txt, r)), follow: a.follow, sq: q, left }, 200, h);
        const rs = a.used.map(r => full(txt, r)), whole = rs.every(r => r.x);
        const resp = json({ answer: a.text, results: rs, ranked: true }, 200, { ...h, 'Cache-Control': whole ? 'public, max-age=86400' : 'no-store' });
        if (whole) ctx.waitUntil(cache.put(ckey, resp.clone()));
        return resp;
      }
      // בלי Claude: קודם עד 4 מועמדים מהדפדפן (מפתח/מילים נדירות), ואחריהם הקרובים ביותר לפי משמעות
      const xset = new Set(xs.map(([p]) => p));
      let results = [...cands.filter(c => xset.has(c.p)).slice(0, 4), ...cands.slice(0, TOP)]
                      .filter((c, i, a) => a.findIndex(d => d.p === c.p) === i).slice(0, 8), ranked = false;
      rerank.last = rerank.err = null;
      if (env.ANTHROPIC_API_KEY) {
        try {
          const txt = await loadTxt();
          const picked = await rerank(env, q, cands, txt, np, N - np);
          ranked = true;
          results = picked.length ? picked : [];
        } catch (e) { rerank.err = String(e.message || e); }
      }
      // ביטוי מדויק: הדפדפן שולח ב-e את הקטעים שיש בהם כל מילות השאלה; כאן נבדק שהן כתובות ברצף, ואלה מוצגים ראשונים
      const qt = phToks(q); let exact = [];
      if (qt.length >= PH_MIN && url.searchParams.get('e')) {
        const es = [...new Set(url.searchParams.get('e').split(',').filter(Boolean).map(Number))]
                     .filter(p => Number.isInteger(p) && p >= 0 && p < np && (!grp || grp[p] === want)).slice(0, PH_MAX);
        const txt = await loadTxt(); await txt.pre(es);
        exact = es.map(p => ({ p, m: -1, s: +dot(p).toFixed(3), ph: phFind(txt(np + ns + p), qt) })).filter(c => c.ph).sort((a, b) => b.s - a.s);
        const ex = new Set(exact.map(c => c.p));
        results = [...exact.slice(0, PH_TOP), ...results.filter(c => !ex.has(c.p))];
        cands = [...exact.slice(PH_TOP), ...cands.filter(c => !ex.has(c.p))];
      }
      if (debug) {
        const txt = await loadTxt(); await txt.pre(cands.map(c => c.p));
        return json({ q, ranked, claude: rerank.last || null, err: rerank.err || null, results,
          cands: cands.map((c, k) => (k + 1) + '. ' + txt(c.p).slice(0, 70) + ' (' + c.s + ')') }, 200, h);
      }
      const txt2 = await loadTxt();
      const shown = new Set(results.map(r => r.p));
      const moreC = cands.filter(c => !shown.has(c.p)).slice(0, 10);
      await txt2.pre([...results.map(r => r.p), ...moreC.map(r => r.p)]);
      const more = moreC.map(r => full(txt2, r));   // "הצג עוד תוצאות": הקרובים הבאים לפי משמעות
      results = results.map(r => full(txt2, r));
      const resp = json({ results, ranked, more }, 200, { ...h, 'Cache-Control': 'public, max-age=86400' });
      ctx.waitUntil(cache.put(ckey, resp.clone()));
      return resp;
    } catch (e) {
      console.error('search error', e && (e.stack || e));
      return json({ error: 'שגיאת חיפוש, נסו שוב' }, 500, h);
    }
  }
};


export class Users {
  constructor(state) { this.s = state.storage; }
  async fetch(req) {
    const u = new URL(req.url), day = new Date().toISOString().slice(0, 10);
    const r = (o) => new Response(JSON.stringify(o));
    const cfg = Object.assign({ user: USER_DAILY, global: GLOBAL_DAILY, vip: [], blocked: [] }, (await this.s.get('cfg')) || {});
    if (u.pathname === '/log') {
      const b = await req.json(), t = Date.now();
      await this.s.put('q:' + String(t).padStart(14, '0') + ':' + Math.random().toString(36).slice(2, 6), { t, e: b.e, q: String(b.q).slice(0, 300), a: String(b.a).slice(0, 3000) });
      if (Math.random() < 0.05) {   // ניקוי רשומות ותיקות מ-60 יום
        const old = await this.s.list({ prefix: 'q:', end: 'q:' + String(t - 60 * 864e5).padStart(14, '0'), limit: 200 });
        if (old.size) await this.s.delete([...old.keys()]);
      }
      return r({ ok: true });
    }
    if (u.pathname === '/admin' && u.searchParams.get('act') === 'log') {
      const m = await this.s.list({ prefix: 'q:', reverse: true, limit: 100 });
      return r({ log: [...m.values()] });
    }
    if (u.pathname === '/admin' && u.searchParams.get('act') === 'emails') {
      const m = await this.s.list({ prefix: 'm:' });
      const out = []; m.forEach((v, k) => out.push([k.slice(2), v.n, v.first, v.last]));
      out.sort((a, b) => b[3] - a[3]);
      return r({ emails: out });
    }
    if (u.pathname === '/admin') {
      if (u.searchParams.get('act') === 'set') {
        const n = await req.json();
        const c = { user: Math.max(0, Math.min(1000, +n.user || 0)), global: Math.max(0, Math.min(100000, +n.global || 0)),
          vip: (n.vip || []).map(x => String(x).trim().toLowerCase()).filter(Boolean), blocked: (n.blocked || []).map(x => String(x).trim().toLowerCase()).filter(Boolean) };
        await this.s.put('cfg', c); return r({ cfg: c });
      }
      const m = await this.s.list({ prefix: 'u:' + day + ':' }), users = [];
      m.forEach((v, k) => users.push([k.slice(('u:' + day + ':').length), v]));
      users.sort((a, b) => b[1] - a[1]);
      return r({ cfg, today: (await this.s.get('g:' + day)) || 0, users: users.slice(0, 50) });
    }
    const e = u.searchParams.get('e'), adm = u.searchParams.get('a') === '1';
    if (!adm && cfg.blocked.includes(e)) return r({ ok: false, why: 'blocked' });
    const ku = 'u:' + day + ':' + e, kg = 'g:' + day;
    const cu = (await this.s.get(ku)) || 0, cg = (await this.s.get(kg)) || 0;
    const vip = adm || cfg.vip.includes(e);
    if (!vip && cg >= cfg.global) return r({ ok: false, why: 'global' });
    if (!vip && cu >= cfg.user) return r({ ok: false, why: 'user', lim: cfg.user });
    await this.s.put(ku, cu + 1); await this.s.put(kg, cg + 1);
    const mk = 'm:' + e, mm = (await this.s.get(mk)) || { first: Date.now(), n: 0 };
    mm.last = Date.now(); mm.n++; await this.s.put(mk, mm);
    return r({ ok: true, left: vip ? null : cfg.user - cu - 1 });
  }
}