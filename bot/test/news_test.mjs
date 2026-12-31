// 📢 Оголошення з адмін-бота і 📲 нова версія застосунку: Telegram (усім, хто писав ботові), застосунок (Firebase, тема news),
// браузери (Web Push). Справжні Telegram, Google, GitHub і основний бот не використовуються. Запуск: node bot/test/news_test.mjs
import { DatabaseSync } from 'node:sqlite';
let NOW = Date.parse("2026-11-19T10:00:00+02:00"); Date.now = () => NOW;
const { default: bot } = await import(new URL('../worker.js', import.meta.url));
const sqlite = new DatabaseSync(':memory:');
function stmt(sql){ let args=[]; const o={ bind:(...a)=>{args=a;return o;}, async run(){ const r=sqlite.prepare(sql).run(...args); return {meta:{changes:Number(r.changes)}}; }, async first(){ return sqlite.prepare(sql).get(...args) ?? null; }, async all(){ return {results: sqlite.prepare(sql).all(...args)}; }, _raw(){ const st=sqlite.prepare(sql); return /^\s*SELECT/i.test(sql)?{results:st.all(...args)}:(st.run(...args),{results:[]}); } }; return o; }
const DB={ prepare:(s)=>stmt(s), async batch(l){ return l.map(s=>s._raw()); } };
const errs=[]; const chk=(n,c,x="")=>{console.log((c?"✅":"❌")+" "+n+(x!==""?" | "+String(x).slice(0,300):"")); if(!c) errs.push(n);};
const kp = await crypto.subtle.generateKey({ name:"RSASSA-PKCS1-v1_5", modulusLength:2048, publicExponent:new Uint8Array([1,0,1]), hash:"SHA-256" }, true, ["sign","verify"]);
const pk = Buffer.from(await crypto.subtle.exportKey("pkcs8", kp.privateKey)).toString("base64").match(/.{1,64}/g).join("\n");
const SA = JSON.stringify({ type:"service_account", project_id:"svitlo-test", client_email:"bot@svitlo-test.iam.gserviceaccount.com", private_key:`-----BEGIN PRIVATE KEY-----\n${pk}\n-----END PRIVATE KEY-----\n`, token_uri:"https://oauth2.googleapis.com/token" });
const FAKE = { v:1, today:"19.11.2026", tomorrow:"20.11.2026", kyiv_offset_min:120, map:"https://map.test/", site:"https://svitlo-main.test/",
  queues:[ {name:"3.2",state:"on",since:NOW-3600000,today:[],tomorrow:null} ], notice:null };
let MID=0, tgHook=null, tgFail="", tgl=[], fcm=[], web=[], LATEST={ code:126, name:"1.1.26", url:"https://github.com/DesperadoAV/svitlo-widgets/releases/download/v1.1.26/svitlo-widget.apk" }, latestHits=0;
globalThis.fetch=async(u,o={})=>{ u=String(u); let b={}; try{b=JSON.parse(o.body)}catch(e){}
  if(u==="https://svitlo-main.test/api/status") return new Response(JSON.stringify({...FAKE,now:NOW}));
  if(u==="https://oauth2.googleapis.com/token") return new Response(JSON.stringify({access_token:"AT",expires_in:3599}));
  if(u.startsWith("https://fcm.googleapis.com/v1/")){ fcm.push(b.message); return new Response("{}"); }
  if(u.startsWith("https://fcm.googleapis.com/fcm/send/")){ web.push(u); return new Response("",{status:201}); }
  if(u==="https://raw.githubusercontent.com/DesperadoAV/svitlo-widgets/app-build/latest.json"){ latestHits++; return new Response(JSON.stringify(LATEST)); }
  if(u.includes("api.telegram.org/botPUB")){ tgl.push({m:u.split("/").pop(),b}); const hk=tgHook&&tgHook(u.split("/").pop(),b); if (hk) return new Response(JSON.stringify({ok:false,error_code:400,description:"Bad Request: "+hk})); if (tgFail==="sendPhoto400" && u.endsWith("/sendPhoto")) return new Response(JSON.stringify({ok:false,error_code:400,description:"Bad Request: failed to get HTTP URL content"})); if (tgFail && u.endsWith("/"+tgFail)) return new Response(JSON.stringify({ok:false,error_code:429,description:"Too Many Requests"})); return new Response(JSON.stringify({ok:true,result:{message_id:++MID}})); }
  throw new Error("тест не має ходити в інтернет: "+u); };
const penv={DB, BOT_TOKEN:"PUB:abc", MAIN_URL:"https://svitlo-main.test", FCM_SA:SA};
const ctx={waitUntil:()=>{}}; penv.SELF={ fetch:(u,i)=>bot.fetch(new Request(u,i),penv,ctx) };
const B=async(p,i={})=>bot.fetch(new Request("https://pub.test"+p,i),penv,ctx);
const tick=async()=>{ const a=tgl.length,f=fcm.length,w=web.length,P=[]; await bot.scheduled({},penv,{waitUntil:p=>P.push(p)}); await Promise.all(P); return {tg:tgl.slice(a).filter(x=>x.m.startsWith("send")),fcm:fcm.slice(f),web:web.slice(w)}; };
const later=m=>{ NOW+=m*60000; };
// люди: троє писали ботові; браузер із сповіщеннями
const h=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("svitlo-pub:PUB:abc")); const SEC=[...new Uint8Array(h)].slice(0,16).map(b=>b.toString(16).padStart(2,"0")).join("");
for (const id of [11,12,13]) { await B("/tg",{method:"POST",headers:{"x-telegram-bot-api-secret-token":SEC},body:JSON.stringify({update_id:id,message:{chat:{id,type:"private"},from:{id},text:"/start"}})}); }
const k=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]); const pub=Buffer.from(await crypto.subtle.exportKey("raw",k.publicKey)).toString("base64url");
await B("/wp/sub",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({sub:{endpoint:"https://fcm.googleapis.com/fcm/send/W1",keys:{p256dh:pub,auth:Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url")}},queues:["3.2"]})});
let T=await tick(); later(1);
chk("без оголошення — нічого зайвого; опис останньої версії застосунку лише запам'ятали", !T.tg.length && !T.fcm.length && latestHits===1 && sqlite.prepare("SELECT v FROM kv WHERE k='pub:appver'").get().v==="126");
// оголошення для всіх: бот, застосунок, сайт
FAKE.notice={ id:NOW, text:"Завтра з 9:00 планові роботи <на підстанції>. https://ex.com/i", at:NOW, until:NOW+86400000, to:["bot","app","site"] };
later(1); T=await tick();
const tm=T.tg.filter(x=>/Оголошення/.test(x.b.text));
chk("Telegram: усім трьом, хто писав ботові, — «📢 Оголошення» і текст (HTML екрановано)", tm.map(x=>x.b.chat_id).sort().join()==="11,12,13" && tm[0].b.text==="📢 <b>Оголошення</b>\n\nЗавтра з 9:00 планові роботи &lt;на підстанції&gt;. https://ex.com/i", tm.map(x=>x.b.chat_id+":"+x.b.text.slice(0,40)).join(" / "));
const fn=T.fcm.find(m=>m.topic==="news");
chk("застосунок: push на тему news (усім застосункам), вид news", fn && fn.data.kind==="news" && fn.data.body.startsWith("Завтра з 9:00") && fn.data.title==="📢 Світло В Славутичі" && fn.android.ttl==="86400s", JSON.stringify(fn));
chk("браузери з увімкненими сповіщеннями — теж", T.web.length===1 && T.web[0].endsWith("/W1"));
let sj=await (await B("/status.json")).json(); chk("/status.json для застосунку: оголошення є", sj.notice && sj.notice.id===FAKE.notice.id && sj.notice.to.join()==="bot,app,site");
later(1); T=await tick(); chk("наступної хвилини — не повторює", !T.tg.length && !T.fcm.length && !T.web.length);
// пересланий пост обленерго: у бот — фото з текстом
const pic="https://raw.githubusercontent.com/o/r/main/broadcast/b1.jpg", nt=(o={})=>{ FAKE.notice={ id:NOW, text:"Знеструмлена <область>", at:NOW, until:NOW+21600000, to:["bot"], photo:pic, ...o }; later(1); };
nt(); T=await tick(); chk("пересланий пост: усім трьом — фото з підписом", T.tg.length===3 && T.tg.every(x=>x.m==="sendPhoto" && x.b.photo===pic && x.b.parse_mode==="HTML" && x.b.caption==="📢 <b>Оголошення</b>\n\nЗнеструмлена &lt;область&gt;"), JSON.stringify(T.tg));
tgFail="sendPhoto"; nt(); T=await tick(); tgFail=""; let left=T.tg.length; later(3); T=await tick(); chk("Telegram просить пригальмувати — потім усім те саме фото", left===1 && T.tg.length===3 && T.tg.every(x=>x.m==="sendPhoto"), left+" "+JSON.stringify(T.tg));
tgFail="sendPhoto400"; nt(); T=await tick(); tgFail=""; later(3); const pt=[...T.tg,...(await tick()).tg].filter(x=>x.m==="sendMessage"); chk("картинка не пройшла — кожному раз лише текст", pt.map(x=>x.b.chat_id).sort().join()==="11,12,13" && /Знеструмлена/.test(pt[0].b.text), JSON.stringify(pt));
nt({ photo:"https://evil.example/x.jpg" }); T=await tick(); chk("чужа адреса картинки — лише текст", T.tg.length===3 && T.tg.every(x=>x.m==="sendMessage"));
// лише для сайту — ні Telegram, ні застосунку
FAKE.notice={ id:NOW, text:"Лише для сайту", at:NOW, until:NOW+86400000, to:["site"] }; later(1); T=await tick();
chk("оголошення лише для сайту: тільки браузерам", !T.tg.some(x=>/Оголошення/.test(x.b.text)) && !T.fcm.some(m=>m.data.kind==="news") && T.web.length===1);
// давнє (бот щойно запустили, а оголошення висить уже годину) — не розсилаємо
sqlite.prepare("DELETE FROM kv WHERE k='pub:notice'").run(); FAKE.notice={ id:NOW-7200000, text:"Давнє", at:NOW-7200000, until:NOW+86400000, to:["bot","app"] }; later(1); T=await tick();
chk("давнє оголошення (понад годину) після перезапуску бота — не розсилає заднім числом", !T.tg.length && !T.fcm.length);
// нова версія застосунку
LATEST={ code:127, name:"1.1.27", url:"https://github.com/DesperadoAV/svitlo-widgets/releases/download/v1.1.27/svitlo-widget.apk" };
later(10); T=await tick(); chk("версію перевіряє не частіше ніж раз на 30 хв", latestHits===1 && !T.fcm.some(m=>m.data.kind==="update"));
later(25); T=await tick(); const up=T.fcm.find(m=>m.data.kind==="update");
chk("вийшла 1.1.27 — push усім застосункам: «📲 Нова версія застосунку 1.1.27», номер і посилання", up && up.topic==="news" && up.data.code==="127" && up.data.name==="1.1.27" && up.data.url.endsWith("/v1.1.27/svitlo-widget.apk") && up.data.title==="📲 Нова версія застосунку 1.1.27", JSON.stringify(up&&up.data));
later(31); T=await tick(); chk("та сама версія — більше не шле", !T.fcm.some(m=>m.data.kind==="update") && latestHits===3);
LATEST={ code:0 }; later(31); T=await tick(); chk("незрозумілий опис версії — нічого не шле", !T.fcm.some(m=>m.data.kind==="update"));
// ⚠️ підвищена напруга: попередження всім; минулась — видаляємо
const volt=on=>{ FAKE.volt = on ? { id:NOW, title:"УВАГА! Підвищена напруга в мережі", body:"На трьох фазах 284, 277,3 і 281,4 В <норма 207–253>." } : null; later(1); };
const dl=n=>tgl.slice(n).filter(x=>x.m==="deleteMessage").map(x=>x.b.chat_id+":"+x.b.message_id).sort().join(), vm=()=>sqlite.prepare("SELECT chat_id||':'||mid x FROM voltmsg ORDER BY chat_id").all().map(r=>r.x).join(), ob=()=>sqlite.prepare("SELECT COUNT(*) n FROM outbox").get().n;
FAKE.notice=null; volt(1); T=await tick();
chk("напруга: Telegram — усім трьом, HTML екрановано", T.tg.map(x=>x.b.chat_id).sort().join()==="11,12,13" && T.tg[0].b.text==="⚠️ <b>УВАГА! Підвищена напруга в мережі</b>\nНа трьох фазах 284, 277,3 і 281,4 В &lt;норма 207–253&gt;.", T.tg[0] && T.tg[0].b.text);
chk("…застосунку (тема news, вид volt) і браузеру", T.fcm.length===1 && T.fcm[0].topic==="news" && T.fcm[0].data.kind==="volt" && T.fcm[0].data.title.startsWith("⚠️") && T.web.length===1, JSON.stringify(T.fcm));
sj=await (await B("/status.json")).json(); chk("…а в /status.json (його читає мапа) — немає", !JSON.stringify(sj).includes("напруга"));
later(1); T=await tick(); chk("триває — не повторює", !T.tg.length && !T.fcm.length && !T.web.length);
let n0=tgl.length, want=vm(); volt(0); T=await tick();
chk("минулась — видалено саме ці повідомлення, нових немає", want.split(",").length===3 && dl(n0)===want && !T.tg.length && !vm() && !ob(), dl(n0)+" | "+want);
chk("…застосунку — «прибрати» (без назви: старі версії такого не показують), браузеру — тиха заміна", T.fcm.length===1 && T.fcm[0].data.kind==="voltoff" && !("title" in T.fcm[0].data) && T.web.length===1, JSON.stringify(T.fcm));
n0=tgl.length; later(1); T=await tick(); chk("…і більше нічого", !dl(n0) && !T.tg.length && !T.fcm.length && !T.web.length);
tgFail="sendMessage"; volt(1); await tick(); tgFail=""; n0=tgl.length; volt(0); T=await tick(); chk("не встигли надіслати, а вона минулась — уже не надсилаємо", !T.tg.length && !dl(n0) && !ob());
volt(1); await tick(); want=vm(); n0=tgl.length; volt(1); T=await tick(); chk("нове попередження замість старого — старі видалено, нові надіслано", dl(n0)===want && T.tg.length===3 && vm().split(",").length===3, dl(n0)+" | "+want);
volt(0); await tick(); FAKE.volt={ id:NOW-7200000, title:"Давнє", body:"x" }; later(1); T=await tick(); chk("давнє (понад годину, бота щойно запустили) — не розсилає", !T.tg.length && !T.fcm.length);
// 🗓 оголошення на час (основний бот 4.18.0+: del — видалити, коли строк мине; live — які ще чинні)
FAKE.volt=null; later(1); await tick(); await tick();
const nm=()=>sqlite.prepare("SELECT chat_id||':'||mid x FROM nmsg ORDER BY chat_id").all().map(r=>r.x).join(), kvv=k=>(sqlite.prepare("SELECT v FROM kv WHERE k=?").get(k)||{}).v;
const timed=(o={},ms=86400000)=>{ const n={ id:NOW, text:"Вітаємо з Новим Роком!!!", at:NOW, until:NOW+ms, to:["bot","app","site"], del:1, bare:1, ...o }; FAKE.notice=n; FAKE.live=[{id:n.id,until:n.until}]; later(1); return n; };
let N1=timed(); T=await tick(); let sent1=nm();
chk("на час: усім трьом — лише сам текст, без «Оголошення»; номери записано", T.tg.length===3 && T.tg.every(x=>x.b.text==="Вітаємо з Новим Роком!!!") && sent1.split(",").length===3 && !vm(), JSON.stringify(T.tg));
chk("…застосунку й браузеру — теж", T.fcm.some(m=>m.data.kind==="news" && m.data.body==="Вітаємо з Новим Роком!!!") && T.web.length===1);
n0=tgl.length; later(600); T=await tick(); chk("строк не минув — нічого не видаляє й не повторює", !dl(n0) && !T.tg.length);
// посеред строку — попередження про напругу: приходить і зникає, а привітання лишається
volt(1); await tick(); n0=tgl.length; volt(0); await tick(); chk("напруга почалась і минулась — оголошення в чатах лишилось", dl(n0).split(",").length===3 && nm()===sent1, dl(n0));
// …і інше оголошення, після якого на сайт повертається перше
const live1=FAKE.live; FAKE.notice={ id:NOW, text:"Пересланий пост", at:NOW, until:NOW+21600000, to:["bot"] }; later(1); T=await tick(); chk("посеред строку вийшло інше — розіслано, перше не видалено", T.tg.length===3 && nm()===sent1);
FAKE.notice=N1; FAKE.live=live1; later(1); T=await tick(); chk("інше минуло, перше повернулося на сайт — удруге не розсилає", !T.tg.length && !T.fcm.length && !T.web.length && nm()===sent1);
// основний бот не відповідає, а строк минув — видаляємо за часом
n0=tgl.length; NOW=N1.until+1000; FAKE.notice=null; FAKE.live=[]; T=await tick(); chk("строк минув — видалено саме ці повідомлення, нових немає", dl(n0)===sent1 && !nm() && !ob() && !T.tg.length, dl(n0)+" | "+sent1);
n0=tgl.length; later(1); await tick(); later(1); await tick(); chk("…і більше нічого не чекає", !dl(n0) && kvv("pub:nids")==="[]", kvv("pub:nids"));
timed(); await tick(); sent1=nm(); n0=tgl.length; FAKE.notice=null; FAKE.live=[]; later(1); await tick(); chk("зняли раніше строку — видалено", dl(n0)===sent1 && sent1.split(",").length===3);
later(1); await tick(); tgFail="sendMessage"; timed(); await tick(); tgFail=""; n0=tgl.length; FAKE.notice=null; FAKE.live=[]; later(3); T=await tick(); chk("не встигли надіслати, а його зняли — уже не надсилаємо", !T.tg.length && !dl(n0) && !ob());
// показ довше 48 год: видалити Telegram не дає — міняємо на «Оголошення вже не діє» (31.12.2026)
later(1); await tick(); await tick();
const END="Оголошення вже не діє", OLD="message can't be deleted for everyone", ed=(n,m="editMessageText",f="text")=>tgl.slice(n).filter(x=>x.m===m&&x.b[f]===END).map(x=>x.b.chat_id+":"+x.b.message_id).sort().join();
const long=async(ms,o={})=>{ const N=timed(o,ms); await tick(); sent1=nm(); NOW=N.until+1000; FAKE.notice=null; FAKE.live=[]; n0=tgl.length; };
await long(3*86400000); T=await tick(); chk("показ 3 доби: текст замінено в усіх трьох, видалити й не пробували", ed(n0)===sent1 && sent1.split(",").length===3 && !dl(n0) && !T.tg.length && !ob() && !nm(), ed(n0)+" | "+sent1);
later(1); n0=tgl.length; await tick(); chk("…і більше нічого не чекає", tgl.length===n0 && kvv("pub:nids")==="[]", kvv("pub:nids"));
await long(3*86400000,{photo:"https://x.test/p.jpg"}); tgHook=m=>m==="editMessageText"?"there is no text in the message to edit":""; await tick(); later(1); await tick(); chk("…з фото — замінено підпис", ed(n0,"editMessageCaption","caption")===sent1 && !ob(), JSON.stringify(tgl.slice(n0).map(x=>x.m))); tgHook=null;
later(1); await tick(); await long(2*86400000-600000); tgHook=m=>m==="deleteMessage"?OLD:""; await tick(); const d1=dl(n0); later(1); await tick(); chk("Telegram не дав видалити — наступної хвилини змінено текст", d1===sent1 && ed(n0)===sent1 && !ob(), d1+" | "+ed(n0)); tgHook=null;
later(1); await tick(); volt(1); await tick(); volt(0); n0=tgl.length; tgHook=m=>m==="deleteMessage"?OLD:""; for (let i=0;i<4;i++) { await tick(); later(1); } chk("попередження про напругу так не міняємо; черга не зависає", !/edit/.test(tgl.slice(n0).map(x=>x.m).join()) && !ob(), tgl.slice(n0).map(x=>x.m).join()); tgHook=null; FAKE.volt=null; later(1); await tick();
timed(); await tick(); sent1=nm(); n0=tgl.length; delete FAKE.live; FAKE.notice=null; later(1); await tick(); chk("основний бот без поля live (старіший) — нічого не видаляємо", !dl(n0) && nm()===sent1);
console.log(errs.length?"\n❌ ПРОВАЛЕНО: "+errs.join("; "):"\nУСЕ ПРОЙДЕНО");
if (errs.length) process.exit(1);
