package com.cecortex.app.update;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.view.Gravity;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import androidx.core.content.FileProvider;
import com.cecortex.app.BuildConfig;
import java.io.File;
import java.io.IOException;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * The in-app update flow on Android: check the latest GitHub release, offer it, download it
 * (resuming and reusing earlier downloads through {@link UpdateDownloader}) and hand the
 * verified APK to the system installer.
 *
 * Android always asks the user to confirm an install, so the app can only offer the update.
 * If the user backs out at any point, the downloaded file stays, and the next offer installs
 * it straight away.
 */
public final class UpdateController {

    public enum CheckStatus { UP_TO_DATE, UPDATE_AVAILABLE, DISABLED, ERROR }

    public interface CheckCallback {
        void onResult(CheckStatus status, UpdateManifest manifest, String message);
    }

    private static final String TAG = "CeCortexUpdate";
    private static final String PREFS = "cecortex_updates";
    private static final String PREF_SNOOZED_VERSION = "snoozedVersion";
    private static final String PREF_SNOOZED_AT = "snoozedAt";
    /** "Later" hides the launch prompt for this long; a check from settings ignores it. */
    private static final long SNOOZE_MS = 24L * 60 * 60 * 1000;

    private static UpdateController instance;

    private final Context appContext;
    private final UpdateDownloader downloader;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final AtomicBoolean busy = new AtomicBoolean(false);
    private final AtomicBoolean cancelRequested = new AtomicBoolean(false);
    private boolean launchCheckDone = false;
    /** Set while the user is in system settings granting the install permission. */
    private File awaitingInstallPermission;

    public static synchronized UpdateController get(Context context) {
        if (instance == null) instance = new UpdateController(context.getApplicationContext());
        return instance;
    }

    private UpdateController(Context appContext) {
        this.appContext = appContext;
        this.downloader = new UpdateDownloader(new File(appContext.getFilesDir(), "updates"));
    }

    public static boolean updatesEnabled() {
        return BuildConfig.UPDATES_ENABLED;
    }

    public static String installedVersionName() {
        return BuildConfig.VERSION_NAME;
    }

    public static int installedVersionCode() {
        return BuildConfig.VERSION_CODE;
    }

    /** Runs once per app process, from the launch activity. Quiet unless there is an update. */
    public void checkOnLaunch(Activity activity) {
        if (launchCheckDone || !updatesEnabled()) return;
        launchCheckDone = true;
        check((status, manifest, message) -> {
            if (status == CheckStatus.UPDATE_AVAILABLE && manifest != null && !isSnoozed(manifest)) {
                offer(activity, manifest);
            }
        });
    }

    /** A check the user asked for: always offers an update when one exists. */
    public void checkFromUser(Activity activity, CheckCallback callback) {
        check((status, manifest, message) -> {
            if (status == CheckStatus.UPDATE_AVAILABLE && manifest != null) offer(activity, manifest);
            callback.onResult(status, manifest, message);
        });
    }

    /** Called from the activity's onResume, to finish an install the user left to grant permission. */
    public void onResume(Activity activity) {
        File apk = awaitingInstallPermission;
        if (apk == null) return;
        awaitingInstallPermission = null;
        if (canInstallPackages()) launchInstaller(activity, apk);
    }

    private void check(CheckCallback callback) {
        if (!updatesEnabled()) {
            main.post(() -> callback.onResult(CheckStatus.DISABLED, null, "Updates are only available in release builds."));
            return;
        }
        worker.execute(() -> {
            try {
                String json = UpdateDownloader.fetchText(BuildConfig.UPDATE_MANIFEST_URL);
                if (json == null) {
                    post(callback, CheckStatus.UP_TO_DATE, null, "No release has been published yet.");
                    return;
                }
                UpdateManifest manifest = UpdateManifest.parse(json, BuildConfig.UPDATE_URL_PREFIX);
                if (!manifest.isNewerThan(installedVersionCode())) {
                    downloader.removeAllExcept(0);
                    post(callback, CheckStatus.UP_TO_DATE, manifest, "You have the latest version.");
                    return;
                }
                downloader.removeAllExcept(manifest.versionCode);
                post(callback, CheckStatus.UPDATE_AVAILABLE, manifest, null);
            } catch (IOException | IllegalArgumentException e) {
                Log.w(TAG, "Update check failed", e);
                post(callback, CheckStatus.ERROR, null, "Could not check for updates.");
            }
        });
    }

    private void post(CheckCallback callback, CheckStatus status, UpdateManifest manifest, String message) {
        main.post(() -> callback.onResult(status, manifest, message));
    }

    private void offer(Activity activity, UpdateManifest manifest) {
        if (activity.isFinishing() || busy.get()) return;
        worker.execute(() -> {
            boolean ready;
            try {
                ready = downloader.isReady(manifest);
            } catch (IOException e) {
                ready = false;
            }
            long onDisk = downloader.bytesOnDisk(manifest);
            boolean downloadReady = ready;
            main.post(() -> showOffer(activity, manifest, downloadReady, onDisk));
        });
    }

    private void showOffer(Activity activity, UpdateManifest manifest, boolean ready, long bytesOnDisk) {
        if (activity.isFinishing()) return;
        String message;
        if (ready) {
            message = "Version " + manifest.versionName + " is downloaded and ready to install.";
        } else if (bytesOnDisk > 0) {
            message = "Version " + manifest.versionName + " is partly downloaded. It will continue where it stopped.";
        } else {
            message = "Version " + manifest.versionName + " is available" + sizeSuffix(manifest.size) + ".";
        }
        if (!manifest.notes.isEmpty()) message += "\n\n" + manifest.notes;

        new AlertDialog.Builder(activity)
            .setTitle(ready ? "Update ready" : "Update available")
            .setMessage(message)
            .setPositiveButton(ready ? "Install" : "Update", (dialog, which) -> {
                clearSnooze();
                startUpdate(activity, manifest);
            })
            .setNegativeButton("Later", (dialog, which) -> snooze(manifest))
            .setOnCancelListener(dialog -> snooze(manifest))
            .show();
    }

    private void startUpdate(Activity activity, UpdateManifest manifest) {
        if (!busy.compareAndSet(false, true)) return;
        cancelRequested.set(false);

        ProgressBar bar = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(1000);
        TextView label = new TextView(activity);
        label.setGravity(Gravity.CENTER_HORIZONTAL);
        LinearLayout layout = new LinearLayout(activity);
        layout.setOrientation(LinearLayout.VERTICAL);
        int pad = Math.round(24 * activity.getResources().getDisplayMetrics().density);
        layout.setPadding(pad, pad / 2, pad, 0);
        layout.addView(bar);
        layout.addView(label);

        AlertDialog progressDialog = new AlertDialog.Builder(activity)
            .setTitle("Downloading update")
            .setView(layout)
            .setCancelable(false)
            .setNegativeButton("Cancel", (dialog, which) -> cancelRequested.set(true))
            .show();

        worker.execute(() -> {
            try {
                File apk = downloader.download(
                    manifest,
                    (received, total) -> main.post(() -> {
                        if (total > 0) {
                            bar.setIndeterminate(false);
                            bar.setProgress((int) Math.min(1000, received * 1000 / total));
                            label.setText(megabytes(received) + " of " + megabytes(total));
                        } else {
                            bar.setIndeterminate(true);
                            label.setText(megabytes(received));
                        }
                    }),
                    cancelRequested::get);
                main.post(() -> {
                    dismissQuietly(progressDialog);
                    busy.set(false);
                    // If the screen closed meanwhile, the verified file waits for the next offer.
                    if (!activity.isFinishing()) install(activity, apk);
                });
            } catch (UpdateDownloader.CancelledException e) {
                main.post(() -> {
                    dismissQuietly(progressDialog);
                    busy.set(false);
                });
            } catch (IOException e) {
                Log.w(TAG, "Update download failed", e);
                main.post(() -> {
                    dismissQuietly(progressDialog);
                    busy.set(false);
                    if (activity.isFinishing()) return;
                    new AlertDialog.Builder(activity)
                        .setTitle("Update paused")
                        .setMessage("The download stopped. What has arrived is kept, so trying again continues from there.")
                        .setPositiveButton("Try again", (dialog, which) -> startUpdate(activity, manifest))
                        .setNegativeButton("Later", null)
                        .show();
                });
            }
        });
    }

    private void install(Activity activity, File apk) {
        if (canInstallPackages()) {
            launchInstaller(activity, apk);
            return;
        }
        // Android 8+ needs the user to let this app install updates once. The file is kept, and
        // the install continues when they come back (see onResume).
        awaitingInstallPermission = apk;
        Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:" + activity.getPackageName()));
        new AlertDialog.Builder(activity)
            .setTitle("Allow updates")
            .setMessage("To install updates, allow CeCortex to install apps. The update is downloaded and will install when you return.")
            .setPositiveButton("Open settings", (dialog, which) -> {
                try {
                    activity.startActivity(settings);
                } catch (ActivityNotFoundException e) {
                    awaitingInstallPermission = null;
                }
            })
            .setNegativeButton("Later", (dialog, which) -> awaitingInstallPermission = null)
            .show();
    }

    private boolean canInstallPackages() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O
            || appContext.getPackageManager().canRequestPackageInstalls();
    }

    private void launchInstaller(Activity activity, File apk) {
        Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".fileprovider", apk);
        Intent intent = new Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            activity.startActivity(intent);
        } catch (ActivityNotFoundException e) {
            Log.w(TAG, "No installer available", e);
        }
    }

    private boolean isSnoozed(UpdateManifest manifest) {
        SharedPreferences prefs = appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        return prefs.getInt(PREF_SNOOZED_VERSION, 0) == manifest.versionCode
            && System.currentTimeMillis() - prefs.getLong(PREF_SNOOZED_AT, 0L) < SNOOZE_MS;
    }

    private void snooze(UpdateManifest manifest) {
        appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putInt(PREF_SNOOZED_VERSION, manifest.versionCode)
            .putLong(PREF_SNOOZED_AT, System.currentTimeMillis())
            .apply();
    }

    private void clearSnooze() {
        appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply();
    }

    private static void dismissQuietly(AlertDialog dialog) {
        try {
            dialog.dismiss();
        } catch (IllegalArgumentException ignored) {
            // The activity went away while the download ran; the dialog went with it.
        }
    }

    private static String sizeSuffix(long bytes) {
        return bytes > 0 ? " (" + megabytes(bytes) + ")" : "";
    }

    private static String megabytes(long bytes) {
        return String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0));
    }
}
