package com.workerpayroll.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Fires once a day at the configured alert time.
 * Reads today's attendance counts from the WorkerPayroll server and posts a phone notification.
 */
public class DailyReminderReceiver extends BroadcastReceiver {
    private static final String TITLE = "WorkerPayroll — Today's attendance / ఈ రోజు హాజరు";

    @Override
    public void onReceive(final Context context, Intent intent) {
        final PendingResult pendingResult = goAsync();
        final Context appContext = context.getApplicationContext();
        new Thread(new Runnable() {
            @Override
            public void run() {
                String body = null;
                HttpURLConnection conn = null;
                try {
                    URL url = new URL(ReminderScheduler.getServerUrl(appContext) + "api/stats");
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setConnectTimeout(5000);
                    conn.setReadTimeout(5000);
                    conn.setRequestMethod("GET");
                    if (conn.getResponseCode() == 200) {
                        StringBuilder sb = new StringBuilder();
                        BufferedReader r = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
                        String line;
                        while ((line = r.readLine()) != null) sb.append(line);
                        r.close();
                        JSONObject s = new JSONObject(sb.toString());
                        int present = s.optInt("presentToday", 0);
                        int absent = s.optInt("absentToday", 0);
                        int half = s.optInt("halfToday", 0);
                        int total = s.optInt("totalWorkers", 0);
                        int notMarked = Math.max(0, total - (present + absent + half));
                        if (total == 0) {
                            body = "No workers added yet. Open WorkerPayroll to add workers.\nఇంకా కార్మికులు లేరు. కార్మికులను జోడించండి.";
                        } else {
                            body = "Present: " + present + " · Absent: " + absent + " · Half Day: " + half
                                + " · Not marked: " + notMarked + " · Total: " + total
                                + "\nహాజరు: " + present + " · లేనివారు: " + absent + " · అర్ధరోజు: " + half
                                + " · గుర్తించలేదు: " + notMarked + " · మొత్తం: " + total;
                        }
                    }
                } catch (Exception e) {
                    // Server unreachable or login required → generic daily reminder below
                } finally {
                    if (conn != null) conn.disconnect();
                }
                if (body == null) {
                    body = "Open WorkerPayroll to check or update today's attendance.\nఈ రోజు హాజరును చూడటానికి లేదా నమోదు చేయటానికి యాప్ తెరవండి.";
                }
                try {
                    ReminderScheduler.showNotification(appContext, TITLE, body);
                } catch (Exception e) {
                    // ignore
                }
                try {
                    pendingResult.finish();
                } catch (Exception e) {
                    // ignore
                }
            }
        }, "wp-daily-reminder").start();
    }
}
