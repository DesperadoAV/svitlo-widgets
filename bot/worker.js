// =============================================================================
// 💡 Світло В Славутичі — бот для мешканців і дані для застосунку на телефоні.
//
//  • Telegram: усе на кнопках. Спершу людина обирає свої черги (одну чи кілька), далі — кнопки внизу екрана:
//      💡 Світло     — стан і графік своїх черг разом; під ним — «Інші черги» й «⭐ Мої черги»;
//      🗓 Перетини   — коли світло є в усіх вибраних чергах; докладно — де є, а де немає;
//      🗺 Мапа       — мапа міста й сайт;
//      🔔 Сповіщення — світло зникло / з'явилось, ⏰ за 10 хв до відключення, 📅 з'явився чи змінився графік.
//    «Мої черги» обирають один раз: діють у «Світло», «Перетини» й «Сповіщення» (для двох останніх можна обрати й інші).
//    Нічого не закріплює.
//  • /status.json — дані для застосунку «Світло В Славутичі» (віджет на робочий стіл Android).
//  • Firebase — ті самі сповіщення в застосунок: теми q_<черга> (зникло/з'явилось), w_<черга> (за 10 хв), s_<черга> (графік).
//  • Web Push — ті самі сповіщення в браузер (сайт «Світло В Славутичі»): /wp/key, /wp/sub, /wp/unsub, /wp/get, /wp/test.
//
// Дані бере в основного бота (svitlo51, /api/status — з версії 4.0.5) раз на хвилину, а не на кожен запит.
// Своя база D1 (svitlo-public); до бази основного бота доступу не має.
// Секрети в Cloudflare: BOT_TOKEN (токен бота від @BotFather), FCM_SA (ключ Firebase). Необов'язково: MAIN_URL, SITE_URL.
// =============================================================================

import { genVapid, validSub, webPush } from "./webpush.js";

const MAIN = env => String(env.MAIN_URL || "https://svitlo51.a-m-vasylets.workers.dev").replace(/\/+$/, "");
const MAP_DEFAULT = "https://desperadoav.github.io/Svitlo_in_Slavutych/";

// ------------------------- час (Київ) -------------------------
const FMT = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Kyiv", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
function kp(ms) { const o = {}; for (const p of FMT.formatToParts(new Date(ms))) o[p.type] = p.value; return o; }
function kyivOffMin(ms) { const p = kp(ms); return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000) / 60000); }
const fmtDate = ms => { const p = kp(ms); return `${p.day}.${p.month}.${p.year}`; };
const fmtTime = ms => { const p = kp(ms); return `${p.hour}:${p.minute}`; };
const nextDayOf = ms => { const p = kp(ms); return fmtDate(Date.UTC(+p.year, +p.month - 1, +p.day + 1, 12)); };   // завтра за Києвом (без помилок на переході часу)
function merge(rows) {                                  // [["08:00","12:00"],…] → [[480,720],…] (злиті, відсортовані)
  const m = rows.map(([a, b]) => [toMin(a), b === "23:59" || b === "24:00" ? 1440 : toMin(b)]).filter(x => x[1] > x[0]).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const x of m) { const l = out[out.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else out.push([...x]); }
  return out;
}
const toMin = s => { const [h, m] = String(s).split(":").map(Number); return h * 60 + m; };
const ivStr = l => l.map(x => x[0] + "-" + x[1]).join(",");
const hm = m => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
// що змінилось у графіку (хвилини): add — додали відключення, rem — скасували
function ivDiff(o, n) {
  const A = new Uint8Array(1440), B = new Uint8Array(1440), out = { add: [], rem: [] };
  for (const [a, b] of o || []) A.fill(1, a, Math.min(b, 1440));
  for (const [a, b] of n || []) B.fill(1, a, Math.min(b, 1440));
  for (const [k, f] of [["add", m => B[m] && !A[m]], ["rem", m => A[m] && !B[m]]]) {
    let st = -1;
    for (let m = 0; m <= 1440; m++) { const y = m < 1440 && f(m); if (y && st < 0) st = m; if (!y && st >= 0) { out[k].push([st, m]); st = -1; } }
  }
  return out;
}
const spans = l => l.map(x => hm(x[0]) + "–" + hm(x[1])).join(", ");

// ------------------------- база -------------------------
let INIT = false;
async function init(env) {
  if (INIT) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pub_users (chat_id INTEGER PRIMARY KEY, first_ts INTEGER, last_ts INTEGER, n INTEGER DEFAULT 0)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS myq (chat_id INTEGER, queue TEXT, PRIMARY KEY (chat_id, queue))"),           // які черги показувати
    env.DB.prepare("CREATE TABLE IF NOT EXISTS subs (chat_id INTEGER, queue TEXT, PRIMARY KEY (chat_id, queue))"),          // сповіщення: на які черги
    env.DB.prepare("CREATE TABLE IF NOT EXISTS notif (chat_id INTEGER PRIMARY KEY, warn INTEGER DEFAULT 1)"),               // попередження за 10 хв: 1 так, 0 ні
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pref (chat_id INTEGER, k TEXT, v TEXT, PRIMARY KEY (chat_id, k))"),          // e — зникло/з'явилось і s — про графік (0 — ні), n — черги для сповіщень (m — мої, o — окремі), x — черги для перетинів, ui — версія меню
    env.DB.prepare("CREATE TABLE IF NOT EXISTS outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER, text TEXT, at INTEGER, claim INTEGER DEFAULT 0, tries INTEGER DEFAULT 0, mid INTEGER DEFAULT 0, photo TEXT)"),   // черга сповіщень; mid: -1 — запам'ятати номер надісланого (voltmsg), менше −1 — теж, для оголошення з номером −mid (nmsg), більше 0 — видалити це повідомлення
    env.DB.prepare("CREATE TABLE IF NOT EXISTS voltmsg (chat_id INTEGER, mid INTEGER)"),   // надіслані попередження про напругу — щоб потім видалити
    env.DB.prepare("CREATE TABLE IF NOT EXISTS nmsg (chat_id INTEGER, mid INTEGER, nid INTEGER)"),   // надіслані оголошення на час (nid — номер оголошення) — щоб видалити, коли строк мине
    env.DB.prepare("CREATE TABLE IF NOT EXISTS wpush (id INTEGER PRIMARY KEY AUTOINCREMENT, ep TEXT UNIQUE, p256dh TEXT, auth TEXT, queues TEXT, warn INTEGER DEFAULT 1, sched INTEGER DEFAULT 1, at INTEGER, ev INTEGER DEFAULT 1)"),   // браузери: черги «,3.2,6.1,»; ev — зникло/з'явилось
    env.DB.prepare("CREATE TABLE IF NOT EXISTS wpout (id INTEGER PRIMARY KEY AUTOINCREMENT, sid INTEGER, payload TEXT, at INTEGER, claim INTEGER DEFAULT 0, tries INTEGER DEFAULT 0)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS dau (day TEXT, chat_id INTEGER, PRIMARY KEY (day, chat_id))"),          // хто був активний за день (для статистики адмінів)
    env.DB.prepare("CREATE TABLE IF NOT EXISTS daily (day TEXT, k TEXT, n INTEGER DEFAULT 0, PRIMARY KEY (day, k))"),  // скільки за день: act — дій у боті, tg/web/app — надісланих сповіщень
    env.DB.prepare("CREATE TABLE IF NOT EXISTS appdev (day TEXT, k TEXT, ver TEXT, w INTEGER DEFAULT -1, PRIMARY KEY (day, k))"),   // телефони із застосунком: версія, віджетів на екрані (-1 — невідомо)
  ]);
  try { await env.DB.prepare("ALTER TABLE appdev ADD COLUMN w INTEGER DEFAULT -1").run(); } catch (e) {}      // таблиця з першої версії обліку (без колонки)
  try { await env.DB.prepare("ALTER TABLE wpush ADD COLUMN ev INTEGER DEFAULT 1").run(); } catch (e) {}      // таблиця до 29.12.2026 (без колонки)
  for (const c of ["mid INTEGER DEFAULT 0", "photo TEXT"]) try { await env.DB.prepare("ALTER TABLE outbox ADD COLUMN " + c).run(); } catch (e) {}      // таблиця до 30.12.2026 (без колонок)
  INIT = true;
}
// ---------- статистика для адмінів основного бота (лише кількості, без жодних ідентифікаторів) ----------
const kday = ms => { const p = kp(ms); return `${p.year}-${p.month}-${p.day}`; };
async function statAct(env, chat) {
  const d = kday(Date.now());
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO dau(day,chat_id) VALUES(?,?)").bind(d, chat),
    env.DB.prepare("INSERT INTO daily(day,k,n) VALUES(?,'act',1) ON CONFLICT(day,k) DO UPDATE SET n=n+1").bind(d),
  ]);
}
async function statAdd(env, k, n) { if (n > 0) await env.DB.prepare("INSERT INTO daily(day,k,n) VALUES(?,?,?) ON CONFLICT(day,k) DO UPDATE SET n=n+excluded.n").bind(kday(Date.now()), k, n).run().catch(() => {}); }
// Телефони із застосунком: застосунок і віджет самі по черзі беруть дані з /status.json (User-Agent «SvitloWidget/версія (Android N)»).
// Нові версії надсилають анонімний номер телефона (X-Svitlo-Device) і скільки віджетів на екрані (X-Svitlo-Widgets) — тоді рахуємо точно;
// старі — за версією застосунку й Android (два телефони з однаковими версіями зливаються в один, тому «щонайменше»).
const APPSEEN = new Map();
async function appSeen(env, req) {
  const ua = req.headers.get("user-agent") || "", m = ua.match(/^SvitloWidget\/([\d.]+)/);
  if (!m) return;
  await init(env);
  await statAdd(env, "wreq", 1);                         // скільки разів застосунки й віджети оновили дані
  const id = String(req.headers.get("x-svitlo-device") || ""), wh = String(req.headers.get("x-svitlo-widgets") || "");
  const w = /^\d{1,2}$/.test(wh) ? +wh : -1;
  const k = /^[a-z0-9]{12,32}$/.test(id) ? "id:" + id : "ua:" + ua.slice(0, 80), d = kday(Date.now()), sig = `${d}|${m[1]}|${w}`;
  if (APPSEEN.get(k) === sig) return;                    // цей телефон сьогодні вже записано, нічого не змінилось
  if (APPSEEN.size > 5000) APPSEEN.clear();
  APPSEEN.set(k, sig);
  await env.DB.prepare("INSERT INTO appdev(day,k,ver,w) VALUES(?,?,?,?) ON CONFLICT(day,k) DO UPDATE SET ver=excluded.ver, w=excluded.w WHERE ver<>excluded.ver OR w<>excluded.w").bind(d, k, m[1], w).run();
}
async function appStats(env, now) {
  const D = 86400000, d0 = kday(now), d1 = kday(now - D);
  const [ap, dl] = await env.DB.batch([env.DB.prepare("SELECT day, k, ver, w FROM appdev WHERE day>=?").bind(d1), env.DB.prepare("SELECT day, k, n FROM daily WHERE day>=? AND k IN ('wreq','app')").bind(d1)]);
  const rows = ap.results || [], dd = dl.results || [], cnt = (d, k) => +((dd.find(r => r.day === d && r.k === k) || {}).n || 0);
  const one = d => {
    const l = rows.filter(r => r.day === d), byVer = {};
    for (const r of l) byVer[r.ver] = (byVer[r.ver] || 0) + 1;
    const known = l.filter(r => r.w >= 0);
    return { n: l.length, exact: l.every(r => r.k.startsWith("id:")), byVer, wKnown: known.length, withWidget: known.filter(r => r.w > 0).length, req: cnt(d, "wreq"), push: cnt(d, "app") };
  };
  return { d0: one(d0), d1: one(d1) };
}
async function statsJson(env) {
  const now = Date.now(), D = 86400000, d0 = kday(now), d1 = kday(now - D), from = kday(now - 13 * D), q = s => env.DB.prepare(s);
  const [us, fr, da, a7, a30, dl, mq, sb, bq, wp, sn] = await env.DB.batch([
    q("SELECT COUNT(*) c FROM pub_users"),
    q("SELECT first_ts t FROM pub_users WHERE first_ts>=?").bind(now - 31 * D),
    q("SELECT day, COUNT(*) c FROM dau WHERE day>=? GROUP BY day").bind(from),
    q("SELECT COUNT(DISTINCT chat_id) c FROM dau WHERE day>=?").bind(kday(now - 6 * D)),
    q("SELECT COUNT(DISTINCT chat_id) c FROM dau WHERE day>=?").bind(kday(now - 29 * D)),
    q("SELECT day, k, n FROM daily WHERE day>=?").bind(from),
    q("SELECT COUNT(DISTINCT chat_id) c FROM myq"),
    q("SELECT COUNT(DISTINCT chat_id) c FROM subs"),
    q("SELECT queue, COUNT(*) c FROM subs GROUP BY queue"),
    q("SELECT COUNT(*) c FROM wpush"),
    q("SELECT MIN(day) d FROM daily"),
  ]);
  const one = r => +((r.results || [])[0] || {}).c || 0, act = Object.fromEntries((da.results || []).map(r => [r.day, r.c]));
  const nd = (fr.results || []).map(r => kday(r.t)), cnt = k => nd.filter(x => x >= k).length, byd = {};
  for (const r of dl.results || []) (byd[r.day] ||= {})[r.k] = r.n;
  const days = [];
  for (let i = 13; i >= 0; i--) { const k = kday(now - i * D), x = byd[k] || {}; days.push({ day: k, active: act[k] || 0, new: nd.filter(y => y === k).length, act: x.act || 0, tg: x.tg || 0, web: x.web || 0, app: x.app || 0 }); }
  return { v: 1, now, users: one(us), new: { d0: cnt(d0), d7: cnt(kday(now - 6 * D)), d30: cnt(kday(now - 29 * D)) },
    active: { d0: act[d0] || 0, d1: act[d1] || 0, d7: one(a7), d30: one(a30) }, days, myq: one(mq), subs: one(sb),
    byQueue: Object.fromEntries((bq.results || []).map(r => [r.queue, r.c])), wpush: one(wp), since: ((sn.results || [])[0] || {}).d || "", app: await appStats(env, now) };
}
async function kvGet(env, k) { const r = await env.DB.prepare("SELECT v FROM kv WHERE k=?").bind(k).first(); return r ? r.v : null; }
async function kvSet(env, k, v) { await env.DB.prepare("INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(k, String(v)).run(); }

// Знімок стану всіх черг — те саме, що показує сайт. Береться в основного бота й зберігається у своїй базі:
// свіжий (до 90 с) — з бази; старіший — новий запит до основного бота; той недоступний — останній збережений.
let SNAP = null, SNAP_TS = 0;
function fromMain(env, j) {
  if (!j || j.v !== 1 || !Array.isArray(j.queues) || !j.now) throw new Error("основний бот надіслав незрозумілі дані");
  const st = x => x === "on" ? 1 : x === "off" ? 0 : -1, ok = l => Array.isArray(l) ? merge(l.filter(x => Array.isArray(x) && x.length === 2)) : null;
  return {
    now: +j.now, d0: String(j.today || fmtDate(j.now)), d1: String(j.tomorrow || nextDayOf(j.now)), off: Number.isFinite(+j.kyiv_offset_min) ? +j.kyiv_offset_min : kyivOffMin(j.now),
    map: j.map || MAP_DEFAULT, site: String(env.SITE_URL || j.site || MAIN(env) + "/"),
    queues: j.queues.filter(q => q && q.name).map(q => ({ name: String(q.name), state: st(q.state), since: +q.since || 0, today: ok(q.today), tomorrow: ok(q.tomorrow), chg: chgOf(q.chg), ops: opsOf(q.ops) })),
    notice: noticeOf(j.notice), volt: voltOf(j.volt),
    live: Array.isArray(j.live) ? j.live.filter(x => x && +x.id && +x.until).map(x => ({ id: +x.id, until: +x.until })) : null,   // оголошення на час, які ще чинні (основний бот 4.18.0+); null — старіший бот
  };
}
// ✏️ що змінилось в останньому оновленні графіка (основний бот 4.7.7+): [сьогодні, завтра], кожне — { add, rem, at } або null
function chgOf(c) {
  if (!c || typeof c !== "object") return null;
  const ok = l => Array.isArray(l) ? merge(l.filter(x => Array.isArray(x) && x.length === 2)) : [];
  const one = x => x && typeof x === "object" && (Array.isArray(x.add) || Array.isArray(x.rem)) ? { add: ok(x.add), rem: ok(x.rem), at: +x.at || 0 } : null;
  const r = [one(c.today), one(c.tomorrow)].map(x => x && (x.add.length || x.rem.length) ? x : null);
  return r[0] || r[1] ? r : null;
}
// 🔴 роботи поза графіком (основний бот 4.10.5+): перемикання, аварійні, ремонтні — [сьогодні, завтра], кожна — [початок, кінець, назва]; немає — null
function opsOf(o) {
  if (!o || typeof o !== "object") return null;
  const one = l => (Array.isArray(l) ? l : []).filter(x => Array.isArray(x) && /^\d\d:\d\d$/.test(x[0]) && /^\d\d:\d\d$/.test(x[1])).map(x => [...(merge([[x[0], x[1]]])[0] || [0, 0]), String(x[2] || "оперативні перемикання").slice(0, 60)]).filter(x => x[0] < x[1]).slice(0, 12);
  const r = [one(o.today), one(o.tomorrow)];
  return r[0].length || r[1].length ? r : null;
}
// 📢 оголошення з адмін-бота (основний бот 4.1.0+): лише коли все на місці
const noticeOf = n => n && +n.id && typeof n.text === "string" && n.text.trim() && Array.isArray(n.to) && +n.until > 0
  ? { id: +n.id, text: n.text.slice(0, 1500), at: +n.at || +n.id, until: +n.until, to: n.to.filter(x => x === "bot" || x === "site" || x === "app"), photo: /^https:\/\/raw\.githubusercontent\.com\//.test(n.photo) ? n.photo : undefined, ...(n.del ? { del: 1 } : {}), ...(n.bare ? { bare: 1 } : {}) } : null;   // del — видалити, коли строк мине; bare — без заголовка «Оголошення»
// ⚠️ підвищена напруга (основний бот 4.16.0+): { id — коли почалась, title, body } або null
const voltOf = v => v && +v.id && typeof v.title === "string" && typeof v.body === "string" ? { id: +v.id, title: v.title.slice(0, 100), body: v.body.slice(0, 900) } : null;
async function pull(env) {                              // запит до основного бота (≤ 10 с)
  const r = await fetch(MAIN(env) + "/api/status", { headers: { "user-agent": "svitlo-public" }, signal: AbortSignal.timeout(10000) });
  if (r.status === 404) throw new Error("на основному боті вимкнена публічна сторінка або версія старіша за 4.0.5");
  if (!r.ok) throw new Error("основний бот відповів " + r.status);
  return fromMain(env, await r.json());
}
async function snapshot(env, fresh) {
  const t = Date.now();
  if (!fresh && SNAP && t - SNAP_TS < 30000) return SNAP;
  await init(env);
  let saved = null;
  try { saved = JSON.parse(await kvGet(env, "pub:snap") || "null"); } catch (e) {}
  if (!fresh && saved && saved.S && t - saved.at < 90000) { SNAP = saved.S; SNAP_TS = t; return SNAP; }
  try {
    SNAP = await pull(env); SNAP_TS = t;
    await kvSet(env, "pub:snap", JSON.stringify({ at: t, S: SNAP }));
    return SNAP;
  } catch (e) {
    const msg = String(e && e.message || e);
    if (saved && saved.S) {                             // показуємо останнє, що знаємо (у картці видно, о котрій оновлено)
      await kvSet(env, "pub:snap", JSON.stringify({ ...saved, err: { at: t, msg } })).catch(() => {});
      SNAP = saved.S; SNAP_TS = t; return SNAP;
    }
    await kvSet(env, "pub:snap", JSON.stringify({ at: 0, S: null, err: { at: t, msg } })).catch(() => {});
    throw new Error("немає даних від основного бота: " + msg);
  }
}
// Дані для застосунку на телефоні (читабельний JSON)
const tj = ([a, b]) => [hm(a), b >= 1440 ? "24:00" : hm(b)];
function statusJson(S) {
  return {
    v: 1, now: S.now, today: S.d0, tomorrow: S.d1, kyiv_offset_min: S.off, map: S.map, site: S.site,
    queues: S.queues.map(x => ({ name: x.name, state: x.state === 1 ? "on" : x.state === 0 ? "off" : "unknown", since: x.since || null,
      today: x.today && x.today.map(([a, b]) => [hm(a), b >= 1440 ? "24:00" : hm(b)]), tomorrow: x.tomorrow && x.tomorrow.map(([a, b]) => [hm(a), b >= 1440 ? "24:00" : hm(b)]),
      ...(x.chg ? { chg: Object.fromEntries(["today", "tomorrow"].map((k, i) => [k, x.chg[i] ? { add: x.chg[i].add.map(tj), rem: x.chg[i].rem.map(tj), at: x.chg[i].at || null } : null])) } : {}),
      ...(x.ops ? { ops: { today: x.ops[0].map(y => [...tj(y), y[2]]), tomorrow: x.ops[1].map(y => [...tj(y), y[2]]) } } : {}) })),
    notice: S.notice && S.notice.until > S.now ? S.notice : null,
  };
}

// ------------------------- Telegram -------------------------
async function tg(env, method, body, quiet) {
  let j;
  try {
    const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    j = await r.json();
  } catch (e) { j = { ok: false, timeout: !!e && e.name === "TimeoutError", description: String(e && e.message || e) }; }
  if (!j.ok && !quiet && !/not modified/i.test(String(j.description || ""))) await logErr(env, method, j).catch(() => {});
  return j;
}
// Останні 10 помилок Telegram — видно на головній сторінці бота (без токенів і тексту повідомлень)
async function logErr(env, method, j) {
  let l = []; try { l = JSON.parse(await kvGet(env, "pub:tgerr") || "[]"); } catch (e) {}
  l.push({ at: Date.now(), m: method, c: j.error_code || 0, d: String(j.description || "").slice(0, 300) });
  await kvSet(env, "pub:tgerr", JSON.stringify(l.slice(-10)));
}
async function secret(env) {                            // секрет вебхука — з токена, щоб нічого окремо не налаштовувати
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("svitlo-pub:" + env.BOT_TOKEN));
  return [...new Uint8Array(h)].slice(0, 16).map(b => b.toString(16).padStart(2, "0")).join("");
}
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const send = (env, chat, v) => tg(env, "sendMessage", { chat_id: chat, parse_mode: "HTML", disable_web_page_preview: true, ...v });

// ------------------------- що й як показувати -------------------------
const dur = ms => { const m = Math.max(0, Math.floor(ms / 60000)), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60); return d ? `${d} д ${h} год` : h ? `${h} год ${m % 60} хв` : `${m % 60} хв`; };
const hours = m => { const h = Math.floor(m / 60), r = m % 60; return h && r ? `${h} год ${r} хв` : h ? `${h} год` : `${r} хв`; };
const span = ([a, b]) => hm(a) + " – " + hm(b);
const total = l => l.reduce((s, [a, b]) => s + b - a, 0);
const listUa = l => l.length > 1 ? l.slice(0, -1).join(", ") + " і " + l[l.length - 1] : l.join("");
const DAYS = ["неділя", "понеділок", "вівторок", "середа", "четвер", "пʼятниця", "субота"];
const dayName = d => { const [dd, mm, yy] = String(d).split(".").map(Number); return DAYS[new Date(Date.UTC(yy, mm - 1, dd, 12)).getUTCDay()] || ""; };
const dayTitle = (S, d) => { const x = d ? S.d1 : S.d0; return `${d ? "завтра" : "сьогодні"}, ${x.slice(0, 5)} (${dayName(x)})`; };
const names = S => S.queues.map(q => q.name);
const inOrder = (S, l) => names(S).filter(n => l.includes(n));          // лише наявні черги, у порядку основного бота
const qOf = (S, n) => S.queues.find(q => q.name === n);

// Кнопки внизу екрана (завжди під рукою, навіть коли прийшло сповіщення)
const MENU = { keyboard: [[{ text: "💡 Світло" }, { text: "🗓 Перетини" }], [{ text: "🗺 Мапа" }, { text: "🔔 Сповіщення" }]],
  resize_keyboard: true, is_persistent: true, input_field_placeholder: "Кнопки меню — нижче 👇" };
const UI = "3";                                         // версія меню: у кого старіша — один раз надсилаємо нові кнопки
const WELCOME = "💡 <b>Світло В Славутичі</b>\n\nПокажу, чи є світло у вашій черзі, графік відключень і перетини черг. 🔔 Сповіщення прийдуть, щойно світло зникне чи з'явиться, і коли з'явиться графік на завтра.\n\nМеню — кнопки внизу екрана 👇";
const NEWMENU = "🔄 <b>Меню стало простішим</b>\n\n💡 <b>Світло</b> — стан і графік разом.\n🗺 <b>Мапа</b> — тепер теж унизу екрана.\n⭐ <b>Мої черги</b> — кнопка під «Світло».\n\nВаші черги й сповіщення лишилися, як були.";
const HELP = "💡 <b>Світло В Славутичі</b>\n\nКнопки внизу екрана:\n\n" +
  "💡 <b>Світло</b> — чи є зараз світло у ваших чергах, з якого часу, коли наступне відключення і графік на сьогодні й завтра. Під ним — «Інші черги» і «⭐ Мої черги» (які показувати).\n\n" +
  "🗓 <b>Перетини</b> — порівняти кілька черг: коли світло є всюди, а докладно — де є, а де немає.\n\n" +
  "🗺 <b>Мапа</b> — де в місті є світло і яка черга у вашого будинку; там же — сайт.\n\n" +
  "🔔 <b>Сповіщення</b> — світло зникло чи з'явилось, ⏰ за 10 хв до відключення, 📅 з'явився чи змінився графік. Важливі оголошення й попередження про підвищену напругу приходять усім.\n\n" +
  "Стан визначають пристрої в будинках кожної черги — це факт, а не графік.\nКнопки зникли? Надішліть /start.\n\nТе саме з картинками — нижче 👇";

// ------------------------- підказки з малюнками -------------------------
// Картинки — bot/hints/*.png (їх робить tests/pidkazky.mjs у svitlo-worker); номери в тексті — номери на картинці. Окреме повідомлення: гортається й закривається
const HINTS = {
  menu: ["Кнопки меню", ["<b>Світло</b> — чи є світло у ваших чергах і графік.", "<b>Перетини</b> — коли світло є одразу в кількох чергах.", "<b>Мапа</b> — де в місті є світло і яка у вас черга.", "<b>Сповіщення</b> — бот сам напише, коли щось зміниться.", ], "Кнопки зникли? Надішліть /start."],
  light: ["Світло", ["🟢 світло є, 🔴 немає, ⚪️ немає даних. Це бачать плати в будинках, а не графік.", "З якого часу так і скільки це триває.", "Коли наступне відключення за графіком.", "Коли світла не буде сьогодні й завтра."], "🔴 під графіком — відключення поза графіком: аварія, ремонт, перемикання. «⭐ Мої черги» — які черги показувати."],
  over: ["Перетини", ["Години, коли світло є в усіх вибраних чергах: наприклад, вдома й на роботі.", "Увесь день по годинах: де є, а де немає.", "Які черги порівнювати."]],
  map: ["Мапа", ["Жовта лампочка — світло є.", "Темна лампочка — світла немає.", "Не знаєте своєї черги? Натисніть на свій будинок: там її номер."]],
  bell: ["Сповіщення", ["Світло зникло чи з'явилося: щойно це сталося.", "За 10 хвилин до планового відключення.", "З'явився графік на завтра або його змінили.", "Важливе для всіх: підвищена напруга чи оголошення. Приходить завжди."], "Перші три вмикаються окремо: ✅ увімкнено, ▫️ вимкнено."]
};
const hintRow = k => [{ text: "❔ Підказка", callback_data: "h:" + k }];
async function hintShow(env, chat, k, mid) {            // mid — гортаємо вже відкриту
  const ids = Object.keys(HINTS), i = ids.indexOf(k), [t, l, more] = HINTS[k], to = n => ids[(i + n + ids.length) % ids.length];
  const text = `❔ <b>${t}</b> · ${i + 1} з ${ids.length}\n\n` + l.map((x, n) => `<b>${n + 1}.</b> ${x}`).join("\n") + (more ? "\n\n" + more : "");
  const photo = `https://raw.githubusercontent.com/DesperadoAV/svitlo-widgets/main/bot/hints/${{ light: "b_light", over: "b_over" }[k] || k}.png?v=2`;
  const o = { chat_id: chat, reply_markup: { inline_keyboard: [[{ text: "◀️", callback_data: "hg:" + to(-1) }, { text: "✕ Закрити", callback_data: "hx" }, { text: "▶️", callback_data: "hg:" + to(1) }]] } };
  if (mid && (await tg(env, "editMessageMedia", { ...o, message_id: mid, media: { type: "photo", media: photo, caption: text, parse_mode: "HTML" } })).ok) return;
  if (mid) await tg(env, "deleteMessage", { chat_id: chat, message_id: mid }, true);
  if (!(await tg(env, "sendPhoto", { ...o, photo, caption: text, parse_mode: "HTML" })).ok) await send(env, chat, { ...o, text });   // картинка не дійшла — хоча б текст
}

// ------------------------- мої черги й налаштування -------------------------
const rowsQ = async (env, tbl, chat) => (await env.DB.prepare(`SELECT queue FROM ${tbl} WHERE chat_id=?`).bind(chat).all()).results.map(r => r.queue);
async function prefGet(env, chat, k) { const r = await env.DB.prepare("SELECT v FROM pref WHERE chat_id=? AND k=?").bind(chat, k).first(); return r ? r.v : null; }
const prefSet = (env, chat, k, v) => env.DB.prepare("INSERT INTO pref(chat_id,k,v) VALUES(?,?,?) ON CONFLICT(chat_id,k) DO UPDATE SET v=excluded.v").bind(chat, k, String(v)).run();
async function myQueues(env, chat, S) {                 // ще не обирав, але має сповіщення (зі старого меню) — беремо ті черги
  let l = await rowsQ(env, "myq", chat);
  if (!l.length) { l = await rowsQ(env, "subs", chat); if (l.length) await env.DB.prepare("INSERT OR IGNORE INTO myq(chat_id,queue) SELECT ?, value FROM json_each(?)").bind(chat, JSON.stringify(l)).run(); }
  return inOrder(S, l);
}
async function toggle(env, tbl, chat, q) {               // була — прибрати, не було — додати; true — додано
  const del = await env.DB.prepare(`DELETE FROM ${tbl} WHERE chat_id=? AND queue=?`).bind(chat, q).run();
  if (del.meta.changes) return false;
  await env.DB.prepare(`INSERT OR IGNORE INTO ${tbl}(chat_id,queue) VALUES(?,?)`).bind(chat, q).run();
  return true;
}
const notifOpts = async (env, chat) => {
  const w = await env.DB.prepare("SELECT warn FROM notif WHERE chat_id=?").bind(chat).first();
  return { e: (await prefGet(env, chat, "e")) !== "0", w: !w || w.warn !== 0, s: (await prefGet(env, chat, "s")) !== "0" };
};
const notifSet = async (env, chat, o) => {
  await env.DB.prepare("INSERT INTO notif(chat_id,warn) VALUES(?,?) ON CONFLICT(chat_id) DO UPDATE SET warn=excluded.warn").bind(chat, o.w ? 1 : 0).run();
  await prefSet(env, chat, "e", o.e ? 1 : 0); await prefSet(env, chat, "s", o.s ? 1 : 0);
};
const prefDel = (env, chat, k) => env.DB.prepare("DELETE FROM pref WHERE chat_id=? AND k=?").bind(chat, k).run();
const same = (a, b) => a.length === b.length && a.every(x => b.includes(x));
// сповіщення йдуть про «Мої черги» (true) чи про окремо вибрані; хто ще не міняв — видно з самих черг
async function follows(env, chat, mine, subs) { const v = await prefGet(env, chat, "n"); return v ? v === "m" : !subs.length || same(subs, mine); }
async function subsAsMine(env, chat) {
  await env.DB.batch([env.DB.prepare("DELETE FROM subs WHERE chat_id=?").bind(chat), env.DB.prepare("INSERT INTO subs(chat_id,queue) SELECT chat_id, queue FROM myq WHERE chat_id=?").bind(chat)]);
  await prefSet(env, chat, "n", "m");
}
// немає жодної черги для сповіщень = сповіщення вимкнено; усі три види тоді знову «так», щоб наступне ввімкнення не було порожнім
async function subsOff(env, chat) {
  await env.DB.prepare("DELETE FROM subs WHERE chat_id=?").bind(chat).run();
  await notifSet(env, chat, { e: 1, w: 1, s: 1 }); await prefDel(env, chat, "n");
}
function grid(S, sel, pre) {                            // черги кнопками по 3 в ряд: ✅ — обрано
  const qs = names(S), rows = [];
  for (let i = 0; i < qs.length; i += 3) rows.push(qs.slice(i, i + 3).map(n => ({ text: (sel.includes(n) ? "✅ " : "▫️ ") + n, callback_data: pre + n })));
  return rows;
}

// ⭐ Мої черги (і перший вибір)
async function queuesView(env, chat, S, mine) {
  const subs = inOrder(S, await rowsQ(env, "subs", chat)), own = subs.length && !await follows(env, chat, mine, subs);
  const text = mine.length
    ? "⭐ <b>Мої черги</b>\n\nПозначте черги — можна кілька (наприклад, дім і робота). Вони діють у «Світло», «Перетини» й «Сповіщення».\n\nЗараз: " + mine.join(", ") +
      (own ? "\nСповіщення — про інші черги: " + subs.join(", ") : "")
    : "👋 <b>Оберіть свою чергу</b>\n\nМожна кілька — наприклад, дім і робота. Номер черги видно на мапі 🗺.\nПозначте черги й натисніть «Готово».";
  const kb = grid(S, mine, "qq:");
  kb.push([{ text: "✅ Готово", callback_data: "qd" }]);
  kb.push([{ text: "🗺 Мапа черг", url: S.map }]);
  return { text, reply_markup: { inline_keyboard: kb } };
}

// 💡 Світло: стан і графік черг разом, кожна черга — окремим блоком
function dayLines(q, d) {
  const l = d ? q.tomorrow : q.today;
  return `📅 <b>${d ? "Завтра" : "Сьогодні"}</b>` + (l === null ? ": графіка ще немає" : l.length ? `, без світла ${hours(total(l))}:\n${spans(l)}` : ": відключень немає") +
    opsD(q, d).map(x => `\n🔴 ${spans([x])} · ${esc(x[2])}`).join("");
}
function lightText(S, list, title) {
  const now = S.now, qs = list.map(n => qOf(S, n)).filter(Boolean);
  let text = `💡 <b>${title}</b> · ${S.d0.slice(0, 5)} (${dayName(S.d0)}), дані на ${fmtTime(now)}`;
  for (const q of qs) {
    const l = [`${q.state === 1 ? "🟢" : q.state === 0 ? "🔴" : "⚪️"} <b>Черга ${esc(q.name)} — ${q.state === 1 ? "світло є" : q.state === 0 ? "світла немає" : "немає даних"}</b>`];
    if (q.state >= 0 && q.since) l.push(`🕓 з ${at(q.since, S)} · ${dur(now - q.since)}`);
    const cur = inOutage(q, S, now), nx = nextOutage(q, S, now), op = opsNowOf(q, S, now);
    if (cur) l.push(`⏳ за графіком відключення до ${till(cur, S)}`);
    else if (nx) l.push(`⏭ відключення через ${dur(nx.start - now)}`);
    if (op) l.push(`🔴 зараз ${esc(op[2])} — до ${hm(op[1])}`);
    l.push(dayLines(q, 0), dayLines(q, 1));
    const t = "\n\n" + l.join("\n");
    if (text.length + t.length > 3800) { text += "\n\n…"; break; }   // межа Telegram — 4096 символів
    text += t;
  }
  if (qs.length && qs.every(q => q.tomorrow === null)) text += "\n\n<i>Графік на завтра зазвичай з'являється ввечері. Щойно буде — бот надішле його, якщо ввімкнено 🔔 Сповіщення.</i>";
  return text;
}
function lightView(S, mine, offer) {
  const kb = [[{ text: "🔄 Оновити", callback_data: "st" }], [{ text: "⭐ Мої черги: " + mine.join(", "), callback_data: "q" }]];
  if (mine.length < S.queues.length) kb[0].push({ text: "Інші черги", callback_data: "o" });
  kb.push(hintRow("light"));
  if (offer) kb.unshift([{ text: "🔔 Увімкнути сповіщення для " + (mine.length > 1 ? "цих черг" : "черги " + mine[0]), callback_data: "na" }]);
  return { text: lightText(S, mine, "Світло"), reply_markup: { inline_keyboard: kb } };
}
const othersView = (S, mine) => ({ text: lightText(S, names(S).filter(n => !mine.includes(n)), "Інші черги"),
  reply_markup: { inline_keyboard: [[{ text: "🔄 Оновити", callback_data: "o" }, { text: "◀️ Мої черги", callback_data: "st" }]] } });

// 🗺 Мапа і сайт
const mapView = S => ({ text: "🗺 <b>Мапа світла в місті</b>\n\nВидно, де зараз є світло, а де немає.\n\nНе знаєте своєї черги? Знайдіть на мапі свій будинок — там є номер черги.",
  reply_markup: { inline_keyboard: [[{ text: "🗺 Відкрити мапу", url: S.map }], [{ text: "🌐 Сайт", url: S.site }, { text: "⭐ Мої черги", callback_data: "q" }], hintRow("map")] } });

// графік для сповіщення: кожен проміжок — окремим рядком
function ivLines(l) {
  if (l === null) return "  └ ❔ графіка ще немає";
  if (!l.length) return "  └ 💡 відключень немає";
  return l.map(x => `  └ ⚫ ${span(x)}`).join("\n") + `\n  <i>без світла ${hours(total(l))}</i>`;
}
// 🔴 роботи поза графіком: «🔴 04:20 – 06:20 · оперативні перемикання» — окремими рядками під відключеннями
const opsD = (q, d) => q.ops ? q.ops[d] : [];
const opsBy = l => [...new Set(l.map(x => x[2]))].map(t => [t, l.filter(x => x[2] === t)]);
const opsLines = (q, d) => opsD(q, d).map(x => `\n  └ 🔴 ${span(x)} · ${esc(x[2])}`).join("");
function opsNowOf(q, S, now) { const m = (now - kyivMidnight(S)) / 60000; return opsD(q, 0).find(x => x[0] <= m && m < x[1]) || opsD(q, 1).find(x => 1440 + x[0] <= m && m < 1440 + x[1]) || null; }

// 🗓 Перетини: одразу коротко — коли світло є всюди; докладно за день — як в адмін-боті. Черги — мої, доки не обрано інші (pref x)
async function cmpSel(env, chat, S) {
  const v = await prefGet(env, chat, "x");
  return v === null ? myQueues(env, chat, S) : inOrder(S, v ? v.split(",") : []);
}
function cmpMenu(S, sel) {
  const kb = grid(S, sel, "xq:");
  kb.push([{ text: "✅ Показати", callback_data: "c" }], hintRow("over"));
  return { text: "🗓 <b>Перетини</b>\n\nОберіть черги, які порівняти, — покажу, коли світло є всюди, а де його немає.\n\n" +
    (sel.length ? "Обрано: " + sel.join(", ") : "Нічого не обрано — порівняю всі черги."), reply_markup: { inline_keyboard: kb } };
}
// відрізки дня, де в кожній черзі стан той самий (точно до хвилини): sig — «1» там, де відключено
function segsOf(lists) {
  const pts = [...new Set([0, 1440, ...lists.flat(2)])].filter(m => m >= 0 && m <= 1440).sort((a, b) => a - b), segs = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const sig = lists.map(iv => iv.some(([a, b]) => a <= pts[i] && pts[i] < b) ? "1" : "0").join(""), l = segs[segs.length - 1];
    if (l && l.sig === sig) l.b = pts[i + 1]; else segs.push({ a: pts[i], b: pts[i + 1], sig });
  }
  return segs;
}
function cmpShort(S, sel) {
  const qs = (sel.length ? sel : names(S)).map(n => qOf(S, n)).filter(Boolean), out = [`🗓 <b>Перетини: ${listUa(qs.map(q => esc(q.name)))}</b>`];
  for (const d of [0, 1]) {
    const iv = q => d ? q.tomorrow : q.today, known = qs.filter(q => iv(q) !== null), miss = qs.filter(q => iv(q) === null).map(q => esc(q.name));
    let t = `📅 <b>${d ? "Завтра" : "Сьогодні"}</b>, ${(d ? S.d1 : S.d0).slice(0, 5)}`;
    if (!known.length) { out.push(t + ": графіка ще немає"); continue; }
    const ok = segsOf(known.map(iv)).filter(s => !s.sig.includes("1"));
    t += " — світло є " + (miss.length ? "в " + listUa(known.map(q => esc(q.name))) : qs.length === 2 ? "в обох" : qs.length > 2 ? "всюди" : "") + ":\n";
    t += ok.length ? ok.map(s => "🟡 " + span([s.a, s.b])).join("\n") : "⚫ такого часу немає";
    if (miss.length) t += `\n<i>Без графіка: ${miss.join(", ")}</i>`;
    out.push(t + qs.flatMap(q => opsD(q, d).map(x => `\n🔴 ${esc(q.name)}: ${span(x)} · ${esc(x[2])}`)).join(""));
  }
  let text = out.join("\n\n"); if (text.length > 3900) text = text.slice(0, text.lastIndexOf("\n", 3900)) + "\n…";
  return { text, reply_markup: { inline_keyboard: [
    [{ text: "📋 Сьогодні докладно", callback_data: "xr:0" }, { text: "📋 Завтра докладно", callback_data: "xr:1" }],
    [{ text: "✏️ Змінити черги", callback_data: "x" }, ...hintRow("over")]] } };
}
const cmpStart = (S, sel) => sel.length > 1 ? cmpShort(S, sel) : cmpMenu(S, sel);   // порівнювати є що — одразу відповідь
function cmpText(S, sel, d) {
  const qs = sel.map(n => qOf(S, n)).filter(Boolean), L = {};
  for (const q of qs) L[q.name] = d ? q.tomorrow : q.today;
  const head = `🗓 <b>Перетини на ${dayTitle(S, d)}</b>\n\n📝 <b>Відключення:</b>\n` + qs.map(q => `🏢 <b>Черга ${esc(q.name)}:</b>\n` +
    (L[q.name] === null ? "  └ ❔ графіка ще немає" : L[q.name].length ? L[q.name].map(x => "  └ " + span(x)).join("\n") : "  └ 🟡 світло є") + opsLines(q, d)).join("\n");
  const known = qs.filter(q => L[q.name] !== null);
  if (!known.length) return head + "\n\nГрафіка на цей день ще немає.";
  const segs = segsOf(known.map(q => L[q.name]));
  let body = "";
  for (const s of segs) {
    let t = `🕒 <b>${span([s.a, s.b])}</b>\n`;
    if (!s.sig.includes("1")) t += "└ 🟡 Світло є всюди\n";
    else {
      t += known.map((q, i) => `🏢 ${esc(q.name)}: ${s.sig[i] === "1" ? "⚫ Відключено" : "🟡 Світло є"}`).join("\n") + "\n";
      if (!s.sig.includes("0") && known.length > 1) t += "⚠️ <i>(Немає світла ніде)</i>\n";
    }
    if (head.length + body.length + t.length > 3850) { body += "…\n"; break; }   // межа Telegram — 4096 символів
    body += t + "\n";
  }
  const miss = qs.filter(q => L[q.name] === null).map(q => q.name);
  return (head + "\n\n" + body).trim() + (miss.length ? `\n\n<i>Без графіка: ${miss.join(", ")}</i>` : "");
}
const cmpView = (S, sel, d) => ({ text: cmpText(S, sel.length ? sel : names(S), d), reply_markup: { inline_keyboard: [
  [{ text: (d ? "" : "✅ ") + "Сьогодні", callback_data: "xr:0" }, { text: (d ? "✅ " : "") + "Завтра", callback_data: "xr:1" }],
  [{ text: "◀️ Коротко", callback_data: "c" }, { text: "✏️ Змінити черги", callback_data: "x" }]] } });

// 🔔 Сповіщення: що писати (три перемикачі); про які черги — мої, доки не обрано інші
async function notifyMenu(env, chat, S) {
  const mine = await myQueues(env, chat, S), subs = inOrder(S, await rowsQ(env, "subs", chat)), on = subs.length > 0;
  if (!on && !mine.length) return notifyPick(env, chat, S);
  const o = await notifOpts(env, chat), box = k => on && o[k] ? "✅" : "▫️", b = l => "<b>" + listUa(l) + "</b>";
  const kb = [[{ text: box("e") + " Світло зникло або з'явилось", callback_data: "nt:e" }], [{ text: box("w") + " ⏰ За 10 хв до відключення", callback_data: "nt:w" }],
    [{ text: box("s") + " 📅 Графік на завтра і зміни", callback_data: "nt:s" }], [{ text: "⚙️ Інші черги для сповіщень", callback_data: "no" }], hintRow("bell")];
  if (!on) kb.unshift([{ text: "🔔 Увімкнути всі", callback_data: "na" }]);
  return { text: "🔔 <b>Сповіщення про світло</b>\n\n" + (!on ? "Зараз сповіщень немає. Увімкніть — писатиму про мої черги: " + b(mine)
    : (await follows(env, chat, mine, subs) ? "Пишу про мої черги: " : "Пишу про черги: ") + b(subs)) + ".\n\nНатисніть, щоб увімкнути або вимкнути:", reply_markup: { inline_keyboard: kb } };
}
async function notifyPick(env, chat, S) {                // rowsQ, не myQueues: поки людина ще позначає, «Мої черги» зі сповіщень не беремо
  const mine = inOrder(S, await rowsQ(env, "myq", chat)), subs = inOrder(S, await rowsQ(env, "subs", chat)), kb = grid(S, subs, "nq:");
  if (mine.length && !same(mine, subs)) kb.push([{ text: "⭐ Як мої черги: " + mine.join(", "), callback_data: "nm" }]);
  kb.push([{ text: "✅ Готово", callback_data: "n" }]);
  return { text: "⚙️ <b>Черги для сповіщень</b>\n\nПозначте черги, про які писати.\n\n" + (subs.length ? "Зараз: " + subs.join(", ") : "Зараз сповіщень немає."), reply_markup: { inline_keyboard: kb } };
}

// ------------------------- повідомлення й кнопки -------------------------
async function onUpdate(env, u) {
  if (u.callback_query) {
    const c = u.callback_query.message && u.callback_query.message.chat;
    if (c && c.type === "private") await statAct(env, c.id).catch(() => {});
    return onCallback(env, u.callback_query);
  }
  const m = u.message;                                  // змінені повідомлення не обробляємо
  if (!m || !m.chat || m.chat.type !== "private") return;
  // ⚠️ відповідаємо лише на текст від людини: службові («прикріплює…»), від ботів, стікери — пропускаємо (інакше можливе зациклення)
  if ((m.from && m.from.is_bot) || m.pinned_message || typeof m.text !== "string") return;
  const chat = m.chat.id, now = Date.now();
  await statAct(env, chat).catch(() => {});
  const prev = await env.DB.prepare("SELECT last_ts FROM pub_users WHERE chat_id=?").bind(chat).first();
  await env.DB.prepare("INSERT INTO pub_users(chat_id,first_ts,last_ts,n) VALUES(?,?,?,1) ON CONFLICT(chat_id) DO UPDATE SET last_ts=excluded.last_ts, n=n+1").bind(chat, now, now).run();
  if (prev && now - prev.last_ts < 1000) return;        // запобіжник: не частіше ніж раз на секунду
  const say = v => send(env, chat, v);
  let S; try { S = await snapshot(env); } catch (e) { return say({ text: "⚠️ Зараз немає даних від основного бота. Спробуйте за хвилину." }); }
  const t = m.text.trim(), low = t.toLowerCase(), cmd = (t.match(/^\/(\w+)/) || [])[1] || "";
  const ui = await prefGet(env, chat, "ui");
  if (ui !== UI) {                                      // уперше з новим меню; хто був ще до першого меню — прибрати старе закріплене повідомлення зі станом
    if (prev && !ui) await tg(env, "unpinAllChatMessages", { chat_id: chat }, true);
    await prefSet(env, chat, "ui", UI);
  }
  if (cmd === "start" || ui !== UI) await say({ text: ui === "2" && cmd !== "start" ? NEWMENU : WELCOME, reply_markup: MENU });
  if (cmd === "help" || /допом/.test(low)) { await say({ text: HELP, reply_markup: MENU }); return hintShow(env, chat, "menu"); }
  if (cmd === "notify" || /сповіщ/.test(low)) return say(await notifyMenu(env, chat, S));
  if (cmd === "compare" || /перетин/.test(low)) return say(cmpStart(S, await cmpSel(env, chat, S)));
  if (cmd === "map" || /мап/.test(low)) return say(mapView(S));
  const mine = await myQueues(env, chat, S);
  if (cmd === "queues" || /мої черги/.test(low) || !mine.length) return say(await queuesView(env, chat, S, mine));   // спершу — обрати свої черги
  return say(lightView(S, mine));                       // «💡 Світло», /status, /schedule, старі кнопки «💡 Стан» і «📅 Графік», будь-який інший текст
}

async function onCallback(env, cq) {
  const chat = cq.message && cq.message.chat && cq.message.chat.id, d = String(cq.data || "");
  const ans = (text, alert) => tg(env, "answerCallbackQuery", { callback_query_id: cq.id, ...(text ? { text, show_alert: !!alert } : {}) });
  if (!chat) return ans();
  // ❔ підказки — свіжі дані для них не потрібні
  if (d === "hx") { await ans(); return tg(env, "deleteMessage", { chat_id: chat, message_id: cq.message.message_id }, true); }
  const h = d.match(/^h(g?):(\w+)$/); if (h && Object.hasOwn(HINTS, h[2])) { await ans(); return hintShow(env, chat, h[2], h[1] && cq.message.message_id); }
  let S; try { S = await snapshot(env); } catch (e) { return ans("⚠️ Зараз немає даних — спробуйте за хвилину", true); }
  const edit = v => tg(env, "editMessageText", { chat_id: chat, message_id: cq.message.message_id, parse_mode: "HTML", disable_web_page_preview: true, ...v });
  const valid = q => names(S).includes(q);

  // 💡 світло (r, e: і g: — кнопки зі старих повідомлень) та інші черги
  if (d === "st" || d === "o" || d === "r" || d.startsWith("e:") || d.startsWith("g:")) {
    const mine = await myQueues(env, chat, S);
    if (!mine.length) { await ans(); return edit(await queuesView(env, chat, S, mine)); }
    const r = await edit(d === "o" && mine.length < S.queues.length ? othersView(S, mine) : lightView(S, mine));
    return ans(`${r.ok ? "Оновлено" : "Без змін"}: дані на ${fmtTime(S.now)}`);
  }
  // 🗺 мапа
  if (d === "m") { await ans(); return edit(mapView(S)); }
  // ⭐ мої черги: сповіщення й перетини йдуть слідом, якщо для них не обрано інших
  if (d === "q") { await ans(); return edit(await queuesView(env, chat, S, await myQueues(env, chat, S))); }
  if (d.startsWith("qq:")) {
    if (valid(d.slice(3))) {
      const was = inOrder(S, await rowsQ(env, "myq", chat)), subs = inOrder(S, await rowsQ(env, "subs", chat)), fol = await follows(env, chat, was, subs), x = await prefGet(env, chat, "x");
      await toggle(env, "myq", chat, d.slice(3));
      if (x && same(x.split(","), was)) await prefDel(env, chat, "x");
      if (subs.length) {
        if (fol && (await rowsQ(env, "myq", chat)).length) await subsAsMine(env, chat);   // зняв останню — сповіщення ще про неї, доки не обере іншу
        else await prefSet(env, chat, "n", fol ? "m" : "o");
      }
    }
    await ans();
    return edit(await queuesView(env, chat, S, inOrder(S, await rowsQ(env, "myq", chat))));
  }
  if (d === "qd") {
    const mine = inOrder(S, await rowsQ(env, "myq", chat));
    if (!mine.length) return ans("Позначте хоча б одну чергу", true);
    const subs = await env.DB.prepare("SELECT 1 FROM subs WHERE chat_id=? LIMIT 1").bind(chat).first();
    await ans("✅ Мої черги: " + mine.join(", "));
    return edit(lightView(S, mine, !subs));
  }
  // 🗓 перетини
  if (d === "x") { await ans(); return edit(cmpMenu(S, await cmpSel(env, chat, S))); }
  if (d.startsWith("xq:")) {
    const q = d.slice(3), sel = await cmpSel(env, chat, S);
    if (valid(q)) {
      const i = sel.indexOf(q); if (i >= 0) sel.splice(i, 1); else sel.push(q);
      if (same(sel, await myQueues(env, chat, S))) await prefDel(env, chat, "x");   // знову ті самі, що й мої
      else await prefSet(env, chat, "x", inOrder(S, sel).join(","));
    }
    await ans();
    return edit(cmpMenu(S, inOrder(S, sel)));
  }
  if (d === "c") { await ans(); return edit(cmpShort(S, await cmpSel(env, chat, S))); }
  if (d.startsWith("xr:")) { await ans(); return edit(cmpView(S, await cmpSel(env, chat, S), d === "xr:1" ? 1 : 0)); }
  // 🔔 сповіщення
  let note = "";
  if (d === "n") {
    const none = !(await myQueues(env, chat, S)).length;   // ще жодної черги: «Готово» без вибору — підказка
    await (none ? ans("Позначте хоча б одну чергу", true) : ans());
    return edit(await notifyMenu(env, chat, S));
  }
  if (d === "no") { await ans(); return edit(await notifyPick(env, chat, S)); }
  const mine = d.startsWith("nq:") ? inOrder(S, await rowsQ(env, "myq", chat)) : await myQueues(env, chat, S), subs = inOrder(S, await rowsQ(env, "subs", chat)), kind = { nw: "w", ns: "s" }[d] || (d.match(/^nt:([ews])$/) || [])[1];
  if (d === "nd" || (!subs.length && (d === "nw" || d === "ns"))) { await ans(); return edit(await notifyMenu(env, chat, S)); }   // старі «Готово» й перемикачі, коли сповіщень немає
  if (d === "na" || d === "nm") {
    if (!mine.length) { await ans("Спершу позначте чергу", true); return edit(await notifyPick(env, chat, S)); }
    if (!subs.length) await notifSet(env, chat, { e: 1, w: 1, s: 1 });
    if (d === "nm" || !subs.length || await follows(env, chat, mine, subs)) await subsAsMine(env, chat);
    else await env.DB.prepare("INSERT OR IGNORE INTO subs(chat_id,queue) SELECT chat_id, queue FROM myq WHERE chat_id=?").bind(chat).run();   // стара кнопка в чаті: додати до окремо вибраних
    note = "🔔 Сповіщення: " + inOrder(S, await rowsQ(env, "subs", chat)).join(", ");
  } else if (d.startsWith("nq:")) {
    const q = d.slice(3);
    if (valid(q)) note = (await toggle(env, "subs", chat, q)) ? `🔔 Черга ${q}: сповіщення увімкнено` : `🔕 Черга ${q}: сповіщення вимкнено`;
    const l = inOrder(S, await rowsQ(env, "subs", chat));
    if (!l.length) await subsOff(env, chat); else if (mine.length) await prefSet(env, chat, "n", same(l, mine) ? "m" : "o");
    await ans(note);
    return edit(await notifyPick(env, chat, S));
  } else if (kind) {
    const T = { e: "Світло зникло або з'явилось", w: "⏰ За 10 хв до відключення", s: "📅 Графік на завтра і зміни" }[kind];
    if (!subs.length && !mine.length) { await ans("Спершу позначте чергу", true); return edit(await notifyPick(env, chat, S)); }
    const o = subs.length ? await notifOpts(env, chat) : { e: false, w: false, s: false };   // сповіщень не було — вмикаємо лише те, що натиснуто
    o[kind] = !o[kind];
    if (o.e || o.w || o.s) { await notifSet(env, chat, o); if (!subs.length) await subsAsMine(env, chat); note = T + (o[kind] ? ": увімкнено" : ": вимкнено"); }
    else { await subsOff(env, chat); note = "🔕 Сповіщення вимкнено"; }
  } else return ans();                                  // невідома (застаріла) кнопка
  await ans(note);
  return edit(await notifyMenu(env, chat, S));
}

// Раз на хвилину: свіжі дані → події (світло зникло/з'явилось, скоро відключення, новий графік) → розсилка
async function tick(env) {
  await init(env);
  const out = {}, cd = kday(Date.now());
  if (await kvGet(env, "pub:clean") !== cd) {         // раз на добу: статистику старшу за 60 днів прибираємо
    await kvSet(env, "pub:clean", cd);
    const old = kday(Date.now() - 60 * 86400000);
    await env.DB.batch([env.DB.prepare("DELETE FROM dau WHERE day<?").bind(old), env.DB.prepare("DELETE FROM daily WHERE day<?").bind(old), env.DB.prepare("DELETE FROM appdev WHERE day<?").bind(old)]);
  }
  const c = await env.DB.prepare("SELECT (SELECT 1 FROM subs LIMIT 1) s, (SELECT 1 FROM wpush LIMIT 1) w, (SELECT 1 FROM outbox LIMIT 1) o, (SELECT 1 FROM wpout LIMIT 1) p, (SELECT 1 FROM pub_users LIMIT 1) u").first();
  const subs = c.s || c.w, pending = c.o || c.p;
  if (subs || c.u || env.FCM_SA) {                       // нікому нічого не потрібно — основний бот не смикаємо
    const S = await snapshot(env, true);
    out.events = [...await events(env, S), ...await schedEvents(env, S), ...await noticeEvents(env, S), ...await noticeDrop(env, S), ...await voltEvents(env, S)];
    if (env.FCM_SA) out.events.push(...await appUpdate(env));
  }
  if (pending || (out.events && out.events.length)) out.sent = await drainAll(env);
  else { const n = await unpinOld(env); if (n) out.unpinned = n; }
  if (!subs && !env.FCM_SA && !pending && !out.unpinned) out.skipped = "нікому нічого не потрібно";
  return out;
}
// Одноразово: у тих, хто користувався ботом до нового меню, прибрати закріплене повідомлення зі станом (по 10 за хвилину)
let UNPINNED = false;
async function unpinOld(env) {
  if (UNPINNED) return 0;
  const l = (await env.DB.prepare("SELECT chat_id FROM pub_users WHERE chat_id NOT IN (SELECT chat_id FROM pref WHERE k='ui') LIMIT 10").all()).results.map(r => r.chat_id);
  if (!l.length) { UNPINNED = true; return 0; }
  for (const c of l) await tg(env, "unpinAllChatMessages", { chat_id: c }, true);
  await env.DB.prepare("INSERT OR IGNORE INTO pref(chat_id,k,v) SELECT value, 'ui', '1' FROM json_each(?)").bind(JSON.stringify(l)).run();
  return l.length;
}

// ------------------------- 🔔 Сповіщення -------------------------
// Telegram: таблиця subs (+ pref e, notif.warn, pref s). Застосунок: теми Firebase q_<черга>, w_<черга>, s_<черга>.
const topic = (kind, q) => ({ warn: "w_", sched: "s_" }[kind] || "q_") + String(q).replace(/[^A-Za-z0-9\-_.~]/g, "_");
function kyivMidnight(S) { const [d, m, y] = S.d0.split(".").map(Number); return Date.UTC(y, m - 1, d) - S.off * 60000; }
function plan(q, S) {                                   // відключення сьогодні й завтра в мс, злиті (22:00–24:00 + 00:00–02:00 — одне)
  const base = kyivMidnight(S), all = [], out = [];
  for (const [a, b] of q.today || []) all.push([base + a * 60000, base + b * 60000]);
  for (const [a, b] of q.tomorrow || []) all.push([base + (1440 + a) * 60000, base + (1440 + b) * 60000]);
  all.sort((x, y) => x[0] - y[0]);
  for (const x of all) { const l = out[out.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else out.push([...x]); }
  return out;
}
function nextOutage(q, S, now) { const x = plan(q, S).find(x => x[0] > now); return x ? { start: x[0], end: x[1] } : null; }   // найближче відключення за графіком
function inOutage(q, S, now) { const x = plan(q, S).find(x => x[0] <= now && now < x[1]); return x ? x[1] : 0; }             // зараз за графіком відключення — до коли
const at = (ms, S) => fmtTime(ms) + (fmtDate(ms) !== fmtDate(S.now) ? " (" + fmtDate(ms).slice(0, 5) + ")" : "");
// проміжок: «20:00 – 24:00», «04:00 – 08:00 (18.11)», «20:00 – 04:00 (18.11)» (дата — лише коли не сьогодні, і один раз)
function range(a, b, S, sep = " – ") {
  const day = ms => fmtDate(ms) !== fmtDate(S.now) ? fmtDate(ms).slice(0, 5) : "";
  const da = day(a), db = day(b - 60000), tb = fmtTime(b) === "00:00" ? "24:00" : fmtTime(b);
  return da && da === db ? `${fmtTime(a)}${sep}${tb} (${da})` : `${fmtTime(a)}${da ? ` (${da})` : ""}${sep}${tb}${db ? ` (${db})` : ""}`;
}
const till = (ms, S) => fmtTime(ms) === "00:00" ? "24:00" + (fmtDate(ms - 60000) !== fmtDate(S.now) ? " (" + fmtDate(ms - 60000).slice(0, 5) + ")" : "") : at(ms, S);
function evLost(q, p, S) {
  const t = q.since || S.now, end = inOutage(q, S, t + 60000);
  const op = end ? null : opsNowOf(q, S, t + 60000);   // не за графіком, але саме йдуть роботи
  const plan = end ? `🗓 За графіком відключення до ${till(end, S)}` : op ? `🔴 Зараз ${esc(op[2])} — до ${hm(op[1])}` : "🗓 Позапланово (за графіком світло мало бути)";
  const was = p[1] ? `\n☀️ Світло було: ${dur(t - p[1])}` : "";
  return { kind: "lost", q: q.name, title: `🔴 Черга ${q.name}: світло зникло`, body: `о ${fmtTime(t)}` + (p[1] ? ` · було ${dur(t - p[1])}` : "") + (end ? ` · за графіком до ${till(end, S)}` : op ? ` · ${op[2]} до ${hm(op[1])}` : " · позапланово"),
    text: `🔴 <b>${q.name}: світло зникло о ${fmtTime(t)}</b>${was}\n${plan}` };
}
function evBack(q, p, S) {
  const t = q.since || S.now, nx = nextOutage(q, S, t);
  const was = p[1] ? `\n🌑 Світла не було: ${dur(t - p[1])}` : "";
  const next = nx ? `\n🗓 Наступне відключення за графіком: ${range(nx.start, nx.end, S, "–")}` : "";
  return { kind: "back", q: q.name, title: `🟢 Черга ${q.name}: світло з'явилось`, body: `о ${fmtTime(t)}` + (p[1] ? ` · не було ${dur(t - p[1])}` : "") + (nx ? ` · далі за графіком ${at(nx.start, S)}` : ""),
    text: `🟢 <b>${q.name}: світло з'явилось о ${fmtTime(t)}</b>${was}${next}` };
}
function evWarn(q, nx, S, now) {
  const m = Math.max(1, Math.round((nx.start - now) / 60000));
  return { kind: "warn", q: q.name, title: `⏰ Черга ${q.name}: за ${m} хв відключення`, body: `за графіком ${range(nx.start, nx.end, S, "–")}`,
    text: `⏰ <b>${q.name}: відключення о ${at(nx.start, S)}</b>\n🕓 за графіком ${range(nx.start, nx.end, S, "–")}, через ${m} хв` };
}
// Події: порівнюємо з попереднім знімком (pub:prev); попередження — раз на кожне відключення (pub:warned)
async function events(env, S) {
  const now = Date.now(), evs = [];
  let prev = null, warned = {};
  try { prev = JSON.parse(await kvGet(env, "pub:prev") || "null"); } catch (e) {}
  try { warned = JSON.parse(await kvGet(env, "pub:warned") || "{}"); } catch (e) {}
  const cur = {};
  for (const q of S.queues) cur[q.name] = [q.state, q.since || 0];
  if (prev && prev.t === S.now) return [];               // ті самі дані, що й минулого разу (основний бот недоступний)
  if (prev) for (const q of S.queues) {
    const p = prev.q[q.name];
    if (!p) continue;
    if (p[0] === 1 && q.state === 0) evs.push(evLost(q, p, S));
    else if (p[0] === 0 && q.state === 1) evs.push(evBack(q, p, S));
  }
  let wch = false;
  for (const q of S.queues) {
    if (q.state === 0) continue;                         // світла вже немає — попереджати нема про що
    const nx = nextOutage(q, S, now);
    if (!nx || nx.start - now > 10.5 * 60000 || warned[q.name] === nx.start) continue;
    evs.push(evWarn(q, nx, S, now)); warned[q.name] = nx.start; wch = true;
  }
  if (!prev || JSON.stringify(prev.q) !== JSON.stringify(cur) || evs.length) await kvSet(env, "pub:prev", JSON.stringify({ t: S.now, q: cur }));
  if (wch) await kvSet(env, "pub:warned", JSON.stringify(warned));
  for (const ev of evs) await deliver(env, ev);
  return evs.map(e => e.kind + ":" + e.q);
}
async function deliver(env, ev) {
  const sql = ev.kind === "warn"
    ? "INSERT INTO outbox(chat_id,text,at) SELECT s.chat_id, ?, ? FROM subs s LEFT JOIN notif n ON n.chat_id=s.chat_id WHERE s.queue=? AND COALESCE(n.warn,1)=1"
    : "INSERT INTO outbox(chat_id,text,at) SELECT s.chat_id, ?, ? FROM subs s LEFT JOIN pref p ON p.chat_id=s.chat_id AND p.k='e' WHERE s.queue=? AND COALESCE(p.v,'1')<>'0'";
  await env.DB.prepare(sql).bind(ev.text, Date.now(), ev.q).run();
  await webEnqueue(env, ev.kind, ev.q, { kind: ev.kind, q: ev.q, title: ev.title, body: ev.body, tag: (ev.kind === "warn" ? "w:" : "e:") + ev.q, url: "/#q=" + encodeURIComponent(ev.q), at: Date.now() });
  if (env.FCM_SA) await fcmSend(env, topic(ev.kind, ev.q), { kind: ev.kind, q: ev.q, title: ev.title, body: ev.body, at: String(Date.now()) }, ev.kind === "warn" ? "600s" : "3600s").catch(e => fcmErr(env, String(e && e.message || e)));
}

// 📅 Графік з'явився чи змінився (на сьогодні або завтра). Щоб не слати по кілька разів, поки графік вносять,
// подія — лише коли новий графік простояв без змін ≥ 90 с (pub:sched: sent — що вже повідомили, pend — що чекає).
const ivKey = l => l === null ? null : ivStr(l);
async function schedEvents(env, S) {
  const now = Date.now(), days = [S.d0, S.d1], cur = {};
  for (const d of days) { cur[d] = {}; for (const q of S.queues) cur[d][q.name] = ivKey(d === S.d0 ? q.today : q.tomorrow); }
  let sv = null; try { sv = JSON.parse(await kvGet(env, "pub:sched") || "null"); } catch (e) {}
  if (!sv || !sv.sent) { await kvSet(env, "pub:sched", JSON.stringify({ sent: cur, pend: {} })); return []; }   // перший раз — лише запам'ятати
  const sent = {}, pend = {}, evs = [];
  for (const d of days) {
    sent[d] = { ...(sv.sent[d] || {}) }; pend[d] = {};
    for (const q of S.queues) {
      const n = q.name, c = cur[d][n], p = sent[d][n];   // p === undefined — новий день, ще нічого не знали
      if (c === p) continue;
      const w = sv.pend && sv.pend[d] && sv.pend[d][n];
      if (!w || w[0] !== c) { pend[d][n] = [c, now]; continue; }   // щойно змінився — чекаємо, чи не зміниться ще
      if (now - w[1] < 90000) { pend[d][n] = w; continue; }
      sent[d][n] = c;
      // «відключень немає» вночі (23:00–07:00; о 00:10 основний бот публікує його тихо, коли графіка не було) — показуємо, але не будимо
      const h = Math.floor(((now / 60000 + S.off) % 1440) / 60);
      if (c === "" && p == null && (h >= 23 || h < 7)) continue;
      if (c !== null) evs.push({ q, day: d === S.d1 ? 1 : 0, was: p === undefined ? null : p });   // графік прибрали — мовчимо
    }
  }
  const ns = JSON.stringify({ sent, pend });
  if (ns !== JSON.stringify(sv)) await kvSet(env, "pub:sched", ns);
  if (evs.length) await deliverSched(env, S, evs);
  return evs.map(e => "sched:" + e.q.name + (e.day ? ":завтра" : ":сьогодні"));
}
const fromKey = k => k ? k.split(",").map(x => x.split("-").map(Number)) : [];
function wasLines(was, now) {                           // що змінилось порівняно з тим, що люди вже бачили
  const c = ivDiff(fromKey(was), now || []);          // додане вже є серед годин вище — окремо пишемо лише скасоване (власник, 28.12)
  return c.rem.length ? "\n  🟩 скасували: " + spans(c.rem) : c.add.length ? "" : `\n  <i>було: ${was === "" ? "без відключень" : spans(fromKey(was))}</i>`;
}
function schedMsg(S, evs) {                             // одне повідомлення на людину — про всі її черги разом
  const idx = n => names(S).indexOf(n), out = [];
  for (const day of [1, 0]) {
    const l = evs.filter(e => e.day === day).sort((a, b) => idx(a.q.name) - idx(b.q.name));
    if (!l.length) continue;
    const allNew = l.every(e => e.was === null), allCh = l.every(e => e.was !== null), dw = day ? "завтра" : "сьогодні", dd = day ? S.d1 : S.d0;
    const h = (allNew ? `📅 <b>З'явився графік на ${dw}</b>` : allCh ? `✏️ <b>Змінився графік на ${dw}</b>` : `📅 <b>Графік на ${dw}</b>`) + ` · ${dd.slice(0, 5)}, ${dayName(dd)}`;
    out.push(h + "\n\n" + l.map(e => `🏢 <b>Черга ${esc(e.q.name)}</b>` + (allNew || allCh ? "" : e.was === null ? " · новий" : " · змінено") + "\n" +
      ivLines(day ? e.q.tomorrow : e.q.today) + opsLines(e.q, day) +
      (e.was !== null ? wasLines(e.was, day ? e.q.tomorrow : e.q.today) : "")).join("\n\n"));
  }
  return out.join("\n\n");
}
async function deliverSched(env, S, evs) {
  for (const e of evs) {                               // застосунок (Firebase) і браузери — окремо по кожній черзі
    const l = e.day ? e.q.tomorrow : e.q.today, dw = e.day ? "завтра" : "сьогодні", dd = e.day ? S.d1 : S.d0;
    const title = e.was === null ? `📅 Черга ${e.q.name}: графік на ${dw}` : `✏️ Черга ${e.q.name}: змінився графік на ${dw}`;
    const c = e.was !== null ? ivDiff(fromKey(e.was), l) : null;
    const body = `${dd.slice(0, 5)}: ` + (l.length ? l.map(x => hm(x[0]) + "–" + hm(x[1])).join(", ") : "відключень немає") +
      (c && (c.add.length || c.rem.length) ? " · " + [c.add.length ? "🟥 +" + spans(c.add) : "", c.rem.length ? "🟩 −" + spans(c.rem) : ""].filter(Boolean).join(" · ") : "") +
      opsBy(opsD(e.q, e.day)).map(([t, x]) => ` · 🔴 ${t} ${spans(x)}`).join("");
    await webEnqueue(env, "sched", e.q.name, { kind: "sched", q: e.q.name, day: dd, d: e.day, title, body, tag: "s:" + e.q.name, url: "/#compare=" + encodeURIComponent(e.q.name) + "&d=" + e.day, at: Date.now() });
    if (env.FCM_SA) await fcmSend(env, topic("sched", e.q.name), { kind: "sched", q: e.q.name, day: dd, title, body, at: String(Date.now()) }, "43200s").catch(err => fcmErr(env, String(err && err.message || err)));
  }
  // Telegram: кожному підписаному (хто не вимкнув «📅») — одне повідомлення про всі його черги; однакові тексти — одним записом
  const qn = [...new Set(evs.map(e => e.q.name))];
  const rows = (await env.DB.prepare("SELECT s.chat_id c, s.queue q FROM subs s LEFT JOIN pref p ON p.chat_id=s.chat_id AND p.k='s' WHERE COALESCE(p.v,'1')<>'0' AND s.queue IN (SELECT value FROM json_each(?))").bind(JSON.stringify(qn)).all()).results;
  if (!rows.length) return;
  const per = new Map(); for (const r of rows) per.set(r.c, (per.get(r.c) || []).concat(r.q));
  const texts = [], idx = new Map(), pairs = [];
  for (const [c, l] of per) {
    const k = l.sort().join(",");
    if (!idx.has(k)) { idx.set(k, texts.length); texts.push(schedMsg(S, evs.filter(e => l.includes(e.q.name)))); }
    pairs.push([c, idx.get(k)]);
  }
  await env.DB.prepare("INSERT INTO outbox(chat_id,text,at) SELECT json_extract(p.value,'$[0]'), (SELECT t.value FROM json_each(?) t WHERE t.key = json_extract(p.value,'$[1]')), ? FROM json_each(?) p")
    .bind(JSON.stringify(texts), Date.now(), JSON.stringify(pairs)).run();
}

// Розсилка в Telegram: до 40 повідомлень за раз; більше — кличемо самого себе (SELF) ще кілька разів паралельно
async function drain(env, max) {
  const now = Date.now();
  const rows = (await env.DB.prepare("UPDATE outbox SET claim=?, tries=tries+1 WHERE id IN (SELECT id FROM outbox WHERE claim < ? ORDER BY id LIMIT ?) RETURNING id, chat_id, text, tries, mid, photo").bind(now, now - 120000, max).all()).results;
  const done = [], gone = [], back = [], keep = [], plain = [], swap = { "#txt": [], "#cap": [] };
  let stop = false, okn = 0;
  for (const r of rows) {
    if (stop) { back.push(r.id); continue; }
    const j = r.mid > 0 && r.photo ? await tg(env, r.photo === "#cap" ? "editMessageCaption" : "editMessageText", { chat_id: r.chat_id, message_id: r.mid, [r.photo === "#cap" ? "caption" : "text"]: r.text }, true)
      : r.mid > 0 ? await tg(env, "deleteMessage", { chat_id: r.chat_id, message_id: r.mid }, true)
      : r.photo ? await tg(env, "sendPhoto", { chat_id: r.chat_id, photo: r.photo, caption: r.text, parse_mode: "HTML" })
      : await tg(env, "sendMessage", { chat_id: r.chat_id, text: r.text, parse_mode: "HTML", disable_web_page_preview: true });
    if (j.ok) { done.push(r.id); if (!(r.mid > 0)) okn++; if (r.mid < 0) keep.push([r.chat_id, j.result.message_id, r.mid]); }
    else if (j.timeout) { stop = true; done.push(r.id); }                                // відповіді не дочекались, але могло дійти — не дублюємо; решта наступного разу
    else if (j.error_code === 429) { stop = true; back.push(r.id); }                     // Telegram просить пригальмувати — решта наступного разу
    else if (j.error_code === 403 || /chat not found|deactivated|blocked/i.test(String(j.description || ""))) { done.push(r.id); gone.push(r.chat_id); }
    else if (r.mid > 0 && r.text && !r.photo && /can't be deleted/i.test(String(j.description || ""))) swap["#txt"].push(r.id);     // оголошення старше за 48 год: видалити не можна — наступного разу міняємо текст
    else if (r.mid > 0 && r.photo === "#txt" && /no text in the message/i.test(String(j.description || ""))) swap["#cap"].push(r.id);  // …воно з фото — підпис
    else if (r.mid > 0 && /not modified|not found/i.test(String(j.description || ""))) done.push(r.id);
    else if (r.photo && !(r.mid > 0)) { plain.push(r.id); back.push(r.id); }             // картинка не пройшла — наступного разу лише текст
    else if (r.tries >= 3) done.push(r.id);
    else back.push(r.id);
  }
  const ids = l => l.join(",");
  if (plain.length) await env.DB.prepare(`UPDATE outbox SET photo=NULL WHERE id IN (${ids(plain)})`).run();
  for (const k in swap) if (swap[k].length) await env.DB.prepare(`UPDATE outbox SET photo=?, tries=0, claim=0 WHERE id IN (${ids(swap[k])})`).bind(k).run();
  const kv = keep.filter(k => k[2] === -1), kn = keep.filter(k => k[2] < -1);
  if (kv.length) await env.DB.prepare("INSERT INTO voltmsg(chat_id,mid) SELECT json_extract(value,'$[0]'), json_extract(value,'$[1]') FROM json_each(?)").bind(JSON.stringify(kv)).run();
  if (kn.length) await env.DB.prepare("INSERT INTO nmsg(chat_id,mid,nid) SELECT json_extract(value,'$[0]'), json_extract(value,'$[1]'), -json_extract(value,'$[2]') FROM json_each(?)").bind(JSON.stringify(kn)).run();
  if (done.length) await env.DB.prepare(`DELETE FROM outbox WHERE id IN (${ids(done)})`).run();
  if (back.length) await env.DB.prepare(`UPDATE outbox SET claim=0 WHERE id IN (${ids(back)})`).run();
  if (gone.length) await env.DB.prepare(`DELETE FROM subs WHERE chat_id IN (${ids([...new Set(gone)])})`).run();   // заблокували бота — більше не пишемо
  await statAdd(env, "tg", okn);
  return { sent: done.length - gone.length, left: back.length, slow: stop };
}
async function drainAll(env) {
  const r = await drain(env, 15), w = await drainWeb(env, 10), t = Date.now() - 120000;
  const c = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM outbox WHERE claim < ?) n, (SELECT COUNT(*) FROM wpout WHERE claim < ?) m").bind(t, t).first();
  if (!env.SELF) return r.sent + w.sent;
  const calls = [], key = await secret(env);           // помічники: Telegram — до 6, браузери — до 5 (по 40 за раз; межа Cloudflare — 50 запитів на виклик)
  if (c.n && !r.slow) for (let i = 0; i < Math.min(6, Math.ceil(c.n / 40)); i++) calls.push("/drain");
  if (c.m && !w.slow) for (let i = 0; i < Math.min(5, Math.ceil(c.m / 40)); i++) calls.push("/drain?w=1");
  const res = await Promise.all(calls.map(p => env.SELF.fetch("https://svitlo-public" + p, { method: "POST", headers: { "x-drain": key } }).then(x => x.json()).catch(() => ({ sent: 0 }))));
  return r.sent + w.sent + res.reduce((a, x) => a + (x.sent || 0), 0);
}

// ------------------------- 📢 Оголошення з адмін-бота -------------------------
// Нове оголошення (основний бот кладе його в /api/status): у Telegram — усім, хто писав ботові; у застосунок — push (тема news);
// у браузери — усім, хто ввімкнув сповіщення на сайті. Кожне — один раз (pub:notice — номер останнього розісланого).
async function noticeEvents(env, S) {
  const n = S.notice, now = Date.now();
  if (!n || n.until <= now) return [];
  if (+(await kvGet(env, "pub:notice")) >= n.id) return [];     // номер — час оголошення: новіше вже було, а старіше лише повернулося на сайт — удруге не розсилаємо
  await kvSet(env, "pub:notice", String(n.id));
  if (now - n.at > 3600000) return [];                  // давнє (бот щойно запустили) — заднім числом не розсилаємо
  const out = [], title = "📢 Світло В Славутичі";
  if (n.to.includes("bot")) {
    if (n.del) await kvSet(env, "pub:nids", JSON.stringify([...await nids(env), n.id]));
    await env.DB.prepare("INSERT INTO outbox(chat_id,text,at,photo,mid) SELECT chat_id, ?, ?, ?, ? FROM pub_users").bind((n.bare ? "" : "📢 <b>Оголошення</b>\n\n") + esc(n.text), now, n.photo || null, n.del ? -n.id : 0).run();
    out.push("notice:bot");
  }
  if (n.to.includes("app") && env.FCM_SA) {
    await fcmSend(env, "news", { kind: "news", q: "", title, body: n.text.slice(0, 900), at: String(now) }, "86400s").catch(e => fcmErr(env, String(e && e.message || e)));
    out.push("notice:app");
  }
  if (n.to.includes("site")) {
    await env.DB.prepare("INSERT INTO wpout(sid,payload,at) SELECT id, ?, ? FROM wpush").bind(JSON.stringify({ kind: "news", q: "", title, body: n.text.slice(0, 500), tag: "news", url: "/", at: now }), now).run();
    out.push("notice:site");
  }
  return out;
}
// Оголошення на час (основний бот 4.18.0+): строк минув або його зняли (немає в S.live) — у Telegram видаляємо, у застосунку прибираємо сповіщення.
// Щохвилини, доки щось лишилось: якісь повідомлення могли ще летіти. pub:nids — оголошення, повідомлення яких ще в людей.
// Старші за 48 год Telegram видаляти не дає, а змінити — дає: замість оголошення — NOTICE_END. В outbox (mid > 0): photo "#txt" — змінити текст, "#cap" — підпис під фото.
const NOTICE_END = "Оголошення вже не діє";
const nids = async env => { try { const l = JSON.parse((await kvGet(env, "pub:nids")) || "[]"); return Array.isArray(l) ? l : []; } catch (e) { return []; } };
async function noticeDrop(env, S) {
  if (!S.live) return [];
  const l = await nids(env), now = Date.now(), out = [], left = [];
  for (const id of l) {
    if (S.live.some(x => x.id === id && x.until > now)) { left.push(id); continue; }
    if (!await env.DB.prepare("SELECT 1 FROM nmsg WHERE nid=? UNION ALL SELECT 1 FROM outbox WHERE mid=? LIMIT 1").bind(id, -id).first()) continue;
    left.push(id);
    await env.DB.batch([env.DB.prepare("DELETE FROM outbox WHERE mid=?").bind(-id), env.DB.prepare("INSERT INTO outbox(chat_id,text,at,mid,photo) SELECT chat_id, ?, ?, mid, ? FROM nmsg WHERE nid=?").bind(NOTICE_END, now, now - id > 2 * 86400000 ? "#txt" : null, id), env.DB.prepare("DELETE FROM nmsg WHERE nid=?").bind(id)]);
    out.push("notice:del");
  }
  if (left.length !== l.length) await kvSet(env, "pub:nids", JSON.stringify(left));
  return out;
}
// ⚠️ Підвищена напруга: почалась — попереджаємо всіх, як оголошення; минулась — у Telegram видаляємо, у застосунку прибираємо,
// у браузері (він не дає прибрати сповіщення, нічого не показавши) — тихо замінюємо на «знято». pub:volt — номер розісланого.
async function voltEvents(env, S) {
  const v = S.volt, id = v ? String(v.id) : "", was = (await kvGet(env, "pub:volt")) || "", now = Date.now(), out = [];
  const web = p => env.DB.prepare("INSERT INTO wpout(sid,payload,at) SELECT id, ?, ? FROM wpush").bind(JSON.stringify({ kind: "volt", q: "", tag: "volt", url: "/", at: now, ...p }), now).run();
  const app = p => env.FCM_SA ? fcmSend(env, "news", { q: "", at: String(now), ...p }, p.title ? "3600s" : "86400s").catch(e => fcmErr(env, String(e && e.message || e))) : null;   // «прибрати» чекає телефон без мережі добу
  if (id !== was) await kvSet(env, "pub:volt", id);
  // чинного немає або вже інше — старі повідомлення видаляємо (щохвилини: якісь могли ще летіти, коли попередження зняли)
  if ((id !== was || !id) && await env.DB.prepare("SELECT 1 FROM voltmsg UNION ALL SELECT 1 FROM outbox WHERE mid=-1 LIMIT 1").first()) {
    await env.DB.batch([env.DB.prepare("DELETE FROM outbox WHERE mid=-1"), env.DB.prepare("INSERT INTO outbox(chat_id,text,at,mid) SELECT chat_id, '', ?, mid FROM voltmsg").bind(now), env.DB.prepare("DELETE FROM voltmsg")]);
    out.push("volt:del");
  }
  if (was && !id) { await web({ quiet: true, title: "ℹ️ Попередження про підвищену напругу знято", body: "" }); await app({ kind: "voltoff" }); out.push("volt:off"); }
  if (id && id !== was && now - v.id < 3600000) {         // давнє (бот щойно запустили) — заднім числом не розсилаємо
    const title = "⚠️ " + v.title;
    await env.DB.prepare("INSERT INTO outbox(chat_id,text,at,mid) SELECT chat_id, ?, ?, -1 FROM pub_users").bind(`⚠️ <b>${esc(v.title)}</b>\n${esc(v.body)}`, now).run();
    await web({ title, body: v.body }); await app({ kind: "volt", title, body: v.body }); out.push("volt:on");
  }
  return out;
}
// 📲 Нова версія застосунку: раз на 30 хв дивимось опис останньої збірки (GitHub); вийшла новіша — push усім застосункам (тема news).
// Сам застосунок показує це, лише якщо його версія старіша.
const APP_LATEST = "https://raw.githubusercontent.com/DesperadoAV/svitlo-widgets/app-build/latest.json";
async function appUpdate(env) {
  const now = Date.now(), chk = +(await kvGet(env, "pub:appchk")) || 0;
  if (now - chk < 1800000) return [];
  await kvSet(env, "pub:appchk", String(now));
  let j = null;
  try { const r = await fetch(APP_LATEST, { cf: { cacheTtl: 60 }, signal: AbortSignal.timeout(8000) }); if (r.ok) j = await r.json(); } catch (e) {}
  if (!j || !(+j.code > 0) || !/^https:\/\//.test(String(j.url || ""))) return [];
  const had = +(await kvGet(env, "pub:appver")) || 0;
  if (+j.code <= had) return [];
  await kvSet(env, "pub:appver", String(+j.code));
  if (!had) return [];                                  // уперше лише запам'ятати
  await fcmSend(env, "news", { kind: "update", q: "", code: String(+j.code), name: String(j.name || ""), url: String(j.url),
    title: "📲 Нова версія застосунку " + String(j.name || ""), body: "Натисніть, щоб завантажити й встановити оновлення.", at: String(now) }, "604800s").catch(e => fcmErr(env, String(e && e.message || e)));
  return ["update:" + j.name];
}

// ------------------------- 🌐 Сповіщення в браузер (Web Push) -------------------------
// Ключі VAPID створюються самі (раз назавжди) і лежать у базі: нічого налаштовувати не треба.
let VAPID = null;
async function vapid(env) {
  if (VAPID) return VAPID;
  let v = null; try { v = JSON.parse(await kvGet(env, "pub:vapid") || "null"); } catch (e) {}
  if (!v) {
    await env.DB.prepare("INSERT OR IGNORE INTO kv(k,v) VALUES('pub:vapid',?)").bind(JSON.stringify(await genVapid())).run();
    v = JSON.parse(await kvGet(env, "pub:vapid"));      // двоє створили одночасно — лишається один ключ
  }
  return VAPID = v;
}
const wpOpts = kind => ({ ttl: kind === "warn" ? 600 : kind === "sched" ? 43200 : kind === "test" ? 300 : 3600, urgency: kind === "sched" ? "normal" : "high" });
async function webEnqueue(env, kind, q, msg) {          // кожному браузеру, підписаному на чергу (і на цей вид)
  const f = kind === "warn" ? " AND warn=1" : kind === "sched" ? " AND sched=1" : " AND ev=1";
  await env.DB.prepare(`INSERT INTO wpout(sid,payload,at) SELECT id, ?, ? FROM wpush WHERE instr(queues, ?) > 0${f}`).bind(JSON.stringify(msg), Date.now(), "," + q + ",").run();
}
async function drainWeb(env, max) {
  const now = Date.now();
  const rows = (await env.DB.prepare("UPDATE wpout SET claim=?, tries=tries+1 WHERE id IN (SELECT id FROM wpout WHERE claim < ? ORDER BY id LIMIT ?) RETURNING id, sid, payload, tries").bind(now, now - 120000, max).all()).results;
  if (!rows.length) return { sent: 0, left: 0 };
  const subs = new Map((await env.DB.prepare("SELECT id, ep, p256dh, auth FROM wpush WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify([...new Set(rows.map(r => r.sid))])).all()).results.map(x => [x.id, x]));
  const keys = await vapid(env), done = [], gone = [], back = [];
  let stop = false, sent = 0;
  for (const r of rows) {
    const s = subs.get(r.sid);
    if (!s) { done.push(r.id); continue; }
    if (stop) { back.push(r.id); continue; }
    let msg; try { msg = JSON.parse(r.payload); } catch (e) { done.push(r.id); continue; }
    const st = await webPush(keys, { endpoint: s.ep, keys: { p256dh: s.p256dh, auth: s.auth } }, msg, wpOpts(msg.kind));
    if (st >= 200 && st < 300) { done.push(r.id); sent++; }
    else if (st === 404 || st === 410 || st === 403) { done.push(r.id); gone.push(s.id); }   // браузер відписався / підписка недійсна
    else if (st === 429) { stop = true; back.push(r.id); }
    else if (r.tries >= 3 || st === 400 || st === 413) { done.push(r.id); await wpErr(env, `${new URL(s.ep).hostname}: ${st || "немає зв'язку"}`); }
    else back.push(r.id);
  }
  const ids = l => l.join(",");
  if (done.length) await env.DB.prepare(`DELETE FROM wpout WHERE id IN (${ids(done)})`).run();
  if (back.length) await env.DB.prepare(`UPDATE wpout SET claim=0 WHERE id IN (${ids(back)})`).run();
  if (gone.length) { const g = ids([...new Set(gone)]); await env.DB.batch([env.DB.prepare(`DELETE FROM wpush WHERE id IN (${g})`), env.DB.prepare(`DELETE FROM wpout WHERE sid IN (${g})`)]); }
  await statAdd(env, "web", sent);
  return { sent, left: back.length, slow: stop };
}
async function wpErr(env, d) {
  let l = []; try { l = JSON.parse(await kvGet(env, "pub:wperr") || "[]"); } catch (e) {}
  l.push({ at: Date.now(), d: String(d).slice(0, 300) });
  await kvSet(env, "pub:wperr", JSON.stringify(l.slice(-10)));
}
// Сайт (інша адреса) звертається сюди з браузера — тому дозволяємо запити з будь-якого сайту (CORS)
const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type", "access-control-max-age": "86400" };
async function webApi(req, env, p) {
  const J = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { ...CORS, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  await init(env);
  if (p === "/wp/key") return J({ key: (await vapid(env)).pub });
  if (req.method !== "POST") return J({ ok: false, error: "потрібен POST" }, 405);
  const b = await req.json().catch(() => ({})), sub = b && b.sub || {}, ep = String(sub.endpoint || b.endpoint || "");
  const row = () => env.DB.prepare("SELECT * FROM wpush WHERE ep=?").bind(ep).first();
  if (p === "/wp/sub") {                                // увімкнути / змінити: черги, зникло/з'явилось, ⏰ за 10 хв, 📅 графік
    if (!validSub(sub)) return J({ ok: false, error: "браузер надіслав незрозумілу підписку" }, 400);
    let S = null; try { S = await snapshot(env); } catch (e) {}
    const qs = [...new Set((Array.isArray(b.queues) ? b.queues : []).map(String))].filter(q => S ? names(S).includes(q) : /^[\w.\-]{1,20}$/.test(q)).slice(0, 40);
    if (!qs.length) { await env.DB.prepare("DELETE FROM wpush WHERE ep=?").bind(ep).run(); return J({ ok: true, queues: [] }); }
    if (!(await row()) && (await env.DB.prepare("SELECT COUNT(*) n FROM wpush").first()).n >= 20000) return J({ ok: false, error: "забагато підписок — спробуйте пізніше" }, 503);
    await env.DB.prepare("INSERT INTO wpush(ep,p256dh,auth,queues,warn,sched,at,ev) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(ep) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, queues=excluded.queues, warn=excluded.warn, sched=excluded.sched, at=excluded.at, ev=excluded.ev")
      .bind(ep, sub.keys.p256dh, sub.keys.auth, "," + qs.join(",") + ",", b.warn === false ? 0 : 1, b.sched === false ? 0 : 1, Date.now(), b.event === false ? 0 : 1).run();
    return J({ ok: true, queues: qs, event: b.event !== false, warn: b.warn !== false, sched: b.sched !== false });
  }
  if (p === "/wp/unsub") { await env.DB.prepare("DELETE FROM wpush WHERE ep=?").bind(ep).run(); return J({ ok: true }); }
  if (p === "/wp/get") { const r = await row(); return J(r ? { ok: true, queues: r.queues.split(",").filter(Boolean), event: !!r.ev, warn: !!r.warn, sched: !!r.sched } : { ok: false }); }
  if (p === "/wp/test") {                               // «Пробне» — одразу на цей браузер, не частіше разу на хвилину
    const r = await row();
    if (!r) return J({ ok: false, error: "спершу увімкніть сповіщення" });
    const k = "wt:" + r.id, last = +(await kvGet(env, k)) || 0, hk = "wt:h:" + Math.floor(Date.now() / 3600000), hn = +(await kvGet(env, hk)) || 0;
    if (Date.now() - last < 60000) return J({ ok: false, error: "зачекайте хвилину" });
    if (hn >= 300) return J({ ok: false, error: "забагато перевірок, спробуйте пізніше" });
    await kvSet(env, k, String(Date.now())); await kvSet(env, hk, String(hn + 1));
    const st = await webPush(await vapid(env), { endpoint: r.ep, keys: { p256dh: r.p256dh, auth: r.auth } },
      { kind: "test", q: "", title: "🧪 Сповіщення працюють", body: "Так приходитиме повідомлення, коли у ваших чергах зникне чи з'явиться світло.", tag: "test", url: "/#notify", at: Date.now() }, wpOpts("test"));
    if (st === 404 || st === 410 || st === 403) { await env.DB.prepare("DELETE FROM wpush WHERE id=?").bind(r.id).run(); return J({ ok: false, gone: true, error: "браузер відкликав дозвіл — увімкніть сповіщення ще раз" }); }
    return J(st >= 200 && st < 300 ? { ok: true } : { ok: false, error: st ? "служба доставки браузера відповіла " + st : "немає зв'язку зі службою доставки" });
  }
  return J({ ok: false, error: "невідомий запит" }, 404);
}

// Firebase Cloud Messaging (застосунок на телефоні): ключ сервісного акаунта — секрет FCM_SA (JSON)
let FCM_TOK = null;
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64uStr = s => b64u(new TextEncoder().encode(s));
async function fcmToken(env, force) {
  const now = Date.now();
  if (!force && FCM_TOK && FCM_TOK.exp > now + 60000) return FCM_TOK.t;
  if (!force) { try { const s = JSON.parse(await kvGet(env, "pub:fcmtok") || "null"); if (s && s.exp > now + 60000) { FCM_TOK = s; return s.t; } } catch (e) {} }
  let sa; try { sa = JSON.parse(env.FCM_SA); } catch (e) { throw new Error("FCM_SA — не JSON (вставте вміст файлу ключа повністю)"); }
  if (!sa.private_key || !sa.client_email || !sa.project_id) throw new Error("у FCM_SA немає private_key / client_email / project_id — це не той файл?");
  const pem = sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const iat = Math.floor(now / 1000), aud = sa.token_uri || "https://oauth2.googleapis.com/token";
  const unsigned = b64uStr(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." + b64uStr(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud, iat, exp: iat + 3600 }));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const r = await fetch(aud, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "grant_type=" + encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer") + "&assertion=" + unsigned + "." + b64u(sig), signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if (!j.access_token) throw new Error("Google не видав доступ: " + (j.error_description || j.error || r.status));
  FCM_TOK = { t: j.access_token, exp: now + (Math.min(+j.expires_in || 3600, 3600) - 120) * 1000 };
  await kvSet(env, "pub:fcmtok", JSON.stringify(FCM_TOK));
  return FCM_TOK.t;
}
async function fcmSend(env, tpc, data, ttl, again, device) {   // tpc — тема; device — замість теми один телефон (пробне)
  const sa = JSON.parse(env.FCM_SA), tok = await fcmToken(env, again);
  const r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" },
    body: JSON.stringify({ message: { ...(device ? { token: device } : { topic: tpc }), data, android: { priority: "HIGH", ttl } } }), signal: AbortSignal.timeout(15000) });
  if (r.status === 401 && !again) return fcmSend(env, tpc, data, ttl, true, device);
  if (!r.ok) { const t = await r.text().catch(() => ""); if (!device) await fcmErr(env, `${tpc}: ${r.status} ${t.slice(0, 200)}`); return device ? t.slice(0, 200) || String(r.status) : false; }
  if (!device) await statAdd(env, "app", 1);
  return true;
}
// «Пробне» в застосунку: справжнє сповіщення через Firebase саме на цей телефон (за його ідентифікатором) — не частіше разу на хвилину
async function pushTest(env, body) {
  const t = String(body && body.token || "");
  if (!/^[\w:.\-]{60,400}$/.test(t)) return { ok: false, error: "немає ідентифікатора телефона" };
  if (!env.FCM_SA) return { ok: false, error: "Firebase на сервері ще не налаштовано" };
  const k = "pt:" + t.slice(-24), last = +(await kvGet(env, k)) || 0, hk = "pt:h:" + Math.floor(Date.now() / 3600000), hn = +(await kvGet(env, hk)) || 0;
  if (Date.now() - last < 60000) return { ok: false, error: "зачекайте хвилину" };
  if (hn >= 200) return { ok: false, error: "забагато перевірок, спробуйте пізніше" };
  await kvSet(env, k, String(Date.now())); await kvSet(env, hk, String(hn + 1));
  const r = await fcmSend(env, "", { kind: "test", q: "", title: "🧪 Сповіщення працюють", body: "Так приходитиме повідомлення, коли у ваших чергах зникне чи з'явиться світло.", at: String(Date.now()) }, "300s", false, t);
  return r === true ? { ok: true } : { ok: false, error: "Firebase: " + r };
}
async function fcmErr(env, d) {
  let l = []; try { l = JSON.parse(await kvGet(env, "pub:fcmerr") || "[]"); } catch (e) {}
  l.push({ at: Date.now(), d: String(d).slice(0, 300) });
  await kvSet(env, "pub:fcmerr", JSON.stringify(l.slice(-10)));
}

// Сторінка відкрита для всіх, тож після вдалого налаштування хвилину показуємо готову відповідь і не смикаємо Telegram
async function setupPage(env, origin) {
  await init(env);
  const c = JSON.parse(await kvGet(env, "pub:setup") || "null");
  if (c && Date.now() - c.at < 60000) return c.t;
  const t = await setup(env, origin);
  if (t.includes("✅ Вебхук") && !t.includes("❌")) await kvSet(env, "pub:setup", JSON.stringify({ at: Date.now(), t }));
  return t;
}
async function setup(env, origin) {
  const out = [];
  if (!env.BOT_TOKEN) return "❌ Немає секрету BOT_TOKEN. Cloudflare → цей воркер → Settings → Variables and Secrets → Add → Secret: BOT_TOKEN = токен від @BotFather.";
  await init(env);
  const me = await tg(env, "getMe", {});
  if (!me.ok) return "❌ Токен не підходить: " + (me.description || "") + "\nПеревірте BOT_TOKEN (копіюйте повністю, разом із двокрапкою).";
  const wh = await tg(env, "setWebhook", { url: `${origin}/tg`, secret_token: await secret(env), allowed_updates: ["message", "callback_query"], drop_pending_updates: false });
  out.push(wh.ok ? `✅ Вебхук встановлено: ${origin}/tg` : "❌ Вебхук: " + wh.description);
  await tg(env, "setMyCommands", { commands: [
    { command: "start", description: "Меню" }, { command: "status", description: "💡 Світло: стан і графік" }, { command: "compare", description: "🗓 Перетини черг" },
    { command: "map", description: "🗺 Мапа і сайт" }, { command: "notify", description: "🔔 Сповіщення" }, { command: "queues", description: "⭐ Мої черги" },
    { command: "help", description: "Як користуватися" }] });
  await tg(env, "setMyDescription", { description: "💡 Світло В Славутичі: чи є світло у вашій черзі, графік відключень, перетини черг і сповіщення. Натисніть «Почати»." });
  await tg(env, "setMyShortDescription", { short_description: "Чи є світло у вашій черзі в Славутичі, графік і сповіщення" });
  out.push(`🤖 Бот: @${me.result.username}`);
  let S = null;
  try { S = await pull(env); await kvSet(env, "pub:snap", JSON.stringify({ at: Date.now(), S })); SNAP = S; SNAP_TS = Date.now(); } catch (e) { out.push("❌ " + (e && e.message || e) + `\nПеревірте: ${MAIN(env)}/api/status має відкриватися (основний бот 4.0.5+, увімкнена публічна сторінка).`); }
  if (S) out.push(`📊 Дані з основного бота (${MAIN(env)}): черг ${S.queues.length}`);
  if (env.FCM_SA) { try { await fcmToken(env, true); out.push(`📲 Firebase: ✅ (проєкт ${JSON.parse(env.FCM_SA).project_id})`); } catch (e) { out.push("📲 Firebase: ❌ " + (e && e.message || e)); } }
  else out.push("📲 Firebase: ще не налаштовано (секрет FCM_SA) — сповіщення лише в Telegram");
  try { out.push(`🌐 Сповіщення в браузері (сайт): ✅ ключ ${(await vapid(env)).pub.slice(0, 12)}…`); } catch (e) { out.push("🌐 Сповіщення в браузері: ❌ " + (e && e.message || e)); }
  out.push("Далі: відкрийте бота в Telegram і натисніть «Почати» — бот попросить обрати черги.");
  return out.join("\n");
}

export default {
  async fetch(req, env, ctx) {
    const u = new URL(req.url), p = u.pathname;
    try {
      if (p === "/tg" && req.method === "POST") {
        await init(env);
        if (req.headers.get("x-telegram-bot-api-secret-token") !== await secret(env)) return new Response("forbidden", { status: 403 });
        const upd = await req.json();
        ctx.waitUntil(onUpdate(env, upd).catch(e => console.error("update", e)));
        return new Response("ok");
      }
      if (p === "/status.json") {
        ctx.waitUntil(appSeen(env, req).catch(() => {}));      // віджет застосунку — для статистики адмінів (лише кількість телефонів і версії)
        const H = { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", "cache-control": "public, max-age=60" };
        try { return new Response(JSON.stringify(statusJson(await snapshot(env))), { headers: H }); }
        catch (e) { return new Response(JSON.stringify({ v: 1, error: String(e && e.message || e) }), { status: 503, headers: { ...H, "cache-control": "no-store" } }); }
      }
      if (p === "/stats.json") {                                     // для адмінів основного бота: лише кількості (без ідентифікаторів людей)
        await init(env);
        return new Response(JSON.stringify(await statsJson(env)), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
      }
      if (p === "/push-test" && req.method === "POST") {
        await init(env);
        const b = await req.json().catch(() => ({}));
        return new Response(JSON.stringify(await pushTest(env, b)), { headers: { "content-type": "application/json; charset=utf-8" } });
      }
      if (p === "/drain" && req.method === "POST") {                 // помічник розсилки (виклик самого себе, щоб розіслати швидше)
        await init(env);
        if (req.headers.get("x-drain") !== await secret(env)) return new Response("forbidden", { status: 403 });
        return new Response(JSON.stringify(u.searchParams.get("w") ? await drainWeb(env, 40) : await drain(env, 40)), { headers: { "content-type": "application/json" } });
      }
      if (p.startsWith("/wp/")) return await webApi(req, env, p);
      if (p === "/setup") return new Response(await setupPage(env, u.origin), { headers: { "content-type": "text/plain; charset=utf-8" } });
      await init(env);
      let sn = null; try { sn = JSON.parse(await kvGet(env, "pub:snap") || "null"); } catch (e) {}
      const st = !sn ? "даних ще не було (вони з'являться після першого звернення)" : (sn.S ? `дані від ${fmtTime(sn.S.now)}, ${fmtDate(sn.S.now)}` : "даних немає") + (sn.err && sn.err.at > (sn.at || 0) ? `\n⚠️ Останнє звернення до основного бота (${fmtTime(sn.err.at)}): ${sn.err.msg}` : "");
      let errs = []; try { errs = JSON.parse(await kvGet(env, "pub:tgerr") || "[]"); } catch (e) {}
      const el = errs.length ? "\n\nОстанні помилки Telegram:\n" + errs.slice().reverse().map(e => `${fmtDate(e.at)} ${fmtTime(e.at)}  ${e.m}: ${e.c} ${e.d}`).join("\n") : "";
      let fe = []; try { fe = JSON.parse(await kvGet(env, "pub:fcmerr") || "[]"); } catch (e) {}
      let we = []; try { we = JSON.parse(await kvGet(env, "pub:wperr") || "[]"); } catch (e) {}
      const ns = await env.DB.prepare("SELECT (SELECT COUNT(DISTINCT chat_id) FROM subs) s, (SELECT COUNT(DISTINCT chat_id) FROM myq) m, (SELECT COUNT(*) FROM outbox) o, (SELECT COUNT(*) FROM pub_users) u, (SELECT COUNT(*) FROM wpush) w, (SELECT COUNT(*) FROM wpout) wo").first();
      const fl = `\nКористувачів: ${ns.u}; обрали свої черги: ${ns.m}; підписаних на сповіщення: ${ns.s}; у черзі на надсилання: ${ns.o}\nFirebase: ${env.FCM_SA ? "налаштовано" : "не налаштовано"}` + (fe.length ? "\nОстанні помилки Firebase:\n" + fe.slice().reverse().map(e => `${fmtDate(e.at)} ${fmtTime(e.at)}  ${e.d}`).join("\n") : "") +
        `\nСповіщення в браузері (сайт): підписано ${ns.w}; у черзі ${ns.wo}` + (we.length ? "\nОстанні помилки браузерних сповіщень:\n" + we.slice().reverse().map(e => `${fmtDate(e.at)} ${fmtTime(e.at)}  ${e.d}`).join("\n") : "");
      return new Response(`💡 Світло В Славутичі — бот для мешканців працює.\nДжерело: ${MAIN(env)}/api/status — ${st}\nДані для застосунку: /status.json\nНалаштування бота: /setup${fl}${el}`, { headers: { "content-type": "text/plain; charset=utf-8" } });
    } catch (e) {
      return new Response("Помилка: " + (e && e.message || e), { status: 500 });
    }
  },
  async scheduled(event, env, ctx) {
    if (!env.BOT_TOKEN) return;
    ctx.waitUntil(tick(env).catch(e => console.error("tick", e)));
  },
};
