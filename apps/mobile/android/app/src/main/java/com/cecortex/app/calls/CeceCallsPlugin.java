package com.cecortex.app.calls;

import android.Manifest;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.cecortex.app.BuildConfig;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;

/**
 * Calls from Cece, as {@code Capacitor.Plugins.CeceCalls} for the web page
 * (apps/web/src/lib/calls/client.ts). It reports whether this phone can ring and its push
 * token, asks for the permissions a ringing call needs, and passes answers to the page.
 */
@CapacitorPlugin(
    name = "CeceCalls",
    permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) }
)
public class CeceCallsPlugin extends Plugin {

    @Override
    public void load() {
        CallNotifications.ensureChannels(getContext());
        CallController.attach(this);
    }

    private boolean pushConfigured() {
        // Without google-services.json at build time Firebase is not set up and nothing can ring.
        return !FirebaseApp.getApps(getContext()).isEmpty();
    }

    private String notificationState() {
        boolean enabled = androidx.core.app.NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return enabled ? "granted" : "denied";
        PermissionState state = getPermissionState("notifications");
        if (state == PermissionState.GRANTED) return enabled ? "granted" : "denied";
        return state == PermissionState.DENIED ? "denied" : "prompt";
    }

    private boolean fullScreenAllowed() {
        if (Build.VERSION.SDK_INT < 34) return true;
        NotificationManager nm = getContext().getSystemService(NotificationManager.class);
        return nm != null && nm.canUseFullScreenIntent();
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject status = new JSObject();
        status.put("supported", true);
        status.put("kind", "fcm");
        status.put("pushConfigured", pushConfigured());
        status.put("notifications", notificationState());
        status.put("fullScreen", fullScreenAllowed());
        status.put("appVersion", BuildConfig.VERSION_NAME);
        status.put("deviceName", (Build.MANUFACTURER + " " + Build.MODEL).trim());
        if (!pushConfigured()) {
            call.resolve(status);
            return;
        }
        FirebaseMessaging.getInstance()
            .getToken()
            .addOnCompleteListener(task -> {
                if (task.isSuccessful() && task.getResult() != null) status.put("token", task.getResult());
                call.resolve(status);
            });
    }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || getPermissionState("notifications") == PermissionState.GRANTED) {
            resolveNotifications(call);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsAnswered");
    }

    @PermissionCallback
    private void notificationsAnswered(PluginCall call) {
        resolveNotifications(call);
    }

    private void resolveNotifications(PluginCall call) {
        JSObject result = new JSObject();
        result.put("notifications", notificationState());
        call.resolve(result);
    }

    /** Android 14+: the page where the user lets calls fill the screen over the lock screen. */
    @PluginMethod
    public void openFullScreenSettings(PluginCall call) {
        Intent intent = Build.VERSION.SDK_INT >= 34
            ? new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.fromParts("package", getContext().getPackageName(), null))
            : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null));
        try {
            getActivity().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("This phone has no such settings page.");
        }
    }

    @PluginMethod
    public void takeAnsweredCall(PluginCall call) {
        IncomingCall answered = CallController.takeAnswered(getContext());
        JSObject result = new JSObject();
        if (answered != null) {
            result.put("callId", answered.callId);
            result.put("tenant", answered.tenant);
        }
        call.resolve(result);
    }

    @PluginMethod
    public void callStarted(PluginCall call) {
        String callId = call.getString("callId");
        if (callId == null) {
            call.reject("callId is required");
            return;
        }
        CallController.conversationStarted(getContext(), callId);
        call.resolve();
    }

    @PluginMethod
    public void callEnded(PluginCall call) {
        String callId = call.getString("callId", "");
        CallController.conversationEnded(getContext(), callId);
        // The app no longer needs to show over the lock screen once the call is over.
        getActivity().runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                getActivity().setShowWhenLocked(false);
                getActivity().setTurnScreenOn(false);
            }
        });
        call.resolve();
    }

    /** True when the page is listening and took the answer; otherwise it is kept for takeAnsweredCall. */
    boolean deliverAnswered(IncomingCall answered) {
        if (!hasListeners("callAnswered")) return false;
        JSObject data = new JSObject();
        data.put("callId", answered.callId);
        data.put("tenant", answered.tenant);
        notifyListeners("callAnswered", data);
        return true;
    }

    boolean deliverHangUp() {
        if (!hasListeners("hangUp")) return false;
        notifyListeners("hangUp", new JSObject());
        return true;
    }

    void deliverTokenChanged() {
        notifyListeners("tokenChanged", new JSObject());
    }
}
