package com.cecortex.app.calls;

import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;

/**
 * Runs while the user is on a call with Cece, so the microphone and her voice keep working
 * when the screen turns off or the user switches apps. Started only after the user answered,
 * with the app on screen, which Android requires for a microphone service.
 */
public class OngoingCallService extends Service {
    private static final String EXTRA_CALL_ID = "cece_call_id";

    static void start(Context context, String callId) {
        ContextCompat.startForegroundService(context, new Intent(context, OngoingCallService.class).putExtra(EXTRA_CALL_ID, callId));
    }

    static void stop(Context context) {
        context.stopService(new Intent(context, OngoingCallService.class));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE : 0;
        ServiceCompat.startForeground(this, CallNotifications.ONGOING_ID, CallNotifications.ongoing(this), type);
        // If Android ends the app, the call ended with it; nothing to restart.
        return START_NOT_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
