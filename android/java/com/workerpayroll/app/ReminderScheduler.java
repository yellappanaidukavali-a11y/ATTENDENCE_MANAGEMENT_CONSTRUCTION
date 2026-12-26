package com.workerpayroll.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import java.util.Calendar;

/** Shared preferences, daily alarm scheduling and Android notifications for WorkerPayroll. */
class ReminderScheduler {
    static final String PREFS = "wp_prefs";
    static final String KEY_URL = "server_url";
    static final String KEY_ALERT_TIME = "alert_time";
    // Default Wi-Fi address of the computer running the WorkerPayroll server.
    // It can be changed inside the app: menu (⋮) → "Change server address".
    static final String DEFAULT_URL = "http://192.168.29.68:3000/";
    static final String DEFAULT_ALERT_TIME = "20:00";

    private static final String CHANNEL_ID = "daily_attendance";
    private static final int ALARM_REQUEST = 1001;
    private static final int OPEN_REQUEST = 1002;
    private static final int NOTIFICATION_ID = 2001;

    static boolean validTime(String s) {
        return s != null && s.matches("([01]\\d|2[0-3]):[0-5]\\d");
    }

    static String normalizeUrl(String raw) {
        String u = raw == null ? "" : raw.trim();
        if (u.isEmpty()) u = DEFAULT_URL;
        if (!u.startsWith("http://") && !u.startsWith("https://")) u = "http://" + u;
        if (!u.endsWith("/")) u = u + "/";
        return u;
    }

    static String getServerUrl(Context c) {
        SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        return normalizeUrl(p.getString(KEY_URL, DEFAULT_URL));
    }

    static void setServerUrl(Context c, String url) {
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_URL, normalizeUrl(url)).apply();
    }

    static String getAlertTime(Context c) {
        SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String t = p.getString(KEY_ALERT_TIME, DEFAULT_ALERT_TIME);
        return validTime(t) ? t : DEFAULT_ALERT_TIME;
    }

    static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Daily attendance", NotificationManager.IMPORTANCE_DEFAULT);
                ch.setDescription("Daily attendance summary and reminder");
                nm.createNotificationChannel(ch);
            }
        }
    }

    /** Schedule a repeating daily alarm at "HH:MM" (local time). Inexact so no special exact-alarm permission is needed. */
    static void schedule(Context c, String hhmm) {
        String t = validTime(hhmm) ? hhmm : DEFAULT_ALERT_TIME;
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_ALERT_TIME, t).apply();
        int hour = Integer.parseInt(t.substring(0, 2));
        int minute = Integer.parseInt(t.substring(3, 5));

        Calendar next = Calendar.getInstance();
        next.set(Calendar.HOUR_OF_DAY, hour);
        next.set(Calendar.MINUTE, minute);
        next.set(Calendar.SECOND, 0);
        next.set(Calendar.MILLISECOND, 0);
        if (next.getTimeInMillis() <= System.currentTimeMillis()) next.add(Calendar.DAY_OF_YEAR, 1);

        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;

        Intent intent = new Intent(c, DailyReminderReceiver.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getBroadcast(c, ALARM_REQUEST, intent, flags);
        try {
            am.setInexactRepeating(AlarmManager.RTC_WAKEUP, next.getTimeInMillis(), AlarmManager.INTERVAL_DAY, pi);
        } catch (Exception e) {
            // ignore — the in-app alert still works
        }
    }

    static void showNotification(Context c, String title, String body) {
        ensureChannel(c);
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        Intent open = new Intent(c, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent content = PendingIntent.getActivity(c, OPEN_REQUEST, open, flags);

        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) b = new Notification.Builder(c, CHANNEL_ID);
        else b = new Notification.Builder(c);

        b.setSmallIcon(R.drawable.ic_stat_workerpayroll)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new Notification.BigTextStyle().bigText(body))
            .setContentIntent(content)
            .setAutoCancel(true)
            .setShowWhen(true);
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_DEFAULT);
        nm.notify(NOTIFICATION_ID, b.build());
    }
}
