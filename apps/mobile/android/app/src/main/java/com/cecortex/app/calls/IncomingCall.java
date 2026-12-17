package com.cecortex.app.calls;

import android.content.Intent;
import android.os.Bundle;
import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.regex.Pattern;

/**
 * One ring from Cece, as the server's push describes it (packages/domain/src/cece-calls.ts,
 * callPushData). Only ids and two short lines travel in the push; the page reads the call
 * itself from the server with the user's own session once it is answered.
 */
public final class IncomingCall {
    static final String EXTRA_CALL_ID = "cece_call_id";
    static final String EXTRA_TENANT = "cece_tenant";
    static final String EXTRA_CALLER = "cece_caller";
    static final String EXTRA_LINE = "cece_line";
    static final String EXTRA_RING_UNTIL = "cece_ring_until";

    private static final Pattern UUID = Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", Pattern.CASE_INSENSITIVE);
    private static final Pattern TENANT = Pattern.compile("[a-z0-9][a-z0-9-]{0,62}");
    private static final Pattern ISO_UTC = Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z");

    public final String callId;
    public final String tenant;
    public final String caller;
    public final String line;
    public final long ringUntilMs;

    IncomingCall(String callId, String tenant, String caller, String line, long ringUntilMs) {
        this.callId = callId;
        this.tenant = tenant;
        this.caller = clip(caller, 40, "Cece");
        // Old pushes and notification intents could contain an event summary. Only show fixed copy.
        this.line = "Test call".equals(line) ? "Test call" : "Incoming call";
        this.ringUntilMs = ringUntilMs;
    }

    /** Null for anything that is not a well-formed call push. */
    static IncomingCall fromPush(Map<String, String> data) {
        if (data == null || !"cece_call".equals(data.get("type"))) return null;
        String callId = data.get("callId");
        String tenant = data.get("tenant");
        if (!validIds(callId, tenant)) return null;
        long ringUntil = parseIsoUtc(data.get("ringUntil"));
        if (ringUntil <= 0) return null;
        return new IncomingCall(callId, tenant, data.get("caller"), data.get("line"), ringUntil);
    }

    private static boolean validIds(String callId, String tenant) {
        return callId != null && UUID.matcher(callId).matches() && tenant != null &&
            (TENANT.matcher(tenant).matches() || UUID.matcher(tenant).matches());
    }

    /** A cold start may take longer than the remaining ring window. */
    static IncomingCall restoreAnswer(String callId, String tenant, long ringUntil, long now) {
        if (!validIds(callId, tenant) || ringUntil <= now) return null;
        return new IncomingCall(callId, tenant, "Cece", "", ringUntil);
    }

    static IncomingCall fromIntent(Intent intent) {
        if (intent == null) return null;
        return fromBundle(intent.getExtras());
    }

    static IncomingCall fromBundle(Bundle extras) {
        if (extras == null) return null;
        String callId = extras.getString(EXTRA_CALL_ID);
        String tenant = extras.getString(EXTRA_TENANT);
        if (!validIds(callId, tenant)) return null;
        return new IncomingCall(
            callId,
            tenant,
            extras.getString(EXTRA_CALLER, "Cece"),
            extras.getString(EXTRA_LINE, ""),
            extras.getLong(EXTRA_RING_UNTIL, 0)
        );
    }

    Bundle toBundle() {
        Bundle b = new Bundle();
        b.putString(EXTRA_CALL_ID, callId);
        b.putString(EXTRA_TENANT, tenant);
        b.putString(EXTRA_CALLER, caller);
        b.putString(EXTRA_LINE, line);
        b.putLong(EXTRA_RING_UNTIL, ringUntilMs);
        return b;
    }

    long msLeftToRing() {
        return ringUntilMs - System.currentTimeMillis();
    }

    /** A stable notification id per call, so every update of one call replaces the same notification. */
    int notificationId() {
        return 0x0CEC0000 | (callId.hashCode() & 0xFFFF);
    }

    /** The server's Date.toISOString() form, "2026-12-10T03:00:45.000Z". java.time needs Android 8. */
    static long parseIsoUtc(String value) {
        if (value == null || !ISO_UTC.matcher(value).matches()) return 0;
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        format.setLenient(false);
        try {
            Date date = format.parse(value);
            return date == null ? 0 : date.getTime();
        } catch (ParseException e) {
            return 0;
        }
    }

    private static String clip(String value, int max, String fallback) {
        if (value == null || value.trim().isEmpty()) return fallback;
        String v = value.trim();
        return v.length() > max ? v.substring(0, max) : v;
    }
}
