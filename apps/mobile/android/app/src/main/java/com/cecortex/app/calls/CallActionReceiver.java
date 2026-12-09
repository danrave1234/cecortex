package com.cecortex.app.calls;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Decline on the ringing notification, and End on the ongoing-call notification. */
public class CallActionReceiver extends BroadcastReceiver {
    static final String ACTION_DECLINE = "com.cecortex.app.calls.DECLINE";
    static final String ACTION_HANG_UP = "com.cecortex.app.calls.HANG_UP";

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (ACTION_DECLINE.equals(action)) {
            IncomingCall call = IncomingCall.fromIntent(intent);
            if (call != null) {
                PendingResult pending = goAsync();
                CallController.declined(context, call);
                // The report to the server runs on its own thread; give it a moment before the receiver ends.
                new Thread(() -> {
                    try {
                        Thread.sleep(3_000);
                    } catch (InterruptedException ignored) {
                        Thread.currentThread().interrupt();
                    }
                    pending.finish();
                }).start();
            }
        } else if (ACTION_HANG_UP.equals(action)) {
            CallController.hangUpFromNotification(context);
        }
    }
}
