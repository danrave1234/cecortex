package com.cecortex.app.calls;

import androidx.annotation.NonNull;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

/** Pushes from the CeCortex server: a call that should ring, or one that should stop ringing. */
public class CeceMessagingService extends FirebaseMessagingService {

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> data = message.getData();
        String type = data.get("type");
        if ("cece_call".equals(type)) {
            IncomingCall call = IncomingCall.fromPush(data);
            if (call != null) CallController.ring(getApplicationContext(), call);
        } else if ("cece_call_cancel".equals(type)) {
            String callId = data.get("callId");
            if (callId != null) CallController.stopRinging(getApplicationContext(), callId);
        }
    }

    @Override
    public void onNewToken(@NonNull String token) {
        // The page registers the new token with the server the next time it runs, or now if it is open.
        CallController.tokenChanged();
    }
}
