package com.cecortex.app;

import android.app.Activity;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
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
        super.onCreate(savedInstanceState);
        getBridge().setWebViewClient(new RecoveringWebViewClient(this));
        // Back steps back through the page first (it closes the top sheet there), and leaves the
        // app only when the page has nothing left to go back to.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge().getWebView();
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                    return;
                }
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
        UpdateController.get(this).checkOnLaunch(this);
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
