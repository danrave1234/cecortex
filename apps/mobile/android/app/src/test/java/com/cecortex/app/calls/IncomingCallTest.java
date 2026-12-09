package com.cecortex.app.calls;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import java.util.HashMap;
import java.util.Map;
import org.junit.Test;

public class IncomingCallTest {
    private static Map<String, String> push() {
        Map<String, String> data = new HashMap<>();
        data.put("type", "cece_call");
        data.put("callId", "0b9f6c3e-6f0a-4d8e-9a51-2a7f1c9d4e21");
        data.put("tenant", "acme-realty");
        data.put("caller", "Cece");
        data.put("line", "Test call");
        data.put("ringUntil", "2026-12-10T03:00:45.000Z");
        return data;
    }

    @Test
    public void readsTheServersCallPush() {
        IncomingCall call = IncomingCall.fromPush(push());
        assertNotNull(call);
        assertEquals("acme-realty", call.tenant);
        assertEquals("Test call", call.line);
        assertEquals(1796871645000L, call.ringUntilMs);
    }

    @Test
    public void refusesOtherPushesAndMalformedFields() {
        Map<String, String> other = push();
        other.put("type", "cece_call_cancel");
        assertNull(IncomingCall.fromPush(other));

        Map<String, String> badId = push();
        badId.put("callId", "../../etc");
        assertNull(IncomingCall.fromPush(badId));

        Map<String, String> badTenant = push();
        badTenant.put("tenant", "Acme Realty");
        assertNull(IncomingCall.fromPush(badTenant));

        Map<String, String> badTime = push();
        badTime.put("ringUntil", "tomorrow");
        assertNull(IncomingCall.fromPush(badTime));
        assertNull(IncomingCall.fromPush(null));
    }

    @Test
    public void fillsInACallerAndShortensLongLines() {
        Map<String, String> data = push();
        data.remove("caller");
        data.put("line", "x".repeat(200));
        IncomingCall call = IncomingCall.fromPush(data);
        assertNotNull(call);
        assertEquals("Cece", call.caller);
        assertEquals(90, call.line.length());
    }
}
