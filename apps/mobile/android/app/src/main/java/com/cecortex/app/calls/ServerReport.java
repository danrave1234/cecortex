package com.cecortex.app.calls;

import android.content.Context;
import android.net.Uri;
import android.util.Log;
import android.webkit.CookieManager;
import com.getcapacitor.CapConfig;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Tells the server about a decline made on the ringing screen, before the web app is open.
 * It is sent as the signed-in user, with the web view's own cookies for the app's site, so the
 * server applies the same checks as for the page.
 */
final class ServerReport {
    private ServerReport() {}

    static void callAction(Context context, IncomingCall call, String action) {
        Context app = context.getApplicationContext();
        new Thread(() -> {
            try {
                String serverUrl = CapConfig.loadDefault(app).getServerUrl();
                if (serverUrl == null) return;
                Uri server = Uri.parse(serverUrl);
                String origin = server.getScheme() + "://" + server.getAuthority();
                String cookies = CookieManager.getInstance().getCookie(origin);
                if (cookies == null || cookies.isEmpty()) return;

                HttpURLConnection conn = (HttpURLConnection) new URL(origin + "/api/calls/" + Uri.encode(call.callId)).openConnection();
                conn.setConnectTimeout(8_000);
                conn.setReadTimeout(8_000);
                conn.setRequestMethod("POST");
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setRequestProperty("Cookie", cookies);
                // Same origin as the page, which the server's cross-site check expects.
                conn.setRequestProperty("Origin", origin);
                byte[] body = new JSONObject().put("tenantId", call.tenant).put("action", action).toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream out = conn.getOutputStream()) {
                    out.write(body);
                }
                int status = conn.getResponseCode();
                if (status >= 400) Log.w("CeceCalls", "The server did not take the " + action + " (" + status + ")");
                conn.disconnect();
            } catch (java.io.IOException | JSONException | RuntimeException e) {
                Log.w("CeceCalls", "Could not tell the server about the " + action, e);
            }
        }).start();
    }
}
