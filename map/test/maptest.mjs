// Мапа: повідомлення зверху можна згорнути; меню, вікна й віконця маркерів — над ним. Усе локально (Google, тайли й Leaflet — підставні).
import { createRequire } from 'node:module'; import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const HTML = fs.readFileSync(process.argv[2] || new URL('../index.html', import.meta.url), 'utf8');
const LD = process.env.LEAFLET_DIR || createRequire(import.meta.url).resolve('leaflet/dist/leaflet.js').replace(/leaflet\.js$/, '');
const LJS = fs.readFileSync(LD + '/leaflet.js'), LCSS = fs.readFileSync(LD + '/leaflet.css');
const OUT = process.env.SHOTS || new URL('./out/', import.meta.url).pathname; fs.mkdirSync(OUT, { recursive: true });
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
let MSG = 'Увага! Сьогодні з 14:00 до 18:00 планові роботи на підстанції.\nЧерги 3.1 і 3.2 — без світла.\nСлідкуйте за новинами в каналах.';
const csvq = (rows) => rows.map(r => r.map(x => '"' + String(x).replace(/"/g, '""') + '"').join(',')).join('\n');
function mainCsv(){ const r = []; for (let i = 0; i < 25; i++) r.push(['', '', '', '']); ['1.1','2.1','3.1','3.2','4.1','6.1'].forEach((q, i) => r[i + 1] = [q, '', 'Світло є', '']); r[9] = ['', '', '', MSG]; if (EXT) r.push(['source', 'mediadim'], ['ext_gid', '1689382151'], ['ext_updated', new Date(EXT.at).toISOString()]); return csvq(r); }
const qCsv = (st, at = '22.11.2026 09:00') => csvq([['h'], ['h'], ['', 'вул. Тестова 1', '', '51.5229', '30.7598', st, '', '', at]]);
// Дані чужої мапи mediadim: at — остання синхронізація, st — що вона каже про всі будинки, q — [стан, коли змінився] у таблицях черг
let EXT = null;
const kt = ms => new Date(ms).toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv' }).replace(',', '');
const extCsv = () => csvq([['Черга', 'Адреса', 'Світло', 'Оновлено'], ...['1.1', '2.1', '3.1', '3.2', '4.1', '6.1'].map(q => [q, 'вул. Тестова 1', EXT.st, '19.12.2026 08:00:00'])]);
// Київська дата сьогодні/завтра (грудень: UTC+2) — щоб підставні дані бота були «сьогоднішні»
const kd = add => { const k = new Date(Date.now() + 120 * 60000 + add * 86400000); return [k.getUTCDate(), k.getUTCMonth() + 1].map(n => String(n).padStart(2, '0')).join('.') + '.' + k.getUTCFullYear(); };
let HOUSES = null, STATUS_OK = true, stHits = 0;
const STATUS = { v: 1, now: Date.now(), today: kd(0), tomorrow: kd(1), kyiv_offset_min: 120, queues: [
  { name: '1.1', state: 'on', today: [], tomorrow: [['06:00', '10:00']], ops: { today: [], tomorrow: [['04:20', '06:20', 'оперативні перемикання']] } },
  { name: '2.1', state: 'on', today: [], tomorrow: [] },
  { name: '3.1', state: 'off', today: [['00:00', '24:00']], tomorrow: [['00:00', '02:00']] },
  { name: '3.2', state: 'off', today: [], tomorrow: [], ops: { today: [['00:00', '24:00', 'аварійне <b>відключення</b>']], tomorrow: [] } },
  { name: '4.1', state: 'unknown', today: [['00:00', '24:00']], tomorrow: null },
  { name: '6.1', state: 'on', today: [], tomorrow: null } ] };
const errs = []; const chk = (n, c, x = '') => { console.log((c ? '✅' : '❌') + ' ' + n + (x !== '' ? ' | ' + String(x).slice(0, 200) : '')); if (!c) errs.push(n); };
const b = await chromium.launch(); const C = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'uk-UA' });
await C.route('**/*', r => { const u = r.request().url();
  if (u.startsWith('https://map.test/')) return r.fulfill({ contentType: 'text/html; charset=utf-8', body: HTML });
  if (u.includes('leaflet.js')) return r.fulfill({ contentType: 'application/javascript', body: LJS });
  if (u.includes('leaflet.css')) return r.fulfill({ contentType: 'text/css', body: LCSS });
  if (u.includes('docs.google.com')) return r.fulfill({ contentType: 'text/csv; charset=utf-8', body: /gid=1910800617/.test(u) ? mainCsv() : EXT ? (/gid=1689382151/.test(u) ? extCsv() : qCsv(EXT.q[0], kt(EXT.q[1]))) : HOUSES && /gid=0&/.test(u) ? HOUSES : qCsv(/gid=774761347/.test(u) ? 'n' : 'y') });
  if (/\.(png|jpg)|icons8|postimg|tile\.openstreetmap/.test(u)) return r.fulfill({ contentType: 'image/png', body: PNG });
  if (u.includes('svitlo-public') && u.includes('status.json')) { stHits++; return STATUS_OK ? r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(STATUS) }) : r.abort(); }
  return r.abort(); });
const pg = await C.newPage(), perr = []; pg.on('pageerror', e => perr.push(String(e)));
const shot = n => pg.screenshot({ path: OUT + n + '.png' });
await pg.goto('https://map.test/'); await pg.waitForSelector('#top-alert.show', { timeout: 15000 });
const st = () => pg.evaluate(() => { const a = document.getElementById('top-alert'), r = a.getBoundingClientRect(); return { cls: a.className, h: Math.round(r.height), l: Math.round(r.left), w: Math.round(r.width), vis: getComputedStyle(a).visibility, btn: document.getElementById('alert-btn').textContent }; });
let s = await st();
const bar = await pg.evaluate(() => Math.round(document.querySelector('.bar').getBoundingClientRect().top - document.getElementById('top-alert').getBoundingClientRect().bottom));
chk('повідомлення показано розгорнутим, не закриває кнопки внизу', s.cls === 'show' && s.l >= 0 && s.l + s.w <= 390 && bar > 0 && s.h > 60, JSON.stringify(s) + ' до кнопок ' + bar);
await pg.waitForFunction(() => document.querySelectorAll(".leaflet-marker-icon .lamp").length === 6, null, { timeout: 10000 });
const win = await pg.evaluate(() => [...document.querySelectorAll('.leaflet-marker-icon .lamp')].map(e => e.classList.contains('on')));
chk('лампочки на мапі: «y» — світиться, «n» — темна', win.filter(x => x).length === 5 && win.filter(x => !x).length === 1, JSON.stringify(win));
chk('…текст повністю', (await pg.$eval('#alert-text', e => e.innerText)) === MSG);
await shot('m1_rozgornute');
await pg.click('#alert-btn'); s = await st();
chk('▲ — згорнулось у маленьку плашку «📢 Повідомлення ▼»', s.cls.includes('min') && s.h < 45 && s.btn === '▼' && (await pg.$eval('#top-alert', e => e.innerText)).includes('📢 Повідомлення'), JSON.stringify(s));
await shot('m2_zhornute');
await pg.reload(); await pg.waitForSelector('#top-alert.show'); s = await st();
chk('після перезавантаження — так само згорнуте (той самий текст)', s.cls.includes('min'), JSON.stringify(s));
MSG = 'Нове повідомлення: графік змінено.';
await pg.evaluate(() => updateData()); await pg.waitForFunction(() => document.getElementById('alert-text').innerText.startsWith('Нове'), null, { timeout: 10000 }); s = await st();
chk('нове повідомлення — знову розгорнуте, щоб люди його побачили', !s.cls.includes('min') && s.btn === '▲', JSON.stringify(s));
await pg.click('#alert-btn'); await pg.click('#top-alert #alert-mini'); s = await st();
chk('натиснути на згорнуту плашку — розгортається', !s.cls.includes('min'), JSON.stringify(s));
MSG = 'Увага! Сьогодні з 14:00 до 18:00 планові роботи на підстанції.\nЧерги 3.1 і 3.2 — без світла.\nСлідкуйте за новинами в каналах.';
await pg.evaluate(() => updateData()); await pg.waitForFunction(() => document.getElementById('alert-text').innerText.startsWith('Увага'), null, { timeout: 10000 });
// меню шарів — над повідомленням
chk('поки «Черги» не відкривали — до бота мапа не зверталась', stHits === 0, stHits);
await pg.click('.side-btn'); await pg.waitForTimeout(200);
const top1 = await pg.evaluate(() => { const a = document.getElementById('top-alert').getBoundingClientRect(), m = document.getElementById('qMenu').getBoundingClientRect(); const x = Math.max(a.left, m.left) + 10, y = Math.max(a.top, m.top) + 10; const e = document.elementFromPoint(x, y); return { menu: !!e.closest('#qMenu'), x, y }; });
chk('меню черг відкрите — воно над повідомленням', top1.menu, JSON.stringify(top1));
await shot('m3_menu');
await pg.click('.side-btn');
// вікно «і» — над повідомленням
await pg.click('.info-btn'); await pg.waitForTimeout(200);
const top2 = await pg.evaluate(() => { const a = document.getElementById('top-alert').getBoundingClientRect(); const e = document.elementFromPoint(a.left + a.width / 2, a.top + a.height / 2); return !e.closest('#top-alert'); });
chk('вікно інформації «і» — над повідомленням', top2);
await pg.evaluate(() => toggleModal('infoModal'));
// віконце маркера біля верху — повідомлення ховається, поки віконце відкрите
await pg.evaluate(() => { window.__m = L.marker(map.containerPointToLatLng([195, 210])).addTo(map).bindPopup('<b>вул. Тестова 1</b><br><i>під’їзд 2</i><br>💡 Світло є<br><small>Оновлено: 09:00</small>'); window.__m.openPopup(); });
await pg.waitForTimeout(600); s = await st();
const ov = await pg.evaluate(() => { const a = document.getElementById('top-alert').getBoundingClientRect(), p = document.querySelector('.leaflet-popup').getBoundingClientRect(); return { a: [a.top, a.bottom].map(Math.round), p: [p.top, p.bottom].map(Math.round), over: p.top < a.bottom }; });
chk('відкрите віконце маркера не закрите повідомленням (' + (ov.over ? 'перекривались — повідомлення сховалось' : 'не перекриваються') + ')', ov.over ? s.vis === 'hidden' : s.vis === 'visible', JSON.stringify(ov) + ' ' + s.vis);
await shot('m4_popup');
await pg.evaluate(() => map.closePopup()); await pg.waitForTimeout(300); s = await st();
chk('віконце закрили — повідомлення знову видно', s.vis === 'visible', JSON.stringify(s));
// згорнуте + віконце: мапа зсувається, щоб віконце було під плашкою
await pg.click('#alert-btn'); await pg.evaluate(() => window.__m.openPopup()); await pg.waitForTimeout(700); s = await st();
const ov2 = await pg.evaluate(() => { const a = document.getElementById('top-alert').getBoundingClientRect(), p = document.querySelector('.leaflet-popup').getBoundingClientRect(); return { a: Math.round(a.bottom), p: Math.round(p.top) }; });
chk('згорнута плашка і віконце маркера — обидва видно, віконце нижче плашки', ov2.p >= ov2.a && s.vis === 'visible', JSON.stringify(ov2) + ' ' + s.vis);
await shot('m5_popup_zhornute');
await pg.evaluate(() => { map.closePopup(); window.__m.remove(); });
// ⚙ Налаштування: вигляд будинків — лампочки (типово) або краплі, як було раніше
const look = () => pg.evaluate(() => ({ lamps: document.querySelectorAll('.leaflet-marker-icon .lamp').length, pins: [...document.querySelectorAll('img.leaflet-marker-icon')].map(i => (i.src.match(/marker-icon-2x-(\w+)\.png/) || [])[1]).filter(Boolean).sort(), shadows: document.querySelectorAll('img.leaflet-marker-shadow').length, sel: document.querySelector('input[name="look"]:checked')?.value, body: document.body.className, saved: localStorage.getItem('svitlo-map-look') }));
let L1 = await look();
chk('типово — лампочки, у Налаштуваннях вибрано «Лампочки»', L1.lamps === 6 && L1.pins.length === 0 && L1.sel === 'lamp' && !L1.body.includes('drops') && L1.saved === null, JSON.stringify(L1));
const bar6 = await pg.evaluate(() => [...document.querySelectorAll('.bar .ui-btn')].map(b => { const r = b.getBoundingClientRect(); return b.getAttribute('aria-label') + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + (b.innerText.trim() ? ' з текстом' : ''); }));
chk('унизу 6 однакових кнопок зі значками, без підписів: ⚙, Черги, Графік, Довідка, +, −', bar6.length === 6 && bar6.every(x => / 44x44$/.test(x)) && /^Налаштування/.test(bar6[0]) && /^Черги/.test(bar6[1]) && /^Наблизити/.test(bar6[4]) && /^Віддалити/.test(bar6[5]) , JSON.stringify(bar6));
await pg.click('.set-btn'); await pg.waitForSelector('#setModal', { state: 'visible' });
await shot('m6_nalashtuvannia');
await pg.click('.look-opt:has(input[value="drop"])'); await pg.waitForTimeout(300);
L1 = await look();
chk('вибрали «Краплі» — на мапі краплі: кольорові, де світло є, сіра — де немає (черга 3.1)', L1.lamps === 0 && JSON.stringify(L1.pins) === JSON.stringify(['blue', 'gold', 'green', 'grey', 'orange', 'red']) && L1.shadows === 6 && L1.sel === 'drop' && L1.saved === 'drop', JSON.stringify(L1));
const sz = () => pg.evaluate(() => [...document.querySelectorAll('img.leaflet-marker-icon')].map(i => i.offsetWidth + 'x' + i.offsetHeight)[0]);
chk('…розмір як раніше: на масштабі 15 — 14x24', (await sz()) === '14x24', await sz());
await pg.evaluate(() => toggleModal('setModal'));
await shot('m7_krapli');
await pg.evaluate(() => map.setZoom(16, { animate: false })); await pg.waitForTimeout(300);
chk('…наблизили — краплі більші (19x32), як раніше', (await sz()) === '19x32', await sz());
await pg.evaluate(() => map.setZoom(15, { animate: false })); await pg.waitForTimeout(300);
await pg.reload(); await pg.waitForFunction(() => document.querySelectorAll('img.leaflet-marker-icon').length === 6, null, { timeout: 10000 });
L1 = await look();
chk('після перезавантаження — так само краплі (вибір запам\'ятовується)', L1.lamps === 0 && L1.pins.length === 6 && L1.sel === 'drop', JSON.stringify(L1));
await pg.evaluate(() => { const m = Object.values(queueMarkers['3.1'])[0]; m.openPopup(); }); await pg.waitForTimeout(400);
const pop = await pg.evaluate(() => { const p = document.querySelector('.leaflet-popup-content'); const pin = p.querySelector('.pin'), lamp = p.querySelector('.lamp'); return { pin: pin && getComputedStyle(pin).display !== 'none' && /grey/.test(getComputedStyle(pin).backgroundImage), lamp: lamp && getComputedStyle(lamp).display, txt: p.innerText }; });
chk('віконце будинку — сіра крапля і «Світла немає» (лампочки немає)', pop.pin && pop.lamp === 'none' && /Світла немає/.test(pop.txt), JSON.stringify(pop));
await shot('m8_krapli_viconce');
await pg.evaluate(() => map.closePopup());
await pg.click('.info-btn'); await pg.waitForTimeout(200);
const help = await pg.evaluate(() => document.getElementById('page-main').innerText);
chk('Довідка пояснює краплі, а не лампочки', /Кольорова крапля/.test(help) && /Сіра крапля/.test(help) && !/лампочка/i.test(help), help);
await shot('m9_dovidka_krapli');
await pg.evaluate(() => toggleModal('infoModal'));
await pg.click('.set-btn'); await pg.click('.look-opt:has(input[value="lamp"])'); await pg.waitForTimeout(300);
L1 = await look();
chk('назад «Лампочки» — знову лампочки, як типово', L1.lamps === 6 && L1.pins.length === 0 && L1.shadows === 0 && L1.sel === 'lamp' && L1.saved === null && !L1.body.includes('drops'), JSON.stringify(L1));
// ⚙ Налаштування → «Черги на мапі»: показати / сховати чергу (у «Будинках» кнопок «Сховати» більше немає)
const qs = () => pg.evaluate(() => ({ sw: [...document.querySelectorAll('#set-queues input')].map(i => i.dataset.q + (i.checked ? '+' : '-')).join(' '), onMap: document.querySelectorAll('.leaflet-marker-icon .lamp').length, off: [...document.querySelectorAll('#menu-list .q-info-box .q-off')].map(e => e.closest('.q-info-box').innerText.trim()) }));
let Q1 = await qs();
chk('у Налаштуваннях 6 перемикачів черг, усі ввімкнені', Q1.sw === '1.1+ 2.1+ 3.1+ 3.2+ 4.1+ 6.1+' && Q1.onMap === 6 && Q1.off.length === 0, JSON.stringify(Q1));
await pg.click('.q-sw:has(input[data-q="3.1"])'); await pg.waitForTimeout(200);
Q1 = await qs();
chk('вимкнули чергу 3.1 — її будинку на мапі немає, у «Будинках» позначка «сховано»', Q1.sw.includes('3.1-') && Q1.onMap === 5 && Q1.off.length === 1 && /3\.1/.test(Q1.off[0]), JSON.stringify(Q1));
await shot('m10_nalashtuvannia_cherhy');
await pg.evaluate(() => toggleModal('setModal'));
await pg.click('.side-btn'); await pg.waitForTimeout(200);
const eye = await pg.evaluate(() => ({ btns: [...document.querySelectorAll('#menu-list button')].filter(b => /^(Сховати|Показати)$/.test(b.innerText.trim())).length, txt: document.getElementById('menu-list').innerText }));
chk('«Будинки»: кнопок «Сховати / Показати» немає, схована черга позначена', eye.btns === 0 && /Черга 3\.1[^]*?сховано\s*›?\s*Черга 3\.2/.test(eye.txt), JSON.stringify(eye));
await shot('m11_budynky');
await pg.click('.side-btn');
await pg.click('.set-btn'); await pg.click('.q-sw:has(input[data-q="3.1"])'); await pg.waitForTimeout(200);
Q1 = await qs();
chk('увімкнули 3.1 знову — усі 6 будинків на мапі', Q1.sw === '1.1+ 2.1+ 3.1+ 3.2+ 4.1+ 6.1+' && Q1.onMap === 6 && Q1.off.length === 0, JSON.stringify(Q1));
await pg.evaluate(() => toggleModal('setModal'));
// ⚙ Налаштування → натиснути на саму чергу: список її будинків і об'єктів, у кожного свій перемикач
HOUSES = csvq([['h'], ['h'], ['', 'Тестова 10', '', '51.5229', '30.7598', 'y'], ['', 'Тестова 2', "під'їзд 1", '51.5235', '30.7570', 'y'], ['', 'Тестова 2', "під'їзд 3", '51.5215', '30.7575', 'n'], ['', 'Басейн "Дельфін"', '', '51.5198', '30.7600', 'y']]);
await pg.evaluate(() => updateData()); await pg.waitForFunction(() => Object.keys(queueMarkers['1.1']).length === 4 && !isUpdating, null, { timeout: 10000 });
const hs = () => pg.evaluate(() => ({ rows: [...document.querySelectorAll('.set-list .q-sw')].map(l => l.innerText.replace(/\s+/g, ' ').trim() + (l.querySelector('input').checked ? '+' : '-') + (l.querySelector('input').disabled ? '!' : '')).join('; '), onMap: document.querySelectorAll('.leaflet-marker-icon .lamp').length }));
const house = t => pg.locator('.set-list .q-sw', { hasText: t });
await pg.click('.set-btn'); await pg.click('.set-open[aria-controls="set-list-1.1"]');
let H = await hs();
chk('натиснули на чергу 1.1 — список будинків і об\'єктів (під\'їзди окремо, 2 перед 10), усі ввімкнені', H.rows === 'Басейн "Дельфін"+; Тестова 2 під\'їзд 1+; Тестова 2 під\'їзд 3+; Тестова 10+' && H.onMap === 9, JSON.stringify(H));
await house('Дельфін').click(); await house("під'їзд 3").click(); H = await hs();
chk('вимкнули об\'єкт і один під\'їзд — з мапи зникли лише вони', H.rows === 'Басейн "Дельфін"-; Тестова 2 під\'їзд 1+; Тестова 2 під\'їзд 3-; Тестова 10+' && H.onMap === 7, JSON.stringify(H));
await shot('m10b_budynky_cherhy');
await pg.click('.q-sw:has(input[data-q="1.1"])'); H = await hs();
chk('вимкнули всю чергу — її будинків немає, їхні перемикачі неактивні, вибір не загубився', H.rows === 'Басейн "Дельфін"-!; Тестова 2 під\'їзд 1+!; Тестова 2 під\'їзд 3-!; Тестова 10+!' && H.onMap === 5, JSON.stringify(H));
await pg.click('.q-sw:has(input[data-q="1.1"])'); H = await hs();
chk('увімкнули чергу — повернулись лише вибрані будинки', H.onMap === 7 && !H.rows.includes('!'), JSON.stringify(H));
await pg.evaluate(() => updateData()); await pg.waitForFunction(() => !isUpdating); H = await hs();
chk('дані оновились — сховані лишились схованими, список відкритий', H.onMap === 7 && H.rows.includes('Дельфін"-'), JSON.stringify(H));
await pg.reload(); await pg.waitForFunction(() => Object.keys(queueMarkers).length === 6 && !isUpdating, null, { timeout: 10000 }); H = await hs();
chk('після перезавантаження — вибір будинків запам\'ятався', H.onMap === 7, JSON.stringify(H));
const loaded = () => pg.waitForFunction(() => Object.keys(queueMarkers).length === 6 && !isUpdating, null, { timeout: 10000 });
await pg.click('.set-btn'); await pg.click('.q-sw:has(input[data-q="1.1"])'); await pg.click('.q-sw:has(input[data-q="2.1"])');
await pg.reload(); await loaded(); Q1 = await qs();
chk('вимкнули черги 1.1 і 2.1, перезавантажили — лишились вимкненими', Q1.sw === '1.1- 2.1- 3.1+ 3.2+ 4.1+ 6.1+' && Q1.onMap === 4 && Q1.off.length === 2, JSON.stringify(Q1));
await pg.click('.set-btn'); await pg.click('.q-sw:has(input[data-q="1.1"])'); await pg.click('.q-sw:has(input[data-q="2.1"])');
await pg.reload(); await loaded(); Q1 = await qs();
chk('увімкнули назад, перезавантажили — увімкнені, сховані будинки й далі сховані', Q1.sw === '1.1+ 2.1+ 3.1+ 3.2+ 4.1+ 6.1+' && Q1.onMap === 7, JSON.stringify(Q1));
chk('у розділі «Черги» схований об\'єкт має позначку «сховано»', await pg.evaluate(() => [...document.querySelectorAll('#menu-list .address-item')].some(b => /Дельфін"\s+сховано/.test(b.textContent))));
await pg.evaluate(() => map.setZoom(16, { animate: false }));
await pg.click('.set-btn'); await pg.click('.set-open[aria-controls="set-list-1.1"]'); await house('Дельфін').click(); await house("під'їзд 3").click(); H = await hs();
const sizes = await pg.evaluate(() => Object.values(queueMarkers['1.1']).map(m => m.getElement().offsetWidth));
chk('увімкнули назад після зміни масштабу — усі на мапі, однакового розміру', H.onMap === 9 && sizes.every(x => x === sizes[0]), JSON.stringify(H) + sizes);
await pg.click('.set-open[aria-controls="set-list-1.1"]'); H = await hs();
chk('натиснули на чергу ще раз — список закрився', H.rows === '', JSON.stringify(H));
await pg.evaluate(() => { toggleModal('setModal'); map.setZoom(15, { animate: false }); });
HOUSES = null; await pg.evaluate(() => updateData()); await pg.waitForFunction(() => Object.keys(queueMarkers['1.1']).length === 1 && !isUpdating, null, { timeout: 10000 });
// + і − унизу наближають і віддаляють
const z0 = await pg.evaluate(() => map.getZoom()); await pg.click('.zin-btn'); await pg.waitForTimeout(400);
const z1 = await pg.evaluate(() => map.getZoom()); await pg.click('.zout-btn'); await pg.waitForTimeout(400);
chk('кнопки + і − унизу наближають і віддаляють мапу', z1 === z0 + 1 && (await pg.evaluate(() => map.getZoom())) === z0, z0 + '→' + z1);
// Розділ «Черги»: під кожною чергою — «Світло є до …» / «Світла немає до …» з даних бота для мешканців
const lines = () => pg.evaluate(() => Object.fromEntries([...document.querySelectorAll('#menu-list .q-header')].slice(0, 6).map(h => [h.querySelector('.q-txt span').innerText.replace('Черга ', ''), (h.querySelector('.q-st') || {}).innerText || ''])));
const hits0 = stHits; await pg.evaluate(() => { qStatAt = 0; qStatTry = 0; });
await pg.click('.side-btn'); await pg.waitForFunction(() => /до/.test((document.querySelector('#menu-list .q-st') || {}).innerText || ''), null, { timeout: 10000 });
let QL = await lines();
chk('«Черги»: світло є до початку наступного відключення (завтра)', QL['1.1'] === 'Світло є до завтра 06:00', JSON.stringify(QL));
chk('…відключень за графіком немає — просто «Світло є»', QL['2.1'] === 'Світло є' && QL['6.1'] === 'Світло є', JSON.stringify(QL));
chk('…світла немає до кінця відключення (через північ — злито: до завтра 02:00)', QL['3.1'] === 'Світла немає до завтра 02:00', JSON.stringify(QL));
chk('…світла немає, а за графіком мало бути — «поза графіком»', QL['3.2'] === 'Світла немає (поза графіком)', JSON.stringify(QL));
const QO = await pg.evaluate(() => Object.fromEntries([...document.querySelectorAll('#menu-list .q-op')].map(e => [e.closest('.q-txt').firstElementChild.textContent.replace('Черга ', ''), [e.textContent, getComputedStyle(e).color]])));
chk('🔴 роботи поза графіком — червоним під чергою: завтрашні перемикання, аварійне зараз; в інших — нічого', JSON.stringify(Object.keys(QO)) === '["1.1","3.2"]' && QO['1.1'][0] === '🔴 04:20–06:20 оперативні перемикання (завтра)' && QO['3.2'][0] === '🔴 зараз аварійне <b>відключення</b> — до 24:00' && QO['1.1'][1] === 'rgb(211, 47, 47)', JSON.stringify(QO));
chk('…плати мовчать — за графіком', QL['4.1'] === 'За графіком світла немає до 24:00', JSON.stringify(QL));
chk('…кнопка «Черги» підсвічена, поки розділ відкритий', await pg.$eval('.side-btn', b => b.classList.contains('on')));
await shot('m12_cherhy_stan');
await pg.click('.side-btn');
chk('…закрили — підсвітки немає; за відкриття — одне звернення до бота', !(await pg.$eval('.side-btn', b => b.classList.contains('on'))) && stHits === hits0 + 1, stHits - hits0);
await pg.click('.side-btn'); await pg.waitForTimeout(300); await pg.click('.side-btn');
chk('…відкрили знову за хвилину — дані ті самі, бота вдруге не питаємо', stHits === hits0 + 1, stHits - hits0);
// розрахунок «до …» у різний час (київський), без мережі
const QT = await pg.evaluate(() => { const S = { today: '17.12.2026', tomorrow: '18.12.2026', kyiv_offset_min: 120 }; const at = hm => Date.UTC(2026, 11, 17, +hm.slice(0, 2) - 2, +hm.slice(3)); const q = (state, today, tomorrow) => ({ state, today, tomorrow });
  const t = [['08:00', '12:00'], ['18:00', '22:00']];
  return [queueLine(q('on', t, []), S, at('07:30')), queueLine(q('off', t, []), S, at('09:15')), queueLine(q('on', t, []), S, at('12:00')), queueLine(q('on', t, [['06:00', '08:00']]), S, at('22:30')), queueLine(q('on', t, null), S, at('22:30')), queueLine(q('on', t, []), S, at('10:00')), queueLine(q('on', t, []), S, Date.UTC(2026, 11, 19, 10)), queueLine(q('off', [], [['00:00', '04:00']]), { ...S, today: '16.12.2026', tomorrow: '17.12.2026' }, at('01:00'))]; });
chk('розрахунок: 07:30 → «Світло є до 08:00»; 09:15 без світла → «до 12:00»; рівно 12:00 → «до 18:00»', QT[0] === 'Світло є до 08:00' && QT[1] === 'Світла немає до 12:00' && QT[2] === 'Світло є до 18:00', JSON.stringify(QT));
chk('розрахунок: 22:30 → «до завтра 06:00»; графіка на завтра немає → «Світло є»', QT[3] === 'Світло є до завтра 06:00' && QT[4] === 'Світло є', JSON.stringify(QT));
chk('розрахунок: світло є посеред відключення → без «до»; дані позавчорашні → текст із таблиці; щойно після півночі — завтрашній графік став сьогоднішнім', QT[5] === 'Світло є' && QT[6] === '' && QT[7] === 'Світла немає до 04:00', JSON.stringify(QT));
// бот не відповів — під чергами текст із таблиці, як раніше
STATUS_OK = false; await pg.evaluate(() => { qStat = null; qStatAt = 0; qStatTry = 0; }); await pg.click('.side-btn'); await pg.waitForTimeout(800);
QL = await lines();
chk('бот для мешканців не відповів — під чергами текст із таблиці', Object.values(QL).every(x => x === 'Світло є'), JSON.stringify(QL));
await pg.click('.side-btn');
// mediadim: поки працює — показуємо її; замовкла, а черга змінила стан — одразу таблиця черги (19.12.2026: чекали 15 хв)
const MIN = 60000, ext = async e => { EXT = e; await pg.evaluate(() => updateData()); await pg.waitForFunction(() => !isUpdating); return pg.evaluate(() => document.querySelectorAll('.leaflet-marker-icon .lamp.on').length); };
let lit = await ext({ at: Date.now() - MIN, st: 'y', q: ['n', Date.now() - 60 * MIN] });
chk('mediadim працює, черга змінилась давно — показуємо mediadim (як раніше)', lit === 6, lit);
const off = Date.now() - 4 * MIN;
lit = await ext({ at: off + 26000, st: 'y', q: ['n', off] });
chk('світло зникло, mediadim замовкла через 26 с з «світло є» — усі будинки одразу темні', lit === 0, lit);
lit = await ext({ at: Date.now(), st: 'y', q: ['n', off] });
chk('mediadim знову надсилає дані — знову показуємо її', lit === 6, lit);
lit = await ext({ at: off + 26000, st: 'n', q: ['y', off] });
chk('світло з\'явилось, а mediadim замовкла з «немає» — усі будинки одразу світяться', lit === 6, lit);
EXT = null;
// самооновлення: вкладку сховали, у цей час настав час оновлення, і за кілька секунд повернулись — раніше мапа після цього вже не оновлювалась
const p2 = await C.newPage(); let gs = 0; p2.on('request', r => { if (r.url().includes('docs.google.com')) gs++; }); p2.on('pageerror', e => perr.push(String(e)));
await p2.clock.install(); await p2.goto('https://map.test/'); await p2.waitForFunction(() => lastUpdate > 0 && !isUpdating);
const hide = h => p2.evaluate(h => { Object.defineProperty(document, 'hidden', { configurable: true, value: h }); document.dispatchEvent(new Event('visibilitychange')); }, h);
const run = async s => { for (let i = 0; i < s; i += 5) { await p2.clock.runFor(5000); await p2.waitForTimeout(20); } };
await run(10); await hide(true); gs = 0; await run(15); chk('вкладка схована — до Google не звертаємось', gs === 0, gs);
await hide(false); await run(300); chk('швидко повернулись — мапа далі оновлюється сама (щонайменше двічі за 5 хв)', gs >= 14, gs);
await p2.close();
chk('без помилок на сторінці', perr.length === 0, perr.join(' | '));
await b.close(); console.log(errs.length ? 'ПОМИЛКИ: ' + errs.length : 'УСЕ ДОБРЕ'); process.exit(errs.length ? 1 : 0);
