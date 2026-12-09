package com.cecortex.app.calls;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import com.cecortex.app.MainActivity;
import java.lang.ref.WeakReference;

/**
 * Where every ring, answer, decline and hang-up goes, whichever screen or notification it came
 * from. The phone rings with a full-screen call notification; once answered, the conversation
 * runs in the app's web page (CeceCall.tsx) and a foreground service keeps the microphone
 * alive while the screen is off.
 */
public final class CallController {
    private static final String TAG = "CeceCalls";
    static final String ACTION_ANSWER = "com.cecortex.app.calls.ANSWER";
    private static final String PREFS = "cece_calls";
    /** An answer the page has not picked up yet is only good for as long as a person would wait. */
    private static final long ANSWER_VALID_MS = 120_000;

    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static WeakReference<CeceCallsPlugin> plugin = new WeakReference<>(null);
    private static WeakReference<Activity> incomingScreen = new WeakReference<>(null);
    private static IncomingCall ringing;

    private CallController() {}

    static void attach(CeceCallsPlugin p) {
        plugin = new WeakReference<>(p);
    }

    static void attachIncomingScreen(Activity activity) {
        incomingScreen = new WeakReference<>(activity);
    }

    /** A push asked the phone to ring. */
    static void ring(Context context, IncomingCall call) {
        long left = call.msLeftToRing();
        if (left <= 0) return;
        MAIN.post(() -> {
            ringing = call;
            CallNotifications.showIncoming(context, call);
            MAIN.postDelayed(() -> stopRinging(context, call.callId), left);
        });
    }

    /** The call was answered elsewhere, cancelled, or rang out. */
    static void stopRinging(Context context, String callId) {
        MAIN.post(() -> {
            if (ringing == null || !ringing.callId.equals(callId)) return;
            ringing = null;
            CallNotifications.cancelIncoming(context, callId);
            Activity screen = incomingScreen.get();
            if (screen != null) screen.finish();
        });
    }

    /** The intent that opens the app into an answered call. */
    static Intent answerIntent(Context context, IncomingCall call) {
        return new Intent(context, MainActivity.class)
            .setAction(ACTION_ANSWER)
            .putExtras(call.toBundle())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    }

    public static boolean isAnswerIntent(Intent intent) {
        return intent != null && ACTION_ANSWER.equals(intent.getAction()) && IncomingCall.fromIntent(intent) != null;
    }

    /**
     * MainActivity was opened by Answer. The page is told now if it is listening; otherwise it
     * reads the answer when it loads (takeAnsweredCall).
     */
    public static void answered(Context context, Intent intent) {
        IncomingCall call = IncomingCall.fromIntent(intent);
        if (call == null) return;
        // Consumed, so a later recreation of the activity does not answer the same call again.
        intent.setAction(Intent.ACTION_MAIN);
        stopRinging(context, call.callId);
        CeceCallsPlugin p = plugin.get();
        if (p != null && p.deliverAnswered(call)) return;
        prefs(context)
            .edit()
            .putString("answered_call", call.callId)
            .putString("answered_tenant", call.tenant)
            .putLong("answered_at", System.currentTimeMillis())
            .apply();
    }

    /** The answered call the page has not started yet, once. Null if none or too old. */
    static IncomingCall takeAnswered(Context context) {
        SharedPreferences p = prefs(context);
        String callId = p.getString("answered_call", null);
        String tenant = p.getString("answered_tenant", null);
        long at = p.getLong("answered_at", 0);
        p.edit().remove("answered_call").remove("answered_tenant").remove("answered_at").apply();
        if (callId == null || tenant == null || System.currentTimeMillis() - at > ANSWER_VALID_MS) return null;
        return new IncomingCall(callId, tenant, "Cece", "", 0);
    }

    /** Declined on the ringing screen or the notification. The server is told, so other phones stop. */
    static void declined(Context context, IncomingCall call) {
        stopRinging(context, call.callId);
        ServerReport.callAction(context, call, "decline");
    }

    /** The page started the conversation: keep the microphone working with the screen off. */
    static void conversationStarted(Context context, String callId) {
        try {
            OngoingCallService.start(context, callId);
        } catch (RuntimeException e) {
            // Without the service the call still works while the app is on screen.
            Log.w(TAG, "Could not keep the call running in the background", e);
        }
    }

    static void conversationEnded(Context context, String callId) {
        OngoingCallService.stop(context);
        stopRinging(context, callId);
    }

    /** "End" on the ongoing-call notification: the page hangs up; without the page, the call just stops. */
    static void hangUpFromNotification(Context context) {
        CeceCallsPlugin p = plugin.get();
        if (p == null || !p.deliverHangUp()) OngoingCallService.stop(context);
    }

    static void tokenChanged() {
        CeceCallsPlugin p = plugin.get();
        if (p != null) p.deliverTokenChanged();
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
