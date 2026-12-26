package com.workerpayroll.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Re-schedules the daily attendance reminder after the phone restarts or the app is updated. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        try {
            ReminderScheduler.schedule(context, ReminderScheduler.getAlertTime(context));
        } catch (Exception e) {
            // ignore
        }
    }
}
