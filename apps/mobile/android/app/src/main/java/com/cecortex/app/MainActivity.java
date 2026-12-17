package com.cecortex.app;

import android.app.Activity;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.RequiresApi;
import com.cecortex.app.calls.CallController;
import com.cecortex.app.calls.CeceCallsPlugin;
import com.cecortex.app.update.AppUpdatePlugin;
import com.cecortex.app.update.UpdateController;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before the bridge starts in super.onCreate.
        registerPlugin(AppUpdatePlugin.class);
        registerPlugin(CeceDevicePlugin.class);
        registerPlugin(CeceCallsPlugin.class);
        // BridgeActivity passes the launch intent to onNewIntent below, which picks up an answered call.
        super.onCreate(savedInstanceState);
        getBridge().setWebViewClient(new RecoveringWebViewClient(this));
        // Back asks the page first, which closes its open sheet (lib/nativeShell.ts, onNativeBack);
        // then it steps back through the page's history, and leaves the app only when there is none.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge().getWebView();
                if (webView == null) {
                    leave(this);
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){try{return !!(window.__ceceNativeBack&&window.__ceceNativeBack());}catch(e){return false;}})()",
                    handled -> {
                        if ("true".equals(handled)) return;
                        if (webView.canGoBack()) {
                            webView.goBack();
                        } else {
                            leave(this);
                        }
                    }
                );
            }
        });
        UpdateController.get(this).checkOnLaunch(this);
    }

    private void leave(OnBackPressedCallback callback) {
        callback.setEnabled(false);
        getOnBackPressedDispatcher().onBackPressed();
        callback.setEnabled(true);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        openAnsweredCall(intent);
    }

    /** Opened by Answer on a call from Cece: show over the lock screen and hand the call to the page. */
    private void openAnsweredCall(Intent intent) {
        if (!CallController.isAnswerIntent(intent)) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        }
        CallController.answered(this, intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        UpdateController.get(this).onResume(this);
    }

    /**
     * Without this, a crash of WebView's page process takes the whole app down with it. A WebView
     * cannot be used again after that, so it is destroyed and the screen rebuilt, which loads
     * Cece afresh. Repeated crashes in a short time end with the app closing instead of looping.
     */
    private static final class RecoveringWebViewClient extends BridgeWebViewClient {
        private static final int MAX_RECOVERIES = 3;
        private static final long WINDOW_MS = 60_000;
        private static long windowStart = 0;
        private static int recoveries = 0;

        private final Activity activity;

        RecoveringWebViewClient(BridgeActivity activity) {
            super(activity.getBridge());
            this.activity = activity;
        }

        // Android only calls this from version 8 (API 26) on.
        @RequiresApi(Build.VERSION_CODES.O)
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            long now = SystemClock.elapsedRealtime();
            if (now - windowStart > WINDOW_MS) {
                windowStart = now;
                recoveries = 0;
            }
            recoveries++;
            Log.w("CeCortex", "Web page process ended (crash=" + detail.didCrash() + "), recovery " + recoveries);

            if (view.getParent() instanceof ViewGroup) {
                ((ViewGroup) view.getParent()).removeView(view);
            }
            view.destroy();
            if (recoveries > MAX_RECOVERIES) {
                activity.finish();
            } else {
                activity.recreate();
            }
            return true;
        }
    }
}
