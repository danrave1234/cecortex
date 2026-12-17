package com.cecortex.app.calls;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * The ringing screen, shown over the lock screen by the call notification's full-screen intent.
 * Drawn in code so it opens instantly, before the web app has loaded. Answer opens the app into
 * the call; Decline tells the server and closes.
 */
public class IncomingCallActivity extends Activity {
    private IncomingCall call;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        call = IncomingCall.fromIntent(getIntent());
        if (call == null || call.msLeftToRing() <= 0) {
            finish();
            return;
        }
        showOverLockScreen();
        CallController.attachIncomingScreen(this);
        setContentView(buildLayout());
    }

    private void showOverLockScreen() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }

    private LinearLayout buildLayout() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setBackgroundColor(Color.BLACK);
        root.setPadding(dp(24), dp(96), dp(24), dp(64));

        TextView who = new TextView(this);
        who.setText(call.caller);
        who.setTextColor(Color.WHITE);
        who.setTextSize(TypedValue.COMPLEX_UNIT_SP, 34);
        who.setTypeface(Typeface.DEFAULT_BOLD);
        who.setGravity(Gravity.CENTER);
        root.addView(who);

        TextView what = new TextView(this);
        what.setText(call.line.isEmpty() ? "CeCortex call" : call.line);
        what.setTextColor(Color.rgb(163, 163, 163));
        what.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        what.setGravity(Gravity.CENTER);
        what.setPadding(0, dp(12), 0, 0);
        root.addView(what);

        LinearLayout.LayoutParams spacer = new LinearLayout.LayoutParams(1, 0, 1f);
        root.addView(new android.view.View(this), spacer);

        LinearLayout buttons = new LinearLayout(this);
        buttons.setOrientation(LinearLayout.HORIZONTAL);
        buttons.setGravity(Gravity.CENTER);
        buttons.addView(roundButton("Decline", Color.rgb(220, 38, 38), v -> {
            CallController.declined(this, call);
            finish();
        }));
        LinearLayout.LayoutParams gap = new LinearLayout.LayoutParams(dp(64), 1);
        buttons.addView(new android.view.View(this), gap);
        buttons.addView(roundButton("Answer", Color.rgb(22, 163, 74), v -> answer()));
        root.addView(buttons);
        return root;
    }

    private Button roundButton(String label, int color, android.view.View.OnClickListener onClick) {
        Button button = new Button(this);
        button.setText(label);
        button.setAllCaps(false);
        button.setTextColor(Color.WHITE);
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        GradientDrawable shape = new GradientDrawable();
        shape.setShape(GradientDrawable.OVAL);
        shape.setColor(color);
        button.setBackground(shape);
        button.setLayoutParams(new LinearLayout.LayoutParams(dp(96), dp(96)));
        button.setContentDescription(label + " the call from " + call.caller);
        button.setOnClickListener(onClick);
        return button;
    }

    private void answer() {
        // On a locked phone the app opens over the lock screen; the user unlocks only to leave the call.
        startActivity(CallController.answerIntent(this, call));
        finish();
    }
}
