package com.cecortex.app.update;

import java.util.Locale;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The update.json file attached to each GitHub release. It names the build, where its APK is
 * and the APK's SHA-256, so a download can be verified before Android is asked to install it.
 */
public final class UpdateManifest {

    private static final Pattern SHA256_HEX = Pattern.compile("^[0-9a-f]{64}$");

    public final int versionCode;
    public final String versionName;
    public final String url;
    public final String sha256;
    /** Size in bytes, or -1 when the manifest does not say. */
    public final long size;
    public final String notes;

    private UpdateManifest(int versionCode, String versionName, String url, String sha256, long size, String notes) {
        this.versionCode = versionCode;
        this.versionName = versionName;
        this.url = url;
        this.sha256 = sha256;
        this.size = size;
        this.notes = notes;
    }

    /**
     * Parses and checks a manifest. The APK address must start with {@code allowedUrlPrefix}
     * (this repository's release downloads), so a tampered or mistaken manifest cannot point
     * the app at a file somewhere else.
     *
     * @throws IllegalArgumentException when a field is missing or out of range
     */
    public static UpdateManifest parse(String json, String allowedUrlPrefix) {
        if (json == null || json.trim().isEmpty()) {
            throw new IllegalArgumentException("Update manifest is empty.");
        }
        JSONObject root;
        try {
            root = new JSONObject(json);
        } catch (JSONException e) {
            throw new IllegalArgumentException("Update manifest is not valid JSON.", e);
        }

        int versionCode = root.optInt("versionCode", 0);
        if (versionCode <= 0) {
            throw new IllegalArgumentException("Update manifest has no positive versionCode.");
        }
        String versionName = root.optString("versionName", "").trim();
        if (versionName.isEmpty()) {
            throw new IllegalArgumentException("Update manifest has no versionName.");
        }
        String url = root.optString("url", "").trim();
        if (allowedUrlPrefix == null || allowedUrlPrefix.isEmpty() || !url.startsWith(allowedUrlPrefix)) {
            throw new IllegalArgumentException("Update manifest points outside this app's releases.");
        }
        String sha256 = root.optString("sha256", "").trim().toLowerCase(Locale.ROOT);
        if (!SHA256_HEX.matcher(sha256).matches()) {
            throw new IllegalArgumentException("Update manifest has no valid sha256.");
        }
        long size = root.optLong("size", -1L);
        String notes = root.optString("notes", "").trim();
        return new UpdateManifest(versionCode, versionName, url, sha256, size > 0 ? size : -1L, notes);
    }

    public boolean isNewerThan(int installedVersionCode) {
        return versionCode > installedVersionCode;
    }
}
