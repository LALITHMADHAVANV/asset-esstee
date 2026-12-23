package com.maintenance.module;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Handles the Decline button pressed directly from the floating incoming call banner.
 */
public class CallActionReceiver extends BroadcastReceiver {

    public static final String ACTION_DECLINE_CALL = "com.maintenance.module.action.DECLINE_FROM_NOTIFICATION";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION_DECLINE_CALL.equals(intent.getAction())) {
            return;
        }
        String callId = intent.getStringExtra(IncomingCallActivity.EXTRA_CALL_ID);
        String attemptId = intent.getStringExtra(IncomingCallActivity.EXTRA_ATTEMPT_ID);
        int attemptNumber = intent.getIntExtra(IncomingCallActivity.EXTRA_ATTEMPT_NUMBER, 1);
        String ticketId = intent.getStringExtra(IncomingCallActivity.EXTRA_TICKET_ID);

        MechanicCallService.declineActiveCall(context, callId, attemptId, attemptNumber, ticketId);
    }
}
