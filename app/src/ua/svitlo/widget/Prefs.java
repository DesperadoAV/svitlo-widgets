package ua.svitlo.widget;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;

/** Налаштування кожного віджета: які черги показувати і які картки розкриті. */
final class Prefs {
    private Prefs() {}
    /** «q_<віджет>»: MINE або нічого (віджет ще не налаштовували) — як «Мої черги»; "" — усі; інакше — свій список. */
    static final String MINE = "mine";
    /** null — показувати всі черги (і тоді, коли «Моїх» ще не обрано). */
    static List<String> selected(Context c, int id) {
        String s = Data.prefs(c).getString("q_" + id, MINE);
        return MINE.equals(s) ? (mine(c).isEmpty() ? null : mine(c)) : s.isEmpty() ? null : list(s);
    }
    static boolean follows(Context c, int id) { return MINE.equals(Data.prefs(c).getString("q_" + id, MINE)); }
    static void follow(Context c, int id) { Data.prefs(c).edit().putString("q_" + id, MINE).apply(); }
    static List<String> list(String s) { return s.isEmpty() ? new ArrayList<String>() : new ArrayList<>(Arrays.asList(s.split(","))); }

    // ---------- ⭐ Мої черги: один вибір на застосунок (сайт), сповіщення й віджет ----------
    static List<String> mine(Context c) { return list(Data.prefs(c).getString("mine", "")); }
    /** true — справді змінилось (віджети треба перемалювати). Уперше: віджет, де вручну вибрано ті самі черги, далі йде за «Моїми». */
    static boolean setMine(Context c, List<String> qs, int[] widgets) {
        SharedPreferences p = Data.prefs(c); boolean had = p.contains("mine");
        if (join(qs).equals(p.getString("mine", ""))) return false;
        if (!had) for (int id : widgets) { String s = p.getString("q_" + id, MINE); if (!MINE.equals(s) && !s.isEmpty() && new HashSet<>(list(s)).equals(new HashSet<>(qs))) follow(c, id); }
        p.edit().putString("mine", join(qs)).commit();
        return true;
    }
    /** Раз, після оновлення зі старої версії: віджети, яких не налаштовували, показували всі черги — хай показують і далі. */
    static void migrate(Context c, int[] widgets, int except) {
        SharedPreferences p = Data.prefs(c);
        if (p.contains("wmine")) return;
        boolean updated = false;
        try { android.content.pm.PackageInfo i = c.getPackageManager().getPackageInfo(c.getPackageName(), 0); updated = i.firstInstallTime != i.lastUpdateTime; } catch (Exception ignored) { }
        SharedPreferences.Editor e = p.edit().putBoolean("wmine", true);
        if (updated) for (int id : widgets) if (id != except && !p.contains("q_" + id)) e.putString("q_" + id, "");
        e.commit();
    }
    static void setSelected(Context c, int id, List<String> qs) { Data.prefs(c).edit().putString("q_" + id, qs == null ? "" : join(qs)).apply(); }
    static List<String> expanded(Context c, int id) {
        return list(Data.prefs(c).getString("x_" + id, ""));
    }
    static void toggleExpanded(Context c, int id, String q) {
        List<String> x = expanded(c, id);
        if (x.contains(q)) x.remove(q); else x.add(q);
        Data.prefs(c).edit().putString("x_" + id, join(x)).apply();
    }
    /** Темний фон під картками (інакше — прозорий). */
    static boolean dark(Context c, int id) { return Data.prefs(c).getBoolean("bg_" + id, false); }
    static void setDark(Context c, int id, boolean v) { Data.prefs(c).edit().putBoolean("bg_" + id, v).apply(); }
    static void forget(Context c, int id) { Data.prefs(c).edit().remove("q_" + id).remove("x_" + id).remove("bg_" + id).apply(); }
    static String join(List<String> l) { StringBuilder b = new StringBuilder(); for (String s : l) { if (b.length() > 0) b.append(','); b.append(s); } return b.toString(); }
}
