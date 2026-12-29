package ua.svitlo.widget;

import android.app.Activity;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.Switch;
import android.widget.TextView;

/** Дрібні помічники для екранів (без бібліотек — працює й на Android 4.4). */
final class Ui {
    private Ui() {}
    static final int BG = 0xFF0F161D, CARD = 0xFF17212B, LINE = 0xFF2A3846, ACCENT = 0xFFF39C12, PICK = 0xFFFFD43B, INK = 0xFF17212B, TEXT = 0xFFE8EDF2, HINT = 0xFF9FABB8;   // як темний вигляд сайту
    /** Android 15+: вікно на весь екран — додаємо до відступів висоту рядка стану й кнопок унизу (на старих Android вони 0). */
    static void insets(android.view.View v, final int l, final int t, final int r, final int b) {
        v.setPadding(l, t, r, b);
        if (android.os.Build.VERSION.SDK_INT < 20) return;
        v.setOnApplyWindowInsetsListener(new android.view.View.OnApplyWindowInsetsListener() {
            @Override public android.view.WindowInsets onApplyWindowInsets(android.view.View x, android.view.WindowInsets in) {
                x.setPadding(l + in.getSystemWindowInsetLeft(), t + in.getSystemWindowInsetTop(), r + in.getSystemWindowInsetRight(), b + in.getSystemWindowInsetBottom());
                return in.consumeSystemWindowInsets();
            }
        });
    }
    /** Текст кнопки — в один рядок: не влазить — шрифт дрібнішає (до 9 sp), а не обрізається. Працює на всіх Android. */
    static void fit(final TextView b, final float sp) {
        b.setMaxLines(1); b.setTextSize(sp);
        b.post(new Runnable() { @Override public void run() {
            float w = b.getWidth() - b.getPaddingLeft() - b.getPaddingRight(), dens = b.getResources().getDisplayMetrics().scaledDensity;
            if (w <= 0) return;
            android.text.TextPaint p = new android.text.TextPaint(b.getPaint());
            float s = sp;
            for (; s > 9; s -= 0.5f) { p.setTextSize(s * dens); if (p.measureText(b.getText().toString()) <= w) break; }
            if (s != sp) b.setTextSize(s);
        } });
    }
    static int dp(Activity a, float v) { return Math.round(v * a.getResources().getDisplayMetrics().density); }
    static TextView text(Activity a, ViewGroup parent, String s, float sp, int color, boolean bold) {
        TextView t = new TextView(a); t.setText(s); t.setTextSize(sp); t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        parent.addView(t, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return t;
    }
    static Button button(Activity a, ViewGroup parent, String s, int color, float weight) {
        Button b = new Button(a); b.setText(s); b.setTextColor(0xFFFFFFFF); b.setTextSize(15); b.setAllCaps(false); b.setGravity(Gravity.CENTER);
        GradientDrawable g = new GradientDrawable(); g.setColor(color); g.setCornerRadius(dp(a, 10)); b.setBackgroundDrawable(g);
        int p = dp(a, 10); b.setPadding(p, p, p, p);
        LinearLayout.LayoutParams lp = weight > 0 ? new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, weight) : new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(dp(a, 4), dp(a, 4), dp(a, 4), dp(a, 4));
        parent.addView(b, lp);
        return b;
    }
    static LinearLayout box(Activity a, ViewGroup parent) {
        LinearLayout c = new LinearLayout(a); c.setOrientation(LinearLayout.VERTICAL);
        GradientDrawable g = new GradientDrawable(); g.setColor(CARD); g.setCornerRadius(dp(a, 14)); g.setStroke(dp(a, 1), LINE); c.setBackgroundDrawable(g);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT); lp.setMargins(0, dp(a, 12), 0, 0);
        parent.addView(c, lp);
        return c;
    }
    /** Рядок із перемикачем: назва й дрібний підпис ; натискати можна на весь рядок. */
    static Switch sw(Activity a, ViewGroup parent, String title, String sub, boolean on) {
        LinearLayout r = new LinearLayout(a), t = new LinearLayout(a); r.setGravity(Gravity.CENTER_VERTICAL); t.setOrientation(LinearLayout.VERTICAL);
        r.setPadding(dp(a, 14), dp(a, 12), dp(a, 14), dp(a, 12));
        text(a, t, title, 16, TEXT, true); text(a, t, sub, 14, HINT, false);
        r.addView(t, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        final Switch w = new Switch(a); w.setChecked(on); w.setContentDescription(title); r.addView(w);
        r.setOnClickListener(new android.view.View.OnClickListener() { @Override public void onClick(android.view.View v) { w.toggle(); } });
        parent.addView(r, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return w;
    }
}
