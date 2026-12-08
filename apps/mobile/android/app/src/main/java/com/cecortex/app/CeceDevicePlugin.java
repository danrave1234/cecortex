package com.cecortex.app;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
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
 */
@CapacitorPlugin(
    name = "CeceDevice",
    permissions = { @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }) }
)
public class CeceDevicePlugin extends Plugin {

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
}
