#!/usr/bin/env bash
# Перевірка застосунку-віджета на емуляторі. Аргумент — рівень API. Результати: app/test/out/results.txt, скріни *.png
# Справжній бот і сайт у тестах НЕ використовуються: дані й сторінки віддає тестовий сервер (server.py).
API="$1"; cd "$(dirname "$0")"; mkdir -p out; : > out/results.txt; : > hits.log
PKG=ua.svitlo.widget; APK="$(ls ../../apk/*.apk | head -1)"; T="http://10.0.2.2:8765"
ok() { echo "✅ $*" | tee -a out/results.txt; }
bad() { echo "❌ $*" | tee -a out/results.txt; }
# читаємо до трьох разів: adb часом віддає журнал не весь. Сама дія не повторюється — справжня помилка лишиться помилкою
check() { local i; for i in 1 2 3; do eval "$2" && { ok "$1"; return; }; sleep 2; done; bad "$1"; }
A() { timeout 60 adb "$@"; }                                    # кожна команда — не довше хвилини (щоб тест не зависав)
shot() { timeout 30 adb exec-out screencap -p > "out/api${API}_$1.png" 2>/dev/null; }
hits() { grep -c "$1" hits.log 2>/dev/null || true; }
lg() { A logcat -d -s "$1:I" | grep -q "$2"; }                    # чи є рядок у журналі застосунку
# натиснути напис чи кнопку з цим текстом (немає на екрані — гортаємо вниз); кілька однакових — останній: такі ж написи є і в зразку віджета вгорі
tap() {
  local b i
  for i in 1 2 3 4 5 6; do
    A shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1
    b=$(A shell cat /sdcard/u.xml 2>/dev/null | tr '>' '\n' | grep -E "(text|content-desc)=\"$1\"" | grep -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"' | tail -1 | grep -oE '[0-9]+' | tr '\n' ' ')
    if [ -n "$b" ]; then set -- "$1" $b; A shell input tap $((($2 + $4) / 2)) $((($3 + $5) / 2)) >/dev/null 2>&1; sleep 1; return 0; fi
    [ $i -gt 1 ] && A shell input swipe 160 480 160 240 400 >/dev/null 2>&1; sleep 1
  done
  echo "не знайдено на екрані: $1"; return 1
}
# перед кожним пробним сповіщенням: зупинити застосунок і дочекатися, поки система прибере за ним. Прибирання запізнюється
# (на Android 15 — до 4 с) і стирає вже нове сповіщення (#51, #53). У людей так не буває: перед push застосунок ніхто не зупиняє
stopapp() { A shell am force-stop $PKG >/dev/null 2>&1; sleep 6; }
waitfor() { for i in $(seq 1 30); do eval "$1" && return 0; sleep 2; done; return 1; }
python3 server.py 8765 "$(cd ../.. && pwd)/${APK#../../}" > out/server.log 2>&1 & SRV=$!
A logcat -G 16M; A logcat -c                                     # Android 13+ пише сотні КБ за секунди: у малому журналі потрібний рядок може зникнути раніше, ніж його прочитано
# журнал усього тесту — у файл: «logcat -c» нижче стирає його на телефоні, і тоді не видно ні падіння, ні причини збою
adb logcat > out/logcat-all.txt 2>/dev/null & LOG=$!
# мережа емулятора буває не готова одразу після запуску — чекаємо до 2 хв, поки тестовий сервер стане доступним
A shell svc wifi enable >/dev/null 2>&1; A shell svc data enable >/dev/null 2>&1
for i in $(seq 1 40); do A shell "ping -c 1 -W 2 10.0.2.2" >/dev/null 2>&1 && break; sleep 3; done
check "мережа емулятора працює" "A shell 'ping -c 1 -W 2 10.0.2.2' >/dev/null 2>&1"
# 📲 як у людей: спершу попередня випущена версія, а нова — поверх неї (той самий підпис і більший номер версії, інакше телефон відмовить)
PREV="$(ls ../../prev/*.apk 2>/dev/null | head -1)"
if [ -n "$PREV" ]; then
  A install "$PREV" | tail -1
  R=$(A install -r "$APK" 2>&1 | tail -1); echo "$R"
  check "оновлення поверх попередньої версії ($R)" "echo '$R' | grep -q Success"
else A install -r "$APK" | tail -1; fi
check "встановлення APK (Android API $API)" "A shell pm list packages | grep -q $PKG"
check "встановлена саме нова версія ($(A shell dumpsys package $PKG | grep -m1 -o 'versionName=[^ ]*'))" "A shell dumpsys package $PKG | grep -q 'versionCode=$(cat ../../apk/code.txt 2>/dev/null || echo .)'"
# мережа емулятора іноді піднімається не одразу — чекаємо, поки тестовий сервер стане доступним із телефона
A shell am start -W -n $PKG/.MainActivity --es data_url $T/status.json --es site_url $T/site >/dev/null 2>&1
# мережа емулятора після запуску буває ще не готова — тоді застосунок пробує знову (як і на справжньому телефоні); тут — кнопкою ↻
waitfor '[ $(hits status.json) -ge 1 ]' || { A shell am broadcast -n $PKG/.CardsWidget -a ua.svitlo.widget.REFRESH >/dev/null 2>&1; true; }
check "застосунок завантажив дані з тестового сервера" "waitfor '[ \$(hits status.json) -ge 1 ]'"
sleep 3                                                        # дані збережено — далі віджет
sleep 3; shot 01_holovnyi
check "головний екран відкрив тестовий сайт (не справжній)" "[ \$(hits /site) -ge 1 ]"
check "сайт (з назвою вгорі) не залазить на рядок стану ($(A logcat -d -s SvitloMain:I | grep -o 'web_y.*' | tail -1))" "A logcat -d -s SvitloMain:I | grep -q 'web_y.* OK'"
# 📲 самооновлення: тестовий сервер каже «є версія 1.1.9999» → смужка на головному екрані → завантаження → встановлення
A logcat -c
A shell am start -S -W -n $PKG/.MainActivity --es data_url $T/status.json --es site_url $T/site --es update_url $T/latest.json >/dev/null 2>&1; sleep 6
shot 01c_nova_versiia
check "нова версія: на головному екрані «📲 Доступна нова версія 1.1.9999»" "A logcat -d -s SvitloUpdate:I | grep -q 'update available 1.1.9999 (9999)'"
n=$(hits /latest.json); A shell input keyevent 3; sleep 2                  # на робочий стіл і назад, як люди: застосунок лишався в пам'яті
A shell am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -f 0x10200000 -n $PKG/.MainActivity >/dev/null 2>&1; sleep 3
check "повернулися в застосунок — нову версію перевірено знову" "[ \$(hits /latest.json) -gt $n ]"
A shell am start -W -n $PKG/.MainActivity --ez test_update true >/dev/null 2>&1
waitfor "A logcat -d -s SvitloUpdate:I | grep -q 'install '" || true
waitfor "A shell dumpsys activity activities | grep -E 'mResumedActivity|topResumedActivity' | grep -qi 'packageinstaller'" || true   # вікно встановлення: на повільному емуляторі з'являється не одразу
sleep 3; shot 01d_vstanovlennia
check "«Оновити»: APK завантажився системним завантажувачем ($(A logcat -d -s SvitloUpdate:I | grep -o 'downloaded .*' | tail -1))" "A logcat -d -s SvitloUpdate:I | grep -q 'downloaded [0-9]* ok'"
check "…і відкрилось встановлення ($(A shell dumpsys activity activities | grep -m1 -E 'mResumedActivity|topResumedActivity' | grep -o '[a-z.]*/[A-Za-z.]*' | head -1))" "A logcat -d -s SvitloUpdate:I | grep -q 'install content://' && A shell dumpsys activity activities | grep -E 'mResumedActivity|topResumedActivity' | grep -qi 'packageinstaller'"
A shell input keyevent 4; sleep 1; A shell input keyevent 4; sleep 1
[ "$API" -ge 33 ] && A shell pm grant $PKG android.permission.POST_NOTIFICATIONS >/dev/null 2>&1   # сповіщення дозволено (Android 13+)
stopapp; A shell "am start -W -n $PKG/.NotifyActivity --es test_update_push '1|1.1.1|http://10.0.2.2:8765/app.apk'" >/dev/null 2>&1; sleep 2
check "push «нова версія», а вона не новіша — нічого не показує" "A logcat -d -s SvitloUpdate:I | grep -q 'push: already'"
stopapp; A shell "am start -W -n $PKG/.NotifyActivity --es test_update_push '9998|1.1.9998|http://10.0.2.2:8765/app.apk'" >/dev/null 2>&1; sleep 2
check "push «нова версія 1.1.9998» — сповіщення «📲 Нова версія застосунку»" "A logcat -d -s SvitloUpdate:I | grep -q 'notified 1.1.9998' && A shell dumpsys notification --noredact | grep -q 'Нова версія застосунку 1.1.9998'"
stopapp; A shell "am start -W -n $PKG/.NotifyActivity --es test_queues 3.2 --es test_push 'news||News test|Planovi roboty'" >/dev/null 2>&1; sleep 2
check "📢 оголошення — показано всім (без черги), окремий канал «Оголошення»" "A logcat -d -s SvitloNotify:I | grep -q 'shown news ' && A shell dumpsys notification --noredact | grep -q 'News test'"
# далі без stopapp: зупинка застосунку прибирає всі його сповіщення; -f 0x18000000 — нова копія екрана поруч
A shell "am start -W -f 0x18000000 -n $PKG/.NotifyActivity --es test_push 'volt||Volt test|284 V'" >/dev/null 2>&1; sleep 2
check "⚠️ підвищена напруга — показано всім, поруч з оголошенням" "A shell dumpsys notification --noredact | grep -q 'Volt test' && A shell dumpsys notification --noredact | grep -q 'News test'"
A shell "am start -W -f 0x18000000 -n $PKG/.NotifyActivity --es test_push voltoff" >/dev/null 2>&1; sleep 2
check "напруга в нормі — попередження зникло, оголошення лишилось" "A logcat -d -s SvitloNotify:I | grep -q 'volt off' && ! A shell dumpsys notification --noredact | grep -q 'Volt test' && A shell dumpsys notification --noredact | grep -q 'News test'"
A shell input keyevent 4; sleep 1
# ↻ на головному екрані: поки оновлюється — крутиться, потім ✓
A shell am start -S -W -n $PKG/.MainActivity --es data_url $T/status.json --es site_url $T/site --ez test_refresh true >/dev/null 2>&1; sleep 8
waitfor "A logcat -d -s SvitloMain:I | grep -q 'refresh widget ok'" || true   # повільний емулятор: чекаємо відповідь, а не рівно 8 с
check "↻ (на сайті) — застосунок заодно оновлює дані віджета ($(A logcat -d -s SvitloMain:I | grep -o 'refresh widget.*' | tr '\n' ' '))" "A logcat -d -s SvitloMain:I | grep -q 'refresh widget ok'"
A shell am start -S -W -n $PKG/.PreviewActivity >/dev/null 2>&1; sleep 4
shot 02_vidzhet
check "віджет: звичайний вигляд — ↻ без кружечка" "A logcat -d -s SvitloPreview:I | grep 'spin' | tail -1 | grep -q 'spin false'"
A shell am start -S -W -n $PKG/.PreviewActivity --ez loading true >/dev/null 2>&1; sleep 4
shot 02a_vidzhet_onovliuietsia
check "віджет: поки оновлюється — замість ↻ крутиться кружечок" "A logcat -d -s SvitloPreview:I | grep 'spin' | tail -1 | grep -q 'spin true'"
A shell am start -S -W -n $PKG/.PreviewActivity >/dev/null 2>&1; sleep 4
check "віджет: картки справді намальовані ($(A logcat -d -s SvitloPreview:I | grep -o 'drawn.*' | tail -1))" "A logcat -d -s SvitloPreview:I | grep -o 'drawn [0-9]*' | tail -1 | grep -q 'drawn [1-9]'"
check "віджет: усі 6 карток влазять ($(A logcat -d -s SvitloPreview:I | grep -o 'cards.*' | tail -1))" "A logcat -d -s SvitloPreview:I | grep -q 'cards 6 shown 6 hidden 0'"
A shell am start -S -W -n $PKG/.PreviewActivity --es toggle 3.2 >/dev/null 2>&1; sleep 4
shot 03_rozkryto_3_2
check "натискання на чергу 3.2 розкриває графік, усі 6 карток лишаються ($(A logcat -d -s SvitloPreview:I | grep -o 'cards.*' | tail -1))" "A logcat -d -s SvitloPreview:I | grep -q 'shown 6 hidden 0 expanded \[3.2\]'"
A shell am start -S -W -n $PKG/.PreviewActivity --es queues 3.2,6.1 --es toggle 6.1 >/dev/null 2>&1; sleep 4
shot 04_lyshe_2_cherhy
check "вибір черг: 2 картки, обидві розкриті, із «завтра» ($(A logcat -d -s SvitloPreview:I | grep -o 'cards.*' | tail -1))" "A logcat -d -s SvitloPreview:I | grep -Eq 'cards 2 shown 2 hidden 0 expanded \[6.1, 3.2\] tomorrow \[6.1(, 3.2)?\]'"
check "зміни графіка: рамки на смужці — 3.2 сьогодні, 6.1 завтра ($(A logcat -d -s SvitloPreview:I | grep -o 'chg.*' | tail -1))" "A logcat -d -s SvitloPreview:I | grep 'cards 2' | tail -1 | grep -q 'chg \[3.2\] \[6.1\]'"
check "роботи поза графіком: лише червоні відрізки на смужці, без тексту «🔴 …» — 3.2 сьогодні, 6.1 завтра ($(A logcat -d -s SvitloPreview:I | grep -o 'ops.*' | tail -1))" "A logcat -d -s SvitloPreview:I | grep 'cards 2' | tail -1 | grep -q 'ops \[3.2\] \[6.1\]'"
A shell am start -S -W -n $PKG/.PreviewActivity --es queues all --ei h 160 >/dev/null 2>&1; sleep 4
shot 04b_malyi_vidzhet
if [ "$API" -ge 31 ]; then
  check "малий віджет (Android 12+): усі картки в списку, розкриті не згортаються ($(A logcat -d -s SvitloPreview:I | grep -o 'mode.*' | tail -1))" "A logcat -d -s SvitloPreview:I | grep 'cards' | tail -1 | grep -q 'mode list cards 6 shown 6 hidden 0 expanded \[6.1, 3.2\]'"
  A shell input swipe 160 205 160 105 600 >/dev/null 2>&1; sleep 2      # гортаємо список усередині віджета (він займає верх екрана)
  shot 04c_malyi_vidzhet_hortannia
else
  check "малий віджет: показує, що влазить, і «ще N» ($(A logcat -d -s SvitloPreview:I | grep -o 'cards.*' | tail -1))" "A logcat -d -s SvitloPreview:I | grep 'cards' | tail -1 | grep -q 'hidden [1-9]'"
fi
# плитки: квадратик (1×1), смужка (2×1, 4×1), сітка (2×2) — колір = є світло чи ні, 💡 і номер, час
tilecheck() {   # $1 — назва, $2 — параметри перегляду, $3 — очікуваний вигляд, $4 — скільки плиток намальовано, $5 — файл скріна
  A shell am start -S -W -n $PKG/.PreviewActivity $2 >/dev/null 2>&1; sleep 4
  shot "$5"
  local got; got="$(A logcat -d -s SvitloPreview:I | grep -o 'mode tiles.*' | tail -1); $(A logcat -d -s SvitloPreview:I | grep -o 'drawn [0-9]*' | tail -1)"
  check "$1 ($got)" "echo \"$got\" | grep -q '$3' && echo \"$got\" | grep -q 'drawn $4\$'"
}
tilecheck "квадратик 1×1: 💡 і номер черги" "--es queues 3.2 --ei w 70 --ei h 70" "70x70 cols 1 rows 1 n 1 kind 0 first 3.2" 1 05a_kvadratyk
tilecheck "смужка 2×1, одна черга: стан і час докладно" "--es queues 3.2 --ei w 150 --ei h 70" "cols 1 rows 1 n 1 kind 2" 1 05b_smuzhka_2
tilecheck "плитки 3 черг у вузькій смужці 2×1: 2 плитки з часом" "--es queues 1.1,2.1,6.1 --ei w 160 --ei h 90" "cols 2 rows 1 n 2 kind 1" 2 05c_dvi_plytky
tilecheck "сітка 2×2: 4 плитки" "--es queues all --ei w 150 --ei h 150" "cols 2 rows 2 n 4 kind 1" 4 05d_sitka_2x2
tilecheck "оновлення поверх (як на робочому столі) не додає плиток: усе ще 1" "--es queues 3.2 --ei w 150 --ei h 90 --ez reapply true" "cols 1 rows 1 n 1 kind 2" 1 05e_onovlennia
# один ряд на всю ширину — без заголовка, сьогодні й завтра двома смужками; гортання — інші черги (Android 12+)
modecheck() {   # $1 — назва, $2 — параметри, $3 — очікуваний вигляд, $4 — намальовано (регулярний вираз), $5 — скрін
  A shell am start -S -W -n $PKG/.PreviewActivity $2 >/dev/null 2>&1; sleep 4
  shot "$5"
  local got; got="$(A logcat -d -s SvitloPreview:I | grep -o 'mode .*' | tail -1); $(A logcat -d -s SvitloPreview:I | grep -o 'drawn [0-9-]*' | tail -1)"
  check "$1 ($got)" "echo \"$got\" | grep -q '$3' && echo \"$got\" | grep -Eq 'drawn $4\$'"
}
modecheck "смужка в один ряд, одна черга: сьогодні й завтра на одній картці, другої картки немає" "--es queues 3.2 --ei w 296 --ei h 90" "mode strip 296x90 queues 1" "1" 06a_ryad_odna
check "…рядок «Завтра» є" "A logcat -d -s SvitloPreview:I | grep 'strip zavtra' | tail -1 | grep -q true"
modecheck "смужка в один ряд: графіка на завтра ще немає — лише сьогодні" "--es queues 2.1 --ei w 296 --ei h 90" "mode strip 296x90 queues 1" "1" 06a2_ryad_bez_zavtra
check "…рядка «Завтра» немає" "A logcat -d -s SvitloPreview:I | grep 'strip zavtra' | tail -1 | grep -q false"
modecheck "смужка в низький ряд (75 dp)" "--es queues 3.2 --ei w 296 --ei h 75" "mode strip 296x75 queues 1" "1" 06a3_ryad_nyzkyi
modecheck "смужка в один ряд, дві черги: видно лише першу, гортанням — друга" "--es queues 3.2,6.1 --ei w 296 --ei h 90" "mode strip 296x90 queues 2" "1" 06a4_ryad_dvi
A shell input swipe 160 120 160 50 500 >/dev/null 2>&1; sleep 2; shot 06b_ryad_hortannia
modecheck "два ряди, одна черга: велика картка — сьогодні й завтра" "--es queues 3.2 --ei w 296 --ei h 190" "mode big 296x190 queues 1" "1" 06c_dva_riady
check "час на плитці: світла немає → «до …», є → «відкл …» або «з …»" "A logcat -d -s SvitloPreview:I | grep 'mode tiles' | grep -q 'time «\(до\|відкл\|з\) [0-9][0-9]:[0-9][0-9]»'"
# ⭐ «Мої черги»: сайт передає їх застосунку, віджет бере їх сам; віджет зі своїми чергами лишається, як був
pv() { A shell "am start -S -W -n $PKG/.PreviewActivity $1" >/dev/null 2>&1; sleep 3; A logcat -d -s SvitloPreview:I | grep -o 'mode .*' | tail -1; }
cfg() { A shell am start -S -W $2 -n $PKG/.ConfigActivity --ei appWidgetId $1 >/dev/null 2>&1; sleep 3; }
NEWW="-a android.appwidget.action.APPWIDGET_CONFIGURE"
G=$(pv "--es mine 3.2 --ei w 70 --ei h 70"); G=$(pv "--es mine 3.2,6.1 --ei w 296 --ei h 90")   # у віджеті вже була вибрана 3.2 (вище) — ті самі, що й «Мої»
check "віджет, де стояли ті самі черги, що й «Мої», далі йде за ними: дві ($G)" "echo '$G' | grep -q 'strip 296x90 queues 2'"
G=$(pv "--es queues 1.1 --ei w 70 --ei h 70"); G=$(pv "--es mine 4.1 --ei w 70 --ei h 70"); check "віджет з іншими чергами (1.1) — лишився, як був ($G)" "echo '$G' | grep -q 'n 1 kind 0 first 1.1'"
G=$(pv "--es queues mine --es mine '' --ei w 296 --ei h 190"); check "«Моїх» немає — показує всі 6 ($G)" "echo '$G' | grep -q 'cards 6 '"
cfg 555 "$NEWW"; shot 05a_novyi_vidzhet
check "новий віджет, «Мої» ще не обрані — просить обрати" "lg SvitloConfig 'config first true mine false sel \[\]'"
tap "Черга 3.2"; tap "Черга 6.1"; shot 05b_novyi_vybrano; tap "Додати віджет"
check "…вибрані стають «Моїми», віджет іде за ними ($(A logcat -d -s SvitloConfig:I | grep -o 'saved.*' | tail -1))" "lg SvitloConfig 'saved follow true shows \[3.2, 6.1\] mine \[3.2, 6.1\]'"
cfg 556 "$NEWW"; shot 05c_nastupnyi_vidzhet
check "наступний віджет — одразу «Мої черги», вибирати нічого не треба" "lg SvitloConfig 'config first false mine true sel \[3.2, 6.1\]'"
tap "⭐ Мої черги"; tap "Черга 6.1, вибрано"; shot 05d_svoi_cherhy; tap "Темне тло"; tap "Додати віджет"
check "…вимкнув «Мої» — свої черги лише для цього віджета, «Мої» не змінились ($(A logcat -d -s SvitloConfig:I | grep -o 'saved.*' | tail -1))" "lg SvitloConfig 'saved follow false shows \[3.2\] mine \[3.2, 6.1\]'"
cfg 556 ""; shot 05_vybir_cherh
check "⚙ на віджеті: його черги й тло на місці" "A logcat -d -s SvitloConfig:I | grep 'config' | tail -1 | grep -q 'first false mine false sel \[3.2\] dark true'"
A shell input keyevent 4; sleep 1
# сповіщення: пробне (без Firebase — його в тестах не чіпаємо)
[ "$API" -ge 33 ] && A shell pm grant $PKG android.permission.POST_NOTIFICATIONS >/dev/null 2>&1
A shell am start -W -n $PKG/.NotifyActivity --ez test_notify true >/dev/null 2>&1; sleep 4
shot 06_spovishchennia_vybir
check "пробне сповіщення показано" "A shell dumpsys notification --noredact | grep -q 'pkg=$PKG'"
A shell cmd statusbar expand-notifications >/dev/null 2>&1 || A shell service call statusbar 1 >/dev/null 2>&1; sleep 3
shot 07_spovishchennia
A shell cmd statusbar collapse >/dev/null 2>&1 || A shell service call statusbar 2 >/dev/null 2>&1; sleep 1
ok "Firebase на цьому емуляторі: $(A logcat -d -s SvitloNotify:I | grep -o 'fcm .*' | tail -1)"
A shell input keyevent 4; sleep 1
# 📅 сповіщення «з'явився графік» — так, ніби прийшло від сервера (Firebase і справжній бот не чіпаємо)
A logcat -c
stopapp; A shell "am start -W -n $PKG/.NotifyActivity --es test_queues 3.2 --es test_push 'sched|3.2|Sched 3.2 test|19.11 08:00-12:00'" >/dev/null 2>&1; sleep 3
check "графік на завтра: сповіщення показано (окремий канал «Графік відключень»)" "A logcat -d -s SvitloNotify:I | grep -q 'shown sched 3.2' && A shell dumpsys notification --noredact | grep -q 'Sched 3.2 test'"
stopapp; A shell "am start -W -n $PKG/.NotifyActivity --es test_queues 3.2 --es test_push 'sched|6.1|Sched 6.1 test|x'" >/dev/null 2>&1; sleep 2
check "…для невибраної черги — не показує" "A logcat -d -s SvitloNotify:I | grep -q 'skip sched 6.1'"
stopapp; A shell "am start -W -n $PKG/.NotifyActivity --es test_queues 3.2 --ez test_nosched true --es test_push 'sched|3.2|Sched off test|x'" >/dev/null 2>&1; sleep 2
shot 08_spovishchennia_hrafik
check "…галочку «📅 Графік на завтра» знято — не показує" "A logcat -d -s SvitloNotify:I | grep -q 'skip sched 3.2'"
# 💡 «зникло або з'явилось» — теж вимикається
stopapp; A shell "am start -W -n $PKG/.NotifyActivity --es test_queues 3.2 --es test_push 'lost|3.2|Lost on test|x'" >/dev/null 2>&1; sleep 2
check "«світло зникло» — показано" "lg SvitloNotify 'shown lost 3.2'"
stopapp; A shell "am start -W -n $PKG/.NotifyActivity --es test_queues 3.2 --ez test_noevent true --es test_push 'back|3.2|Back off test|x'" >/dev/null 2>&1; sleep 2
check "…галочку «💡 Світло зникло або з'явилось» знято — не показує" "lg SvitloNotify 'skip back 3.2'"
stopapp; A shell "am start -W -n $PKG/.NotifyActivity --es test_queues 3.2 --ez test_noevent true --es test_push 'warn|3.2|Warn still test|x'" >/dev/null 2>&1; sleep 2
check "…а «за 10 хв» — і далі показує" "lg SvitloNotify 'shown warn 3.2'"
A shell input keyevent 4; sleep 1
# 🗓 перетини: смужки черг одна під одною і відрізки дня
cmpcheck() {   # $1 — назва, $2 — параметри, $3 — очікуваний підсумок, $4 — скрін
  A shell am start -S -W -n $PKG/.CompareActivity $2 >/dev/null 2>&1; sleep 3
  shot "$4"
  local got; got="$(A logcat -d -s SvitloCompare:I | grep -o 'compare .*' | tail -1)"
  check "$1 ($got)" "echo \"$got\" | grep -qF '$3'"
}
cmpcheck "перетини 3.2 і 6.1 на сьогодні: 6 відрізків, «ніде немає» — жодного" "--es queues 3.2,6.1 --ei day 0" "compare d0 [3.2, 6.1] segs 6 alloff 0 known 2" 09a_peretyny_sohodni
cmpcheck "…на завтра: 4 відрізки" "--es queues 3.2,6.1 --ei day 1" "compare d1 [3.2, 6.1] segs 4 alloff 0 known 2" 09b_peretyny_zavtra
cmpcheck "2.1 і 6.1 сьогодні: 14:00–18:00 — немає світла ніде" "--es queues 2.1,6.1 --ei day 0" "compare d0 [2.1, 6.1] segs 3 alloff 1 known 2" 09c_peretyny_nide
cmpcheck "…завтра в 2.1 графіка ще немає — порівнюємо те, що є" "--es queues 2.1,6.1 --ei day 1" "compare d1 [2.1, 6.1] segs 1 alloff 0 known 1" 09d_bez_hrafika
A shell input keyevent 4; sleep 1
# 🎨 вигляд смужок «як раніше»: вибрали на сайті (головний екран) — так само малюють віджет і «Перетини»
A shell am start -S -W -n $PKG/.MainActivity --es data_url $T/status.json --es site_url $T/site-bars-old >/dev/null 2>&1; sleep 6
check "сайт на головному екрані вибрав «як раніше» — застосунок запам'ятав" "A logcat -d -s SvitloMain:I | grep -q 'bars old'"
check "…і після завантаження сайт отримує вибір застосунку" "A logcat -d | grep -q 'svSetBars old'"
cmpcheck "«Перетини» — «як раніше» (помаранчеві відключення)" "--es queues 3.2,6.1 --ei day 0" "bars old" 10a_peretyny_yak_ranishe
A shell input keyevent 3; sleep 3; shot 10b_vidzhet_yak_ranishe
A shell am start -S -W -n $PKG/.MainActivity --es data_url $T/status.json --es site_url $T/site-bars-new >/dev/null 2>&1; sleep 6
check "…назад «жовто-сірий»" "A logcat -d -s SvitloMain:I | grep -q 'bars new'"
cmpcheck "«Перетини» знову жовто-сірі" "--es queues 3.2,6.1 --ei day 0" "bars new" 10c_peretyny_zhovto_siri
A shell input keyevent 4; sleep 1
# 🔔 вкладка «Сповіщення» сайту на головному екрані вмикає сповіщення застосунку (ті самі налаштування, що й у NotifyActivity)
[ "$API" -ge 33 ] && A shell pm grant $PKG android.permission.POST_NOTIFICATIONS >/dev/null 2>&1
A shell am start -S -W -n $PKG/.MainActivity --es data_url $T/status.json --es site_url $T/site-nsave >/dev/null 2>&1; sleep 6
check "сайт бачить налаштування сповіщень застосунку" "A logcat -d | grep -q 'notifyGet {'"
check "«Увімкнути» на сайті — застосунок зберіг черги 3.2 і 6.1, без «зникло» і без графіка на завтра" "A logcat -d -s SvitloMain:I | grep -q 'notify save \[3.2, 6.1\] event false warn true sched false'"
check "…і відповів сайту «збережено»" "A logcat -d | grep -q 'svNotifyDone.*ok.:true'"
A shell am start -S -W -n $PKG/.MainActivity --es data_url $T/status.json --es site_url $T/site-nget >/dev/null 2>&1; sleep 5
check "…після перезапуску сайт бачить збережене (3.2, 6.1)" "A logcat -d | grep 'notifyGet' | grep '6.1' | grep -q 'event.:false'"
# ⭐ «Мої черги» з сайту на головному екрані — у віджет
A shell am start -S -W -n $PKG/.MainActivity --es data_url $T/status.json --es site_url $T/site-mine >/dev/null 2>&1; sleep 6
check "сайт передав «Мої черги» — застосунок зберіг ($(A logcat -d -s SvitloMain:I | grep -o 'mine .*' | tail -1))" "lg SvitloMain 'mine \[2.1\]' && A logcat -d | grep -q 'mineGet .*2.1'"
G=$(pv "--es queues mine --ei w 70 --ei h 70"); check "…і віджет уже показує 2.1 ($G)" "echo '$G' | grep -q 'first 2.1'"
# ➕ Віджет і ↻ — кнопки сайту вгорі
RW0=$(A logcat -d -s SvitloMain:I | grep -c 'refresh widget ok')
A shell am start -S -W -n $PKG/.MainActivity --es data_url $T/status.json --es site_url $T/site-wr >/dev/null 2>&1; sleep 6
check "«➕ Віджет» на сайті — застосунок пропонує додати віджет ($(A logcat -d -s SvitloMain:I | grep -o 'addWidget.*' | tail -1))" "A logcat -d -s SvitloMain:I | grep -q 'addWidget'"
check "↻ на сайті — застосунок оновив дані віджета" "[ \$(A logcat -d -s SvitloMain:I | grep -c 'refresh widget ok') -gt $RW0 ]"
shot 11_dodaty_vidzhet
A shell input keyevent 4; sleep 1; A shell input keyevent 4; sleep 1
before=$(hits status.json)
A shell am broadcast -n $PKG/.CardsWidget -a ua.svitlo.widget.REFRESH >/dev/null 2>&1
check "кнопка ↻: дані завантажено ще раз" "waitfor '[ \$(hits status.json) -gt $before ]'"
# 📊 статистика для адмінів: застосунок надсилає анонімний номер телефона (16 символів, щоразу той самий) і кількість віджетів
DEVS=$(grep ' /status.json' hits.log | grep -o 'dev=[a-z0-9-]*' | sort -u | tr '\n' ' ')
check "анонімний номер телефона — один і той самий у всіх запитах ($DEVS)" "[ \$(grep ' /status.json' hits.log | grep -o 'dev=[a-z0-9-]*' | sort -u | wc -l) -eq 1 ] && grep ' /status.json' hits.log | grep -q 'dev=[a-z0-9]\{16\} '"
check "кількість віджетів на екрані передається ($(grep ' /status.json' hits.log | grep -o 'w=[0-9-]*' | sort -u | tr '\n' ' '))" "grep ' /status.json' hits.log | grep -q 'w=[0-9]'"
A shell log -t SvitloTest -p i kinets; sleep 2; kill $LOG 2>/dev/null
check "журнал записано до кінця тесту ($(wc -l < out/logcat-all.txt) рядків)" "grep -q 'SvitloTest.*kinets' out/logcat-all.txt"
if grep -A3 "FATAL EXCEPTION" out/logcat-all.txt | grep -q "$PKG"; then bad "застосунок падав (див. crash.txt)"; grep -A25 "FATAL EXCEPTION" out/logcat-all.txt > out/crash.txt; else ok "без падінь"; fi
grep -iE "svitlo|RemoteViews" out/logcat-all.txt | tail -200 > out/logcat-app.txt
grep -v ' /status.json' hits.log | grep -vE ' /(site|map)' > out/other-hits.txt
kill $SRV 2>/dev/null
# хоч одна перевірка не пройшла — тест не пройдено (і нова версія людям не випускається)
! grep -q '^❌' out/results.txt
