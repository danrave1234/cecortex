package com.cecortex.app;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import androidx.browser.customtabs.CustomTabsIntent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

/**
 * Device permissions for the web app, as {@code Capacitor.Plugins.CeceDevice}. The built-in
 * checkPermissions and requestPermissions report "microphone" as granted, prompt,
 * prompt-with-rationale, or denied (Android will not ask again). openAppSettings opens this
 * app's system settings page, the only place a refused permission can be turned back on.
 * openAuth runs a Google or Facebook sign-in in the system browser and returns its answer.
 */
@CapacitorPlugin(
    name = "CeceDevice",
    permissions = { @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }) }
)
public class CeceDevicePlugin extends Plugin {
    /** The server sends the browser to com.cecortex.app://oauth/<provider>?… (apps/web lib/connections/appReturn.ts). */
    private static final String RETURN_SCHEME = "com.cecortex.app";
    private static final String RETURN_HOST = "oauth";

    private String pendingAuthId;
    private final Handler main = new Handler(Looper.getMainLooper());

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", getContext().getPackageName(), null))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("This device has no app settings page.");
        }
    }

    /**
     * Google and Facebook refuse to sign in inside an app's web view, so the sign-in opens in a
     * Custom Tab (or the default browser). Resolves with the address it returned to, or with
     * cancelled when the user closed the browser.
     */
    @PluginMethod(returnType = PluginMethod.RETURN_PROMISE)
    public void openAuth(PluginCall call) {
        String url = call.getString("url", "");
        Uri uri = Uri.parse(url);
        if (!"https".equals(uri.getScheme())) {
            call.reject("Only https sign-in pages can be opened.");
            return;
        }
        finishPendingAuth(null);
        call.setKeepAlive(true);
        getBridge().saveCall(call);
        pendingAuthId = call.getCallbackId();
        try {
            new CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(getActivity(), uri);
        } catch (ActivityNotFoundException e) {
            finishPendingAuth(null);
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        Uri data = intent == null ? null : intent.getData();
        if (data != null && RETURN_SCHEME.equals(data.getScheme()) && RETURN_HOST.equals(data.getHost())) {
            finishPendingAuth(data.toString());
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (pendingAuthId == null) return;
        // Back in the app without an answer: the user closed the browser. The answer, when there
        // is one, arrives through onNewIntent before this, so a short wait covers slow devices.
        String waitingFor = pendingAuthId;
        main.postDelayed(() -> {
            if (waitingFor.equals(pendingAuthId)) finishPendingAuth(null);
        }, 1_500);
    }

    private void finishPendingAuth(String returnedUrl) {
        if (pendingAuthId == null) return;
        PluginCall call = getBridge().getSavedCall(pendingAuthId);
        pendingAuthId = null;
        if (call == null) return;
        JSObject result = new JSObject();
        if (returnedUrl != null) result.put("url", returnedUrl);
        else result.put("cancelled", true);
        call.resolve(result);
        getBridge().releaseCall(call);
    }
}
