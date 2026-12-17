package com.cecortex.app.calls;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.Intent;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Exercises real Android intents and the cold-start mailbox without push, sign-in or audio. */
@RunWith(AndroidJUnit4.class)
public class CallHandoffTest {
    private static final String ID = "24d30d62-8c5b-4791-acfd-56edcea235c5";
    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();

    private Intent answer(long until) {
        return CallController.answerIntent(context, new IncomingCall(ID, "demo", "Cece", "Test call", until));
    }

    @Test
    public void coldStartDeliversTheAnswerExactlyOnce() {
        long until = System.currentTimeMillis() + 45_000;
        Intent intent = answer(until);
        assertTrue(CallController.isAnswerIntent(intent));
        CallController.answered(context, intent);
        assertFalse(CallController.isAnswerIntent(intent));
        IncomingCall pending = CallController.takeAnswered(context);
        assertNotNull(pending);
        assertEquals(ID, pending.callId);
        assertEquals("demo", pending.tenant);
        assertEquals(until, pending.ringUntilMs);
        assertNull(CallController.takeAnswered(context));
    }

    @Test
    public void refusesExpiredAndIncompleteAnswers() {
        assertFalse(CallController.isAnswerIntent(answer(System.currentTimeMillis() - 1)));
        Intent incomplete = answer(System.currentTimeMillis() + 45_000);
        incomplete.removeExtra(IncomingCall.EXTRA_TENANT);
        assertFalse(CallController.isAnswerIntent(incomplete));
        Intent malformed = answer(System.currentTimeMillis() + 45_000);
        malformed.putExtra(IncomingCall.EXTRA_CALL_ID, "bad-id");
        assertFalse(CallController.isAnswerIntent(malformed));
    }

    @Test
    public void legacyNotificationsKeepClientDetailsOffTheLockScreen() {
        Intent intent = answer(System.currentTimeMillis() + 45_000);
        intent.putExtra(IncomingCall.EXTRA_LINE, "A client needs a viewing at 10 AM");
        IncomingCall call = IncomingCall.fromIntent(intent);
        assertNotNull(call);
        assertEquals("Incoming call", call.line);
        assertEquals("Incoming call", call.toBundle().getString(IncomingCall.EXTRA_LINE));
    }
}
