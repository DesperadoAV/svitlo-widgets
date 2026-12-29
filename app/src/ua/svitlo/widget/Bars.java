package ua.svitlo.widget;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;

/**
 * Смужка графіка на добу: жовте — світло є, сірі відрізки — планові відключення (графіка немає — темна смужка), біла риска — «зараз».
 * «Як раніше» (вибір на головному екрані, як і на сайті): темна смужка з помаранчевими відключеннями.
 * Роботи поза графіком (перемикання, аварійні, ремонтні) — червоні відрізки, в обох виглядах; де світла за графіком і так немає — лишається відключення.
 * Що вже минуло (зліва від «зараз») — тьмяне, щоб було видно наступне відключення (власник, 29.12).
 * Під смужкою — риски щогодини (біля 0·6·12·18·24 — довші) і години 0·6·12·18·24.
 * Графік змінили — рамка навколо зміненого відрізка: червона — додали відключення, зелена — скасували (як на картинках у каналах).
 * Малюється в розмір, у якому її покаже віджет (ширина картки × 22 dp), — щоб цифри не розтягувались і не розмивались.
 */
final class Bars {
    private Bars() {}
    static final int H_DP = 22;
    static final int YELLOW = 0xFFE3B81F, GREY = 0xFF5E6B78;      // світло є / відключення — як на сайті
    static final int TRACK = 0xFF2B3A48, ORANGE = 0xFFE8A33D;     // «як раніше»: темна смужка, помаранчеві відключення
    static final int ADD = 0xFFE53935, REM = 0xFF2EBD5F;          // рамки змін: додали відключення / скасували

    static final int PAST = 0x991F2C39;                           // поверх того, що минуло: колір картки, напівпрозорий
    static final int RED = 0xFFE53935;                            // роботи поза графіком: перемикання, аварійні, ремонтні

    /** Вибраний вигляд: true — «як раніше». */
    static boolean old(Context c) { return Data.prefs(c).getBoolean("bars_old", false); }
    static Bitmap draw(Context c, int[][] iv, int nowMin, float wDp, float dens) { return draw(iv, nowMin, wDp, dens, old(c), null, null); }
    static Bitmap draw(Context c, int[][] iv, int nowMin, float wDp, float dens, Data.Chg ch, Data.Op[] ops) { return draw(iv, nowMin, wDp, dens, old(c), ch, ops); }
    static Bitmap draw(int[][] iv, int nowMin, float wDp, float dens) { return draw(iv, nowMin, wDp, dens, false, null, null); }
    static Bitmap draw(int[][] iv, int nowMin, float wDp, float dens, boolean old) { return draw(iv, nowMin, wDp, dens, old, null, null); }

    /** wDp — ширина смужки в dp, dens — щільність екрана, old — вигляд «як раніше», ch — що змінилось (рамки) або null, ops — роботи поза графіком (червоні) або null. */
    static Bitmap draw(int[][] iv, int nowMin, float wDp, float dens, boolean old, Data.Chg ch, Data.Op[] ops) {
        int W = Math.max(200, Math.min(1400, Math.round(wDp * dens))), H = Math.max(24, Math.round(H_DP * dens));
        float d = H / (float) H_DP;                                   // пікселів на dp у самій картинці
        Bitmap b = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(b);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        float top = 1.6f * d, bh = 7f * d, r = bh / 2;                // над і під смужкою — місце для рамок змін
        RectF track = new RectF(0, top, W, top + bh);
        p.setColor(iv != null && !old ? YELLOW : TRACK);              // графік відомий — увесь день жовтий (світло), інакше — нейтральна
        c.drawRoundRect(track, r, r, p);
        c.save();
        Path clip = new Path(); clip.addRoundRect(track, r, r, Path.Direction.CW); c.clipPath(clip);
        if (ops != null) { p.setColor(RED); for (Data.Op o : ops) c.drawRect(o.a * W / 1440f, top, Math.min(1440, o.b) * W / 1440f, top + bh, p); }
        if (iv != null) {
            p.setColor(old ? ORANGE : GREY);
            for (int[] x : iv) c.drawRect(x[0] * W / 1440f, top, Math.min(1440, x[1]) * W / 1440f, top + bh, p);
        }
        if (iv != null && nowMin > 0) { p.setColor(PAST); c.drawRect(0, top, nowMin * W / 1440f, top + bh, p); }   // що минуло — тьмяне
        p.setColor(iv != null && !old ? 0x38000000 : 0x44FFFFFF);     // ледь помітні позначки 6, 12, 18
        for (int h = 6; h < 24; h += 6) c.drawRect(h * W / 24f - 0.5f * d, top, h * W / 24f + 0.5f * d, top + bh, p);
        c.restore();
        if (iv != null && ch != null) {                               // рамки змін — трохи ширші за смужку
            Paint f = new Paint(Paint.ANTI_ALIAS_FLAG); f.setStyle(Paint.Style.STROKE); f.setStrokeWidth(1.5f * d);
            for (int k = 0; k < 2; k++) {
                int[][] l = k == 0 ? ch.add : ch.rem; f.setColor(k == 0 ? ADD : REM);
                if (l != null) for (int[] x : l) {
                    float x0 = x[0] * W / 1440f + 0.75f * d, x1 = Math.max(x0 + 2f * d, Math.min(1440, x[1]) * W / 1440f - 0.75f * d);
                    c.drawRoundRect(new RectF(x0, top - 0.85f * d, x1, top + bh + 0.85f * d), 2f * d, 2f * d, f);
                }
            }
        }
        float ty = top + bh + 1.7f * d;                               // риски годин: щогодини, біля підписів — довша й світліша (власник, 28.12: має бути видно кожну годину)
        for (int h = 0; h <= 24; h++) {
            boolean big = h % 6 == 0; float tw = (big ? 1.5f : 1.1f) * d, x = Math.max(tw / 2, Math.min(W - tw / 2, h * W / 24f));
            p.setColor(big ? 0xFFE8EDF2 : 0xFFA9B7C9);
            c.drawRect(x - tw / 2, ty, x + tw / 2, ty + (big ? 4f : 3f) * d, p);   // не торкаються цифр
        }
        if (nowMin >= 0 && old) { p.setColor(0xFFFFFFFF); float x = nowMin * W / 1440f; c.drawRoundRect(new RectF(x - 1.5f * d, 0, x + 1.5f * d, top + bh + 1.5f * d), d, d, p); }
        else if (nowMin >= 0) {                                       // «зараз»: біла риска з темною облямівкою — видно і на жовтому, і на сірому
            float x = nowMin * W / 1440f;
            p.setColor(0xFF17212B); c.drawRoundRect(new RectF(x - 2.3f * d, 0, x + 2.3f * d, top + bh + 1.9f * d), 1.4f * d, 1.4f * d, p);
            p.setColor(0xFFFFFFFF); c.drawRoundRect(new RectF(x - 1.3f * d, 0.4f * d, x + 1.3f * d, top + bh + 1.3f * d), d, d, p);
        }
        p.setColor(0xFFA9B7C9); p.setTextSize(8.6f * d);
        for (int h = 0; h <= 24; h += 6) {                            // 0 — з лівого краю, 24 — з правого, решта — по центру позначки
            String t = String.valueOf(h);
            float tw = p.measureText(t), x = h * W / 24f - tw / 2;
            c.drawText(t, Math.max(0, Math.min(W - tw, x)), H - 0.5f * d, p);
        }
        return b;
    }
}
