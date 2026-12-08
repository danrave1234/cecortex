package com.cecortex.app.update;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;

/**
 * Lets the web app show the installed version and start an update check from its settings.
 * The offer, download and install happen in native dialogs (see {@link UpdateController}).
 * Available to JavaScript as {@code Capacitor.Plugins.AppUpdate}. iOS has no equivalent:
 * App Store and TestFlight builds are updated by the store.
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {

    @PluginMethod
    public void getInfo(PluginCall call) {
        JSObject result = new JSObject();
        result.put("versionName", UpdateController.installedVersionName());
        result.put("versionCode", UpdateController.installedVersionCode());
        result.put("updatesEnabled", UpdateController.updatesEnabled());
        call.resolve(result);
    }

    @PluginMethod
    public void checkForUpdate(PluginCall call) {
        if (getActivity() == null) {
            call.reject("The app is not in the foreground.");
            return;
        }
        UpdateController.get(getContext()).checkFromUser(getActivity(), (status, manifest, message) -> {
            JSObject result = new JSObject();
            result.put("status", status.name().toLowerCase(Locale.ROOT));
            if (manifest != null) result.put("latestVersion", manifest.versionName);
            if (message != null) result.put("message", message);
            call.resolve(result);
        });
    }
}
