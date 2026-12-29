// Меню бота для мешканців: чотири розділи (💡 Світло, 🗓 Перетини, 🗺 Мапа, 🔔 Сповіщення) і «⭐ Мої черги» — один вибір на все.
// Натискає ВСІ кнопки в чотирьох станах людини; перевіряє, що старі кнопки, команди й слова працюють.
// Telegram і основний бот — підставні. Запуск: node bot/test/menu_test.mjs
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, existsSync } from 'node:fs';
let NOW = Date.parse("2026-11-17T15:30:00+02:00"); Date.now = () => NOW;
const { default: bot } = await import(new URL('../worker.js', import.meta.url));
const db = new DatabaseSync(':memory:');
const stmt = sql => { let a = []; const o = { bind: (...x) => { a = x; return o; }, async run() { return { meta: { changes: Number(db.prepare(sql).run(...a).changes) } }; }, async first() { return db.prepare(sql).get(...a) ?? null; }, async all() { return { results: db.prepare(sql).all(...a) }; }, _raw() { const s = db.prepare(sql); return /^\s*SELECT/i.test(sql) ? { results: s.all(...a) } : (s.run(...a), { results: [] }); } }; return o; };
const DB = { prepare: stmt, async batch(l) { return l.map(s => s._raw()); } };
const FAKE = { v: 1, today: "17.11.2026", tomorrow: "18.11.2026", kyiv_offset_min: 120, map: "https://map.test/", site: "https://site.test/", queues: [
  { name: "1.1", state: "on", since: NOW - 5 * 3600000, today: [["16:00", "20:00"]], tomorrow: null },
  { name: "3.2", state: "on", since: NOW - 7200000, today: [["08:00", "14:00"], ["20:00", "24:00"]], tomorrow: [["00:00", "04:00"]] },
  { name: "4.1", state: "unknown", since: null, today: null, tomorrow: null },
  { name: "6.1", state: "off", since: NOW - 3 * 3600000, today: [["12:00", "18:00"]], tomorrow: [] }] };
const Q = n => FAKE.queues.find(q => q.name === n), log = []; let FAIL = null;
globalThis.fetch = async (u, o = {}) => { u = String(u);
  if (u === "https://main.test/api/status") return new Response(JSON.stringify({ ...FAKE, now: NOW }));
  if (u.includes("api.telegram.org/botPUB")) { const m = u.split("/").pop(), b = JSON.parse(o.body); log.push({ m, b }); if (FAIL && FAIL.test(m)) return new Response(JSON.stringify({ ok: false, error_code: 400, description: "x" })); return new Response(JSON.stringify({ ok: true, result: { message_id: 1, username: "x" } })); }
  throw new Error("тест не має ходити в інтернет: " + u); };
const env = { DB, BOT_TOKEN: "PUB:abc", MAIN_URL: "https://main.test" }, errs = [];
const chk = (n, c, x = "") => { console.log((c ? "✅" : "❌") + " " + n + (x !== "" && !c ? " | " + String(x).slice(0, 400) : "")); if (!c) errs.push(n); };
let W = []; const call = async (p, i = {}) => { const r = await bot.fetch(new Request("https://pub.test" + p, i), env, { waitUntil: x => W.push(x) }); await Promise.all(W); W = []; return r; };
await call("/setup"); const SEC = log.find(x => x.m === "setWebhook").b.secret_token;
const upd = async u => { NOW += 1500; const n = log.length; await call("/tg", { method: "POST", headers: { "x-telegram-bot-api-secret-token": SEC }, body: JSON.stringify({ update_id: Math.random(), ...u }) }); return log.slice(n); };
const msg = (c, text) => upd({ message: { chat: { id: c, type: "private" }, from: { id: c }, text } });
const press = (c, data) => upd({ callback_query: { id: "cb", from: { id: c }, data, message: { chat: { id: c, type: "private" }, message_id: 7 } } });
const cron = async () => { NOW += 60000; const n = log.length, P = []; await bot.scheduled({}, env, { waitUntil: p => P.push(p) }); await Promise.all(P); return log.slice(n).filter(x => x.m === "sendMessage"); };
const kb = x => x && x.b.reply_markup && x.b.reply_markup.inline_keyboard ? x.b.reply_markup.inline_keyboard.flat() : [];
const lst = (t, c) => db.prepare(`SELECT queue FROM ${t} WHERE chat_id=? ORDER BY queue`).all(c).map(r => r.queue).join();
const pref = (c, k) => (db.prepare("SELECT v FROM pref WHERE chat_id=? AND k=?").get(c, k) || {}).v ?? null;
const put = (c, mine, subs, p = {}) => { for (const t of ["myq", "subs", "pref", "notif"]) db.prepare(`DELETE FROM ${t} WHERE chat_id=?`).run(c);
  for (const q of mine) db.prepare("INSERT INTO myq VALUES(?,?)").run(c, q); for (const q of subs) db.prepare("INSERT INTO subs VALUES(?,?)").run(c, q);
  for (const [k, v] of Object.entries({ ui: "3", ...p })) db.prepare("INSERT INTO pref VALUES(?,?,?)").run(c, k, v); };
const text = L => (L.filter(x => /sendMessage|editMessageText/.test(x.m)).pop() || { b: { text: "" } }).b.text;
const SHOW = /sendMessage|editMessageText|sendPhoto|editMessageMedia/, body = x => x.b.text ?? x.b.caption ?? x.b.media.caption;
const okHtml = t => t.length <= 4096 && ["b", "i"].every(g => t.split(`<${g}>`).length === t.split(`</${g}>`).length);

// 1. усі кнопки в усіх станах людини
const STATES = { "ще нічого не обрано": [[], []], "черги є, сповіщень немає": [["3.2", "6.1"], []], "сповіщення про мої черги": [["3.2", "6.1"], ["3.2", "6.1"]], "сповіщення про інші черги": [["3.2"], ["4.1"]] };
const BOTTOM = ["💡 Світло", "🗓 Перетини", "🗺 Мапа", "🔔 Сповіщення"], seen = new Set(), urls = new Set(), bad = [];
for (const [nm, [mine, subs]] of Object.entries(STATES)) {
  const todo = [], here = new Set(), take = (L, from) => { const v = L.filter(x => SHOW.test(x.m)).pop(); if (from === "hx" && L.some(x => x.m === "deleteMessage")) return;
    if (!v || !okHtml(body(v))) return bad.push(nm + ": " + from + " — немає відповіді або ламана розмітка");
    for (const k of kb(v)) { if (k.url) urls.add(k.url); else if (!here.has(k.callback_data)) { here.add(k.callback_data); seen.add(k.callback_data); todo.push(k.callback_data); } } };
  for (const t of BOTTOM) { put(1, mine, subs); take(await msg(1, t), t); }
  while (todo.length) { const d = todo.shift(); put(1, mine, subs); const L = await press(1, d), a = L.filter(x => x.m === "answerCallbackQuery");
    if (a.length !== 1) bad.push(`${nm}: ${d} — відповідей на натискання ${a.length}`);
    if (!(a[0] && a[0].b.show_alert && !L.some(x => x.m === "editMessageText"))) take(L, d); }
}
chk(`натиснуто всі кнопки (${seen.size} різних) — кожна відповідає`, !bad.length, bad.join("; "));
const src = readFileSync(new URL('../worker.js', import.meta.url), "utf8"), inCode = [...new Set([...src.matchAll(/callback_data: "([a-z]+(?::[a-z0-9])?)"/g)].map(m => m[1]))], pre = [...src.matchAll(/grid\(S, \w+, "(\w+:)"\)/g)].map(m => m[1]);
chk("кожна кнопка з коду досяжна з чотирьох розділів", inCode.length > 12 && inCode.every(d => seen.has(d)) && pre.length === 3 && pre.every(p => [...seen].some(d => d.startsWith(p))), inCode.filter(d => !seen.has(d)).join() + " / " + pre.join());
chk("мапа й сайт — за посиланнями", urls.has("https://map.test/") && urls.has("https://site.test/"), [...urls].join());

// 1а. підказки з малюнками
{ const IDS = ["menu", "light", "over", "map", "bell"], H = []; for (const k of IDS) H.push((await press(1, "h:" + k)).find(x => x.m === "sendPhoto"));
  const file = x => String(x && x.b.photo).match(/\/main\/(bot\/hints\/\w+\.png)/)?.[1];
  chk("підказки: у кожної є картинка в репозиторії й пояснення до 1024 знаків", H.every(x => x && existsSync(new URL("../../" + file(x), import.meta.url)) && x.b.caption.length > 60 && x.b.caption.length < 1024 && okHtml(x.b.caption)), H.map(x => file(x)).join());
  const g = await press(1, "hg:map"); chk("…◀️ ▶️ гортають те саме повідомлення, по колу", g.some(x => x.m === "editMessageMedia" && x.b.message_id === 7) && !g.some(x => x.m === "sendPhoto") && kb(H[4])[2].callback_data === "hg:menu" && kb(H[0])[0].callback_data === "hg:bell");
  const l = await msg(1, "/help"); chk("…/help: довідка з кнопками меню і підказка", l.some(x => x.m === "sendMessage" && x.b.reply_markup.keyboard) && l.some(x => x.m === "sendPhoto"));
  FAIL = /sendPhoto|editMessageMedia/; const z = await press(1, "hg:bell"); FAIL = null; chk("…картинка не дійшла — той самий текст", z.some(x => x.m === "sendMessage" && /За 10 хвилин/.test(x.b.text)));
  chk("…невідома підказка — лише відповідь на натискання", (await press(1, "h:toString")).every(x => x.m === "answerCallbackQuery")); }

// 2. старе працює: кнопки з давніх повідомлень, кнопки внизу екрана, команди
const old = { st: "💡 <b>Світло", r: "💡 <b>Світло", "e:3.2": "💡 <b>Світло", "g:0": "📅 <b>Сьогодні", "g:1": "📅 <b>Завтра", q: "⭐ <b>Мої черги", "qq:1.1": "⭐ <b>Мої черги", qd: "💡 <b>Світло", x: "🗓 <b>Перетини", "xq:1.1": "🗓 <b>Перетини", "xr:0": "Перетини на сьогодні", "xr:1": "Перетини на завтра", n: "🔔 <b>Сповіщення", na: "🔔 <b>Сповіщення", "nq:1.1": "Черги для сповіщень", nw: "🔔 <b>Сповіщення", ns: "🔔 <b>Сповіщення", nd: "🔔 <b>Сповіщення" };
let miss = []; for (const [d, t] of Object.entries(old)) { put(1, ["3.2", "6.1"], ["3.2", "6.1"]); if (!text(await press(1, d)).includes(t)) miss.push(d); }
chk(`старі кнопки в чаті (${Object.keys(old).length}) працюють`, !miss.length, miss.join());
const words = { "💡 Стан": "💡 <b>Світло", "📅 Графік": "💡 <b>Світло", "🗓 Перетини": "🗓 <b>Перетини", "🔔 Сповіщення": "🔔 <b>Сповіщення", "⚙️ Мої черги": "⭐ <b>Мої черги", "/start": "💡 <b>Світло", "/status": "💡 <b>Світло", "/schedule": "📅 <b>Завтра", "/compare": "🗓 <b>Перетини", "/map": "🗺 <b>Мапа", "/notify": "🔔 <b>Сповіщення", "/queues": "⭐ <b>Мої черги", "/help": "Кнопки внизу", "графік на завтра": "📅 <b>Завтра", "допоможіть": "Кнопки внизу" };
miss = []; for (const [w, t] of Object.entries(words)) { put(1, ["3.2", "6.1"], []); if (!text(await msg(1, w)).includes(t)) miss.push(w); }
chk(`старі кнопки внизу, команди й слова (${Object.keys(words).length}) працюють`, !miss.length, miss.join());

// 3. нові кнопки внизу екрана: хто користувався ботом раніше — отримує їх один раз, вибір не змінюється
put(2, ["3.2"], ["4.1"], { ui: "2", s: "0" }); db.prepare("INSERT INTO pub_users VALUES(2,1,1,5)").run();
let L = await msg(2, "💡 Стан"), S = L.filter(x => x.m === "sendMessage");
chk("давній користувач: «Меню стало простішим» з новими кнопками, потім відповідь; нічого не відкріплює", S.length === 2 && S[0].b.text.includes("Меню стало простішим") && S[0].b.reply_markup.keyboard.flat().map(k => k.text).join() === BOTTOM.join() && S[1].b.text.startsWith("💡 <b>Світло") && !L.some(x => /pin/i.test(x.m)), L.map(x => x.m).join());
L = await msg(2, "💡 Світло"); chk("…вдруге — лише відповідь; черги й сповіщення ті самі", L.filter(x => x.m === "sendMessage").length === 1 && lst("myq", 2) === "3.2" && lst("subs", 2) === "4.1" && pref(2, "s") === "0");

// 4. «Мої черги» — один вибір на все
put(3, ["3.2"], ["3.2"]); await press(3, "qq:6.1");
chk("додав чергу до «Моїх» — сповіщення й перетини теж про неї", lst("subs", 3) === "3.2,6.1" && text(await msg(3, "🗓 Перетини")).includes("Перетини: 3.2 і 6.1") && text(await msg(3, "🔔 Сповіщення")).includes("Пишу про мої черги: <b>3.2 і 6.1</b>"), lst("subs", 3));
put(3, ["3.2"], ["3.2"]); await press(3, "qq:3.2"); const mid = lst("subs", 3); await press(3, "qq:6.1");
chk("замінив єдину чергу (зняв, потім позначив іншу) — сповіщення не зникли й перейшли на нову", mid === "3.2" && lst("subs", 3) === "6.1", mid + " → " + lst("subs", 3));
put(3, ["3.2"], ["4.1"]); await press(3, "qq:6.1");
chk("сповіщення про інші черги — вибір «Моїх» їх не чіпає, і це видно", lst("subs", 3) === "4.1" && text(await press(3, "q")).includes("Сповіщення — про інші черги: 4.1"), lst("subs", 3));
await press(3, "qq:3.2"); await press(3, "qq:6.1"); await press(3, "qq:4.1"); await press(3, "qq:1.1");
chk("…навіть якщо «Мої» дорогою збіглися з ними", lst("myq", 3) === "1.1,4.1" && lst("subs", 3) === "4.1", lst("subs", 3));
await press(3, "nm"); chk("«Як мої черги» — знову разом", lst("subs", 3) === "1.1,4.1"); await press(3, "qq:4.1"); chk("…і далі змінюються разом", lst("subs", 3) === "1.1", lst("subs", 3));
put(3, ["3.2"], []); await press(3, "qq:6.1"); chk("сповіщень не було — вибір черг їх не вмикає", lst("subs", 3) === "");
put(3, ["3.2"], ["4.1"]); await press(3, "na"); chk("давня кнопка «Увімкнути для черги…» додає до окремо вибраних", lst("subs", 3) === "3.2,4.1", lst("subs", 3));
put(3, ["3.2", "6.1"], [], { x: "3.2,6.1" }); await press(3, "qq:1.1"); chk("перетини були про мої черги — теж ідуть слідом", pref(3, "x") === null);
put(3, ["3.2", "6.1"], [], { x: "1.1,4.1" }); await press(3, "qq:1.1"); chk("…а окремо вибрані для перетинів лишаються", pref(3, "x") === "1.1,4.1");

put(6, [], []); await press(6, "nq:3.2"); await press(6, "nq:6.1");
chk("новачок почав зі сповіщень і позначив дві черги — обидві стають і «Моїми»", text(await press(6, "n")).includes("Пишу про мої черги: <b>3.2 і 6.1</b>") && lst("myq", 6) === "3.2,6.1", lst("myq", 6)); put(6, [], []);

// 5. три перемикачі сповіщень
put(4, ["3.2", "6.1"], []); L = await press(4, "nt:w");
chk("сповіщень не було, натиснув «за 10 хв» — увімкнено лише це, для моїх черг", lst("subs", 4) === "3.2,6.1" && kb(L.find(x => x.m === "editMessageText")).map(k => k.text[0]).join("").startsWith("▫✅▫"), JSON.stringify(kb(L.find(x => x.m === "editMessageText"))));
L = await press(4, "nt:w"); chk("вимкнув останнє — сповіщень немає; «Увімкнути всі» вмикає всі три", lst("subs", 4) === "" && kb(L.find(x => x.m === "editMessageText")).some(k => k.callback_data === "na"));
L = await press(4, "na"); chk("…усі три ✅", kb(L.find(x => x.m === "editMessageText")).filter(k => k.text.startsWith("✅")).length === 3);
put(4, ["3.2"], []); await press(4, "nw"); chk("давній перемикач, коли сповіщень немає, нічого не вмикає", lst("subs", 4) === "");
put(4, ["3.2"], ["3.2"]); put(5, ["3.2"], ["3.2"]); put(1, [], []); put(2, [], []); put(3, [], []); await press(4, "nt:e"); await cron();
Object.assign(Q("3.2"), { state: "off", since: NOW }); let T = await cron();
chk("«Світло зникло або з'явилось» вимкнено — про це не пише; іншій людині — пише", T.length === 1 && T[0].b.chat_id === 5 && T[0].b.text.includes("світло зникло"), T.map(x => x.b.chat_id + x.b.text).join());
Object.assign(Q("3.2"), { state: "on", since: NOW }); await cron(); NOW = Date.parse("2026-11-17T19:49:30+02:00"); T = await cron();
chk("…а «за 10 хв» приходить обом", T.filter(x => x.b.text.startsWith("⏰")).map(x => x.b.chat_id).sort().join() === "4,5", T.map(x => x.b.chat_id + x.b.text).join());
Q("3.2").tomorrow = [["10:00", "14:00"]]; await cron(); await cron(); T = await cron();
chk("…і графік — обом", T.map(x => x.b.chat_id).sort().join() === "4,5" && T[0].b.text.includes("10:00 – 14:00"), T.map(x => x.b.text).join());

// 6. інші черги й великі графіки
put(1, ["3.2"], []); const o = text(await press(1, "o")); chk("«Інші черги» — усі, крім моїх", ["1.1", "4.1", "6.1"].every(n => o.includes(`Черга ${n} — `)) && !o.includes("Черга 3.2 — ") && lst("myq", 1) === "3.2");
put(1, FAKE.queues.map(q => q.name), []); chk("мої — всі черги: кнопки «Інші черги» немає", !kb((await msg(1, "💡 Світло")).pop()).some(k => k.callback_data === "o"));
for (let i = 0; i < 12; i++) FAKE.queues.push({ name: "9." + i, state: "on", since: NOW, today: Array.from({ length: 12 }, (_, h) => [`${String(h * 2).padStart(2, "0")}:00`, `${String(h * 2).padStart(2, "0")}:30`]), tomorrow: null, ops: { today: [["01:00", "02:00", "ремонтні <роботи>"]], tomorrow: [] } });
NOW += 120000; put(1, FAKE.queues.map(q => q.name), []);
const big = []; for (const t of ["💡 Світло", "🗓 Перетини"]) big.push(text(await msg(1, t))); for (const d of ["xr:0", "xr:1"]) big.push(text(await press(1, d)));
chk("16 черг по 12 відключень — кожна відповідь вміщається в повідомлення, розмітка ціла", big.every(t => t.length > 100 && okHtml(t)) && big[0].endsWith("…"), big.map(t => t.length).join());

console.log(errs.length ? "\n❌ ПРОВАЛЕНО: " + errs.join("; ") : "\nУСЕ ПРОЙДЕНО");
if (errs.length) process.exit(1);
