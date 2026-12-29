package ua.svitlo.widget;

import android.app.Activity;
import android.appwidget.AppWidgetHostView;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.CompoundButton;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;

/**
 * Налаштування віджета: зразок, «Мої черги» (як у застосунку) або окремі черги, темне тло.
 * Відкривається, коли віджет додають на робочий стіл, і з кнопки ⚙ на віджеті.
 * Новий віджет, а «Моїх черг» ще немає — вибрані тут черги й стають «Моїми» (у застосунку теж).
 */
public class ConfigActivity extends Activity {
    static final int DEMO = -7;                                    // окремі налаштування для зразка вгорі
    int id = AppWidgetManager.INVALID_APPWIDGET_ID; boolean first;
    final List<String> names = new ArrayList<>(), sel = new ArrayList<>();
    LinearLayout pick, grid; FrameLayout demo; TextView hint, note; Switch mine, dark;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        setResult(RESULT_CANCELED);
        id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) { finish(); return; }
        Prefs.migrate(this, CardsWidget.ids(this), id);
        List<String> my = Prefs.mine(this), own = Prefs.selected(this, id);
        boolean fresh = AppWidgetManager.ACTION_APPWIDGET_CONFIGURE.equals(getIntent().getAction()) && !Data.prefs(this).contains("q_" + id);
        first = fresh && my.isEmpty();
        if (Prefs.follows(this, id)) sel.addAll(my); else if (own != null) sel.addAll(own);
        final boolean all = own == null && !first;                   // віджет показує всі черги — усі й позначено

        ScrollView sv = new ScrollView(this); sv.setBackgroundColor(Ui.BG); Ui.insets(sv, 0, 0, 0, 0);
        LinearLayout root = new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL);
        int p = Ui.dp(this, 16); root.setPadding(p, p, p, p);
        sv.addView(root, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        Ui.text(this, root, "Віджет", 24, Ui.TEXT, true);
        demo = new FrameLayout(this); demo.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        android.graphics.drawable.GradientDrawable wall = new android.graphics.drawable.GradientDrawable(); wall.setColor(0xFF2F4B63); wall.setCornerRadius(Ui.dp(this, 14)); demo.setBackgroundDrawable(wall);
        demo.setPadding(Ui.dp(this, 10), Ui.dp(this, 10), Ui.dp(this, 10), Ui.dp(this, 10));
        LinearLayout.LayoutParams dl = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT); dl.setMargins(0, Ui.dp(this, 12), 0, 0); root.addView(demo, dl);

        LinearLayout box = Ui.box(this, root);
        mine = Ui.sw(this, box, "⭐ Мої черги", my.isEmpty() ? "у застосунку ще не обрано — показано всі" : Prefs.join(my).replace(",", ", ") + " — як у застосунку", Prefs.follows(this, id) && !first);
        if (first) ((View) mine.getParent()).setVisibility(View.GONE);
        dark = Ui.sw(this, box, "Темне тло", "інакше — прозоре", Prefs.dark(this, id));

        hint = Ui.text(this, root, "Потрібні інші черги лише для цього віджета? Вимкніть «Мої черги» і оберіть окремо.", 14, Ui.HINT, false); hint.setPadding(Ui.dp(this, 4), Ui.dp(this, 10), Ui.dp(this, 4), Ui.dp(this, 4));
        pick = Ui.box(this, root); pick.setPadding(Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10), Ui.dp(this, 10));
        Ui.text(this, pick, first ? "Оберіть свої черги" : "Черги лише для цього віджета", 16, Ui.TEXT, true).setPadding(Ui.dp(this, 4), 0, 0, 0);
        if (first) Ui.text(this, pick, "Можна кілька: дім, робота, батьки. Вони діятимуть і в застосунку.", 14, Ui.HINT, false).setPadding(Ui.dp(this, 4), Ui.dp(this, 2), 0, Ui.dp(this, 4));
        grid = new LinearLayout(this); grid.setOrientation(LinearLayout.VERTICAL); pick.addView(grid);
        Ui.button(this, pick, "Усі черги", Ui.LINE, 0).setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { sel.clear(); sel.addAll(names); show(); } });
        note = Ui.text(this, root, "", 14, 0xFFFF9F43, false); note.setPadding(Ui.dp(this, 4), Ui.dp(this, 8), 0, 0);

        Button go = Ui.button(this, root, fresh ? "Додати віджет" : "Зберегти", Ui.ACCENT, 0); go.setTextColor(Ui.INK); go.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        go.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { save(); } });
        Ui.button(this, root, "🔔 Сповіщення про світло…", Ui.CARD, 0).setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { startActivity(new Intent(ConfigActivity.this, NotifyActivity.class)); } });
        Ui.text(this, root, "На віджеті натисніть на чергу — розкриється графік на сьогодні й завтра. Розмір можна змінити, затиснувши віджет пальцем: великий — картки з графіками; смужка в один ряд — сьогодні й завтра для однієї черги, решта гортанням (Android 12 і новіші); вузький — кольорові квадратики: зелений — світло є, червоний — немає. Натисніть назву або квадратик — відкриється застосунок.", 13, Ui.HINT, false).setPadding(Ui.dp(this, 4), Ui.dp(this, 12), Ui.dp(this, 4), 0);
        setContentView(sv);
        CompoundButton.OnCheckedChangeListener ch = new CompoundButton.OnCheckedChangeListener() { @Override public void onCheckedChanged(CompoundButton x, boolean y) { show(); } };
        mine.setOnCheckedChangeListener(ch); dark.setOnCheckedChangeListener(ch);
        fill(all);
        if (Data.cached(this) == null) new Thread(new Runnable() { @Override public void run() {
            Data.fetch(ConfigActivity.this);
            runOnUiThread(new Runnable() { @Override public void run() { fill(all && sel.size() == names.size()); } });
        } }).start();
    }

    void fill(boolean all) {
        Data d = Data.cached(this); names.clear();
        if (d != null) for (Data.Q q : d.qs) names.add(q.name); else names.addAll(java.util.Arrays.asList(Data.DEFAULT_QUEUES));
        if (all) { sel.clear(); sel.addAll(names); }
        show();
    }

    /** Кнопки черг (по 3 в ряд, як на сайті) і зразок — за тим, що зараз вибрано. */
    void show() {
        pick.setVisibility(mine.isChecked() ? View.GONE : View.VISIBLE); hint.setVisibility(mine.isChecked() ? View.VISIBLE : View.GONE);
        note.setText(Data.cached(this) == null ? "Список черг — стандартний (немає зв'язку з сервером)." : "");
        grid.removeAllViews(); LinearLayout row = null;
        for (int i = 0; i < names.size(); i++) {
            if (i % 3 == 0) { row = new LinearLayout(this); grid.addView(row); }
            final String n = names.get(i); boolean on = sel.contains(n);
            Button x = Ui.button(this, row, (on ? "✓ " : "") + n, on ? Ui.PICK : Ui.BG, 1); x.setTextColor(on ? Ui.INK : Ui.TEXT); x.setMinWidth(0); x.setMinimumWidth(0);
            x.setContentDescription("Черга " + n + (on ? ", вибрано" : ""));
            x.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { if (!sel.remove(n)) sel.add(n); show(); } });
        }
        for (int k = names.size() % 3; k > 0 && k < 3; k++) row.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1));

        if (mine.isChecked()) Prefs.follow(this, DEMO); else Prefs.setSelected(this, DEMO, sel.isEmpty() || sel.size() == names.size() ? null : sel);
        Prefs.setDark(this, DEMO, dark.isChecked());
        android.util.DisplayMetrics dm = getResources().getDisplayMetrics();
        int w = Math.round(dm.widthPixels / dm.density) - 52, h = 170;
        AppWidgetHostView host = new AppWidgetHostView(this) { @Override public boolean dispatchTouchEvent(android.view.MotionEvent e) { return false; } };   // зразок — лише подивитись
        host.addView(CardsWidget.buildSized(this, DEMO, false, w, h).apply(this, host), new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        demo.removeAllViews(); demo.addView(host, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(this, h)));
        android.util.Log.i("SvitloConfig", "config first " + first + " mine " + mine.isChecked() + " sel " + sel + " dark " + dark.isChecked());
    }

    void save() {
        List<String> l = new ArrayList<>(); for (String n : names) if (sel.contains(n)) l.add(n);
        if (mine.isChecked()) Prefs.follow(this, id);
        else if (l.isEmpty()) { note.setText("Виберіть хоча б одну чергу."); return; }
        else if (l.size() == names.size()) Prefs.setSelected(this, id, null);
        else if (first) { Prefs.setMine(this, l, CardsWidget.ids(this)); Prefs.follow(this, id); }
        else Prefs.setSelected(this, id, l);
        Prefs.setDark(this, id, dark.isChecked());
        android.util.Log.i("SvitloConfig", "saved follow " + Prefs.follows(this, id) + " shows " + Prefs.selected(this, id) + " mine " + Prefs.mine(this));
        CardsWidget.updateAll(this);
        if (Data.cached(this) == null) CardsWidget.fetchAsync(this, null);
        setResult(RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id));
        finish();
    }
}
