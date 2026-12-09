package com.cecortex.app.calls;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import com.cecortex.app.MainActivity;

/** The incoming-call notification (full screen over the lock screen) and the one shown during a call. */
final class CallNotifications {
    static final String CHANNEL_INCOMING = "cece_calls_incoming";
    static final String CHANNEL_ONGOING = "cece_calls_ongoing";
    static final int ONGOING_ID = 0x0CEC0001;

    private CallNotifications() {}

    static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel incoming = new NotificationChannel(CHANNEL_INCOMING, "Calls from Cece", NotificationManager.IMPORTANCE_HIGH);
        incoming.setDescription("Cece rings you when something urgent comes in.");
        incoming.setSound(
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
            new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()
        );
        incoming.enableVibration(true);
        incoming.setVibrationPattern(new long[] { 0, 800, 600, 800, 600 });
        incoming.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(incoming);

        NotificationChannel ongoing = new NotificationChannel(CHANNEL_ONGOING, "Call in progress", NotificationManager.IMPORTANCE_LOW);
        ongoing.setDescription("Shown while you are on a call with Cece.");
        nm.createNotificationChannel(ongoing);
    }

    private static int flags() {
        return PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
    }

    static void showIncoming(Context context, IncomingCall call) {
        ensureChannels(context);
        int id = call.notificationId();
        Person caller = new Person.Builder().setName(call.caller).setImportant(true).build();

        PendingIntent answer = PendingIntent.getActivity(context, id, CallController.answerIntent(context, call), flags());
        PendingIntent decline = PendingIntent.getBroadcast(
            context,
            id + 1,
            new Intent(context, CallActionReceiver.class).setAction(CallActionReceiver.ACTION_DECLINE).putExtras(call.toBundle()),
            flags()
        );
        PendingIntent fullScreen = PendingIntent.getActivity(
            context,
            id + 2,
            new Intent(context, IncomingCallActivity.class)
                .putExtras(call.toBundle())
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION),
            flags()
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_INCOMING)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle(call.caller)
            .setContentText(call.line.isEmpty() ? "Incoming call" : call.line)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setContentIntent(fullScreen)
            // Full screen over the lock screen when allowed (Android 14+ asks the user); a heads-up otherwise.
            .setFullScreenIntent(fullScreen, true)
            .setTimeoutAfter(Math.max(1_000, call.msLeftToRing()))
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, decline, answer));
        Notification notification = builder.build();
        // Rings until answered, declined or timed out, like a phone call.
        notification.flags |= Notification.FLAG_INSISTENT;
        try {
            NotificationManagerCompat.from(context).notify(id, notification);
        } catch (SecurityException e) {
            // Notifications are not allowed: the phone cannot ring. The page says how to allow them.
        }
    }

    static void cancelIncoming(Context context, String callId) {
        NotificationManagerCompat.from(context).cancel(new IncomingCall(callId, "", "", "", 0).notificationId());
    }

    static Notification ongoing(Context context) {
        ensureChannels(context);
        Person caller = new Person.Builder().setName("Cece").setImportant(true).build();
        PendingIntent open = PendingIntent.getActivity(
            context,
            ONGOING_ID,
            new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP),
            flags()
        );
        PendingIntent hangUp = PendingIntent.getBroadcast(
            context,
            ONGOING_ID + 1,
            new Intent(context, CallActionReceiver.class).setAction(CallActionReceiver.ACTION_HANG_UP),
            flags()
        );
        return new NotificationCompat.Builder(context, CHANNEL_ONGOING)
            .setSmallIcon(android.R.drawable.sym_action_call)
            .setContentTitle("On a call with Cece")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setContentIntent(open)
            .setStyle(NotificationCompat.CallStyle.forOngoingCall(caller, hangUp))
            .build();
    }
}
