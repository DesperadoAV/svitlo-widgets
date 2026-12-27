package ua.svitlo.widget;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** Дані про черги з сервера (бот «Світло В Славутичі», /status.json) і їх кеш у пам'яті телефона. */
final class Data {
    static final String DEFAULT_URL = "https://svitlo-public.desperadoav.workers.dev/status.json";
    /** Запасне джерело (основний бот, ті самі дані) — якщо бот для мешканців недоступний. */
    static final String FALLBACK_URL = "https://svitlo51.a-m-vasylets.workers.dev/api/status";
    static final String DEFAULT_SITE = "https://svitlo51.a-m-vasylets.workers.dev/";
    static final String DEFAULT_MAP = "https://desperadoav.github.io/Svitlo_in_Slavutych/";
    static final String[] DEFAULT_QUEUES = {"1.1", "2.1", "3.1", "3.2", "4.1", "6.1"};

    static final class Q {
        String name; int state; long since;        // state: 1 є світло, 0 немає, -1 немає даних
        int[][] today, tomorrow;                    // хвилини від початку доби; null — графіка немає
        Op[] opT = NO_OPS, opM = NO_OPS;            // роботи поза графіком сьогодні / завтра (перемикання, аварійні, ремонтні) — завжди червоним
        Chg chT, chM;                               // що змінилось в останньому оновленні графіка на сьогодні / завтра (null — не змінювали)
    }
    /** Робота поза графіком черги: a–b (хвилини від початку доби), t — що саме («оперативні перемикання», «аварійне відключення»…). */
    static final class Op { int a, b; String t; }
    static final Op[] NO_OPS = new Op[0];
    static final int RED = 0xFFFF6B6B;              // текст про роботи — червоний, як і самі відрізки на смужках
    /** Зміна графіка: add — додали відключення (червона рамка), rem — скасували (зелена); at — коли. */
    static final class Chg { int[][] add, rem; long at; }

    long now; int off = 120; String map = DEFAULT_MAP, site = DEFAULT_SITE;
    final List<Q> qs = new ArrayList<>();
    long fetchedAt; String error;

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("svitlo", Context.MODE_PRIVATE); }
    static String url(Context c) { return prefs(c).getString("data_url", DEFAULT_URL); }

    static Data parse(String json) throws Exception {
        JSONObject o = new JSONObject(json);
        Data d = new Data();
        d.now = o.optLong("now", System.currentTimeMillis());
        d.off = o.optInt("kyiv_offset_min", 120);
        d.map = o.optString("map", DEFAULT_MAP);
        d.site = o.optString("site", DEFAULT_SITE);
        JSONArray a = o.getJSONArray("queues");
        for (int i = 0; i < a.length(); i++) {
            JSONObject x = a.getJSONObject(i);
            Q q = new Q();
            q.name = x.getString("name");
            String s = x.optString("state", "unknown");
            q.state = "on".equals(s) ? 1 : "off".equals(s) ? 0 : -1;
            q.since = x.isNull("since") ? 0 : x.optLong("since", 0);
            q.today = iv(x.optJSONArray("today"));
            q.tomorrow = iv(x.optJSONArray("tomorrow"));
            JSONObject op = x.optJSONObject("ops");
            if (op != null) { q.opT = ops(op.optJSONArray("today")); q.opM = ops(op.optJSONArray("tomorrow")); }
            JSONObject cg = x.optJSONObject("chg");
            if (cg != null) { q.chT = chg(cg.optJSONObject("today")); q.chM = chg(cg.optJSONObject("tomorrow")); }
            d.qs.add(q);
        }
        return d;
    }
    private static int[][] iv(JSONArray a) throws Exception {
        if (a == null) return null;
        int[][] r = new int[a.length()][2];
        for (int i = 0; i < a.length(); i++) { JSONArray p = a.getJSONArray(i); r[i][0] = min(p.getString(0)); r[i][1] = min(p.getString(1)); }
        return r;
    }
    private static Op[] ops(JSONArray a) {
        List<Op> r = new ArrayList<>();
        for (int i = 0; a != null && i < a.length(); i++) {
            try {
                JSONArray p = a.getJSONArray(i); Op o = new Op();
                o.a = min(p.getString(0)); o.b = min(p.getString(1)); o.t = p.optString(2, ""); if (o.t.isEmpty()) o.t = "оперативні перемикання";
                if (o.a < o.b) r.add(o);
            } catch (Exception ignored) { }          // незрозумілий запис пропускаємо — решта даних важливіша
        }
        return r.toArray(NO_OPS);
    }
    /** Що триває зараз (m — хвилина доби) або null. */
    static Op opNow(Op[] l, int m) { for (Op o : l) if (o.a <= m && m < o.b) return o; return null; }
    /** «🔴 04:20–06:20 оперативні перемикання»; full = false — лише години: «🔴 04:20–06:20». */
    static String opsList(Op[] l, boolean full) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < l.length; i++) {
            b.append(b.length() == 0 ? "🔴 " : ", ").append(hm(l[i].a)).append("–").append(hm(l[i].b));
            if (full && (i + 1 == l.length || !l[i + 1].t.equals(l[i].t))) b.append(" ").append(l[i].t);
        }
        return b.toString();
    }
    /** Рядок тексту s, а за ним — роботи червоним (лише години). */
    static CharSequence withOps(String s, Op[] l) {
        if (l.length == 0) return s;
        android.text.SpannableStringBuilder b = new android.text.SpannableStringBuilder(s).append("  ");
        part(b, opsList(l, false), RED);
        return b;
    }
    private static Chg chg(JSONObject o) {
        if (o == null) return null;
        try {
            Chg c = new Chg();
            c.add = iv(o.optJSONArray("add")); c.rem = iv(o.optJSONArray("rem"));
            if (c.add == null) c.add = new int[0][]; if (c.rem == null) c.rem = new int[0][];
            c.at = o.optLong("at", 0);
            return c.add.length + c.rem.length > 0 ? c : null;
        } catch (Exception e) { return null; }
    }
    /** «✏️ змінено о 14:20: + 18:00–20:00 · − 10:00–12:00» — додане червоним, скасоване зеленим. */
    CharSequence chgText(Chg c, long nowMs) {
        android.text.SpannableStringBuilder b = new android.text.SpannableStringBuilder("✏️ змінено");
        if (c.at > 0) b.append(kyivDay(c.at) == kyivDay(nowMs) ? " о " : " " + ddmm(c.at) + " о ").append(hm(c.at));
        b.append(": ");
        if (c.add.length > 0) part(b, "+ " + list(c.add), 0xFFFF6B6B);
        if (c.add.length > 0 && c.rem.length > 0) b.append(" · ");
        if (c.rem.length > 0) part(b, "− " + list(c.rem), 0xFF3DDC84);
        return b;
    }
    private static void part(android.text.SpannableStringBuilder b, String t, int color) {
        int s = b.length(); b.append(t);
        b.setSpan(new android.text.style.ForegroundColorSpan(color), s, b.length(), 0);
        b.setSpan(new android.text.style.StyleSpan(android.graphics.Typeface.BOLD), s, b.length(), 0);
    }
    private static int min(String s) { String[] p = s.split(":"); return Integer.parseInt(p[0]) * 60 + Integer.parseInt(p[1]); }

    /** Останні отримані дані (або null, якщо ще нічого не завантажували). */
    static Data cached(Context c) {
        SharedPreferences p = prefs(c);
        String j = p.getString("data", null);
        Data d = null;
        if (j != null) { try { d = parse(j); } catch (Exception ignored) { } }
        if (d != null) { d.fetchedAt = p.getLong("fetched", 0); d.error = p.getString("error", null); }
        return d;
    }

    /** Завантажити свіжі дані з сервера. Повертає true, якщо вдалося. */
    static boolean fetch(Context c) {
        String u = url(c);
        String err = get(c, u);
        if (err != null && DEFAULT_URL.equals(u)) { String err2 = get(c, FALLBACK_URL); if (err2 == null) err = null; }   // запасне джерело — лише для звичайної адреси
        SharedPreferences.Editor e = prefs(c).edit();
        if (err == null) e.remove("error"); else e.putString("error", err);
        e.putLong("tried", System.currentTimeMillis()).apply();
        return err == null;
    }
    /** Завантажити з однієї адреси; null — вдалося (дані збережено), інакше — текст помилки. */
    private static String get(Context c, String u) {
        Net.Res r = Net.get(c, u);
        if (!r.ok || r.body == null) return r.msg;
        try { parse(r.body); } catch (Exception x) { return "сервер надіслав незрозумілі дані"; }
        prefs(c).edit().putString("data", r.body).putLong("fetched", System.currentTimeMillis()).apply();
        return null;
    }

    // ---------- час за Києвом (зсув приходить із сервера — працює навіть на старих телефонах без нових часових поясів) ----------
    int kyivMin(long ms) { long m = ms / 60000 + off; return (int) (((m % 1440) + 1440) % 1440); }
    long kyivDay(long ms) { long m = ms / 60000 + off; return m >= 0 ? m / 1440 : (m - 1439) / 1440; }
    String hm(long ms) { return hm(kyivMin(ms)); }
    static String hm(int m) { if (m >= 1440) return "24:00"; return (m / 60 < 10 ? "0" : "") + (m / 60) + ":" + (m % 60 < 10 ? "0" : "") + (m % 60); }
    String ddmm(long ms) {
        java.util.Calendar cal = java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("UTC"));
        cal.setTimeInMillis(ms + off * 60000L);
        int d = cal.get(java.util.Calendar.DAY_OF_MONTH), mo = cal.get(java.util.Calendar.MONTH) + 1;
        return (d < 10 ? "0" : "") + d + "." + (mo < 10 ? "0" : "") + mo;
    }
    /** Скільки діб минуло від моменту даних (після півночі «завтра» стає «сьогодні»). */
    int dayShift(long nowMs) { return (int) (kyivDay(nowMs) - kyivDay(now)); }

    static String list(int[][] iv) {
        if (iv == null) return "графіка ще немає";
        if (iv.length == 0) return "відключень немає";
        StringBuilder b = new StringBuilder();
        for (int[] x : iv) { if (b.length() > 0) b.append(", "); b.append(hm(x[0])).append("–").append(hm(x[1])); }
        return b.toString();
    }
}
