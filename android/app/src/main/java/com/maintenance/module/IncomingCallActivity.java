package com.maintenance.module;

import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.appcompat.app.AppCompatActivity;
import java.util.Locale;

/**
 * Full-screen native incoming breakdown call UI for mechanics.
 * Ringtone & vibration start immediately inside MechanicCallService when the breakdown arrives.
 * On Answer (or auto-answer from the CallStyle banner), stops ringing, speaks the machine issue
 * & floor line via Android TextToSpeech, logs exact attendSeconds & listenSeconds, auto-cuts
 * when finished, and opens the ticket screen in MainActivity so the mechanic can tap Start Work.
 */
public class IncomingCallActivity extends AppCompatActivity {

    public static final String EXTRA_CALL_ID = "call_id";
    public static final String EXTRA_ATTEMPT_ID = "attempt_id";
    public static final String EXTRA_ATTEMPT_NUMBER = "attempt_number";
    public static final String EXTRA_TICKET_ID = "ticket_id";
    public static final String EXTRA_MACHINE_ID = "machine_id";
    public static final String EXTRA_MACHINE_NAME = "machine_name";
    public static final String EXTRA_UNIT = "unit";
    public static final String EXTRA_ZONE = "zone";
    public static final String EXTRA_LINE = "line";
    public static final String EXTRA_FAULT_CATEGORY = "fault_category";
    public static final String EXTRA_FAULT_DETAILS = "fault_details";
    public static final String EXTRA_URGENCY = "urgency";
    public static final String EXTRA_VOICE_SCRIPT = "voice_script";
    public static final String EXTRA_TICKET_URL = "ticket_url";
    public static final String EXTRA_RING_TIMEOUT_SEC = "ring_timeout_sec";
    public static final String EXTRA_IS_TEST = "is_test";
    public static final String EXTRA_RING_STARTED_ELAPSED_MS = "ring_started_elapsed_ms";
    public static final String EXTRA_AUTO_ANSWER = "auto_answer";

    private static final String UTTERANCE_ID = "geartrack_breakdown_voice";

    private String callId = "";
    private String attemptId = "";
    private int attemptNumber = 1;
    private String ticketId = "";
    private String voiceScript = "";
    private String ticketUrl = "";
    private boolean isTest = false;
    private boolean autoAnswerOnLaunch = false;

    private boolean isAnswered = false;
    private boolean isFinished = false;
    private long ringStartedElapsedMs = 0L;
    private long answeredElapsedMs = 0L;
    private int attendSeconds = -1;

    private TextView tvCallStatus;
    private TextView tvCallTimer;
    private TextView tvHelperHint;
    private LinearLayout layoutRingingActions;
    private Button btnEndCall;

    private TextToSpeech tts;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private final Runnable timerTickRunnable = new Runnable() {
        @Override
        public void run() {
            if (isFinished) return;
            long now = SystemClock.elapsedRealtime();
            if (isAnswered) {
                long sec = Math.max(0L, (now - answeredElapsedMs) / 1000L);
                tvCallTimer.setText(String.format(Locale.US, "Listening • %02d:%02d", sec / 60, sec % 60));
            } else {
                long sec = Math.max(0L, (now - ringStartedElapsedMs) / 1000L);
                tvCallTimer.setText(String.format(Locale.US, "Ringing • %02d:%02d", sec / 60, sec % 60));
            }
            mainHandler.postDelayed(this, 500L);
        }
    };

    private final Runnable speechSafetyCutRunnable = () -> {
        if (isAnswered && !isFinished) {
            endCallAndFinish("ANSWERED_AUTO_CUT", !isTest);
        }
    };

    private final BroadcastReceiver cancelReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (!MechanicCallService.ACTION_CANCEL_CALL.equals(intent.getAction())) return;
            String cancelTicket = intent.getStringExtra(MechanicCallService.EXTRA_CANCEL_TICKET_ID);
            if (cancelTicket == null || cancelTicket.isEmpty() || cancelTicket.equals(ticketId)) {
                stopLocalAudio();
                isFinished = true;
                finish();
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureLockScreenDisplay();
        setContentView(R.layout.activity_incoming_call);

        registerCancelReceiver();
        applyIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && intent.getBooleanExtra(EXTRA_AUTO_ANSWER, false) && !isAnswered) {
            answerCall();
            return;
        }
        String newAttemptId = intent != null ? intent.getStringExtra(EXTRA_ATTEMPT_ID) : null;
        if (newAttemptId != null && !newAttemptId.isEmpty() && !newAttemptId.equals(attemptId)) {
            isAnswered = false;
            isFinished = false;
            stopLocalAudio();
            applyIntent(intent);
        }
    }

    private void applyIntent(Intent intent) {
        readExtras(intent);
        bindViews(intent);
        mainHandler.removeCallbacks(timerTickRunnable);
        mainHandler.post(timerTickRunnable);

        if (autoAnswerOnLaunch) {
            answerCall();
        }
    }

    @SuppressWarnings("deprecation")
    private void configureLockScreenDisplay() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        }
        getWindow().addFlags(
            WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
        );
    }

    private void readExtras(Intent intent) {
        if (intent == null) return;
        callId = safeExtra(intent, EXTRA_CALL_ID, "");
        attemptId = safeExtra(intent, EXTRA_ATTEMPT_ID, "");
        attemptNumber = intent.getIntExtra(EXTRA_ATTEMPT_NUMBER, 1);
        ticketId = safeExtra(intent, EXTRA_TICKET_ID, "");
        voiceScript = safeExtra(intent, EXTRA_VOICE_SCRIPT, "Breakdown call assigned. Please check Gear Track.");
        ticketUrl = safeExtra(intent, EXTRA_TICKET_URL, "");
        isTest = intent.getBooleanExtra(EXTRA_IS_TEST, false);
        autoAnswerOnLaunch = intent.getBooleanExtra(EXTRA_AUTO_ANSWER, false);

        long serviceElapsed = intent.getLongExtra(EXTRA_RING_STARTED_ELAPSED_MS, 0L);
        if (serviceElapsed <= 0L) {
            serviceElapsed = MechanicCallService.getActiveRingStartedElapsedMs();
        }
        ringStartedElapsedMs = serviceElapsed > 0L ? serviceElapsed : SystemClock.elapsedRealtime();
    }

    private String safeExtra(Intent intent, String key, String fallback) {
        String val = intent.getStringExtra(key);
        return val != null && !val.trim().isEmpty() ? val.trim() : fallback;
    }

    private void bindViews(Intent intent) {
        TextView tvCallBadge = findViewById(R.id.tvCallBadge);
        TextView tvAttemptBadge = findViewById(R.id.tvAttemptBadge);
        TextView tvMachineId = findViewById(R.id.tvMachineId);
        TextView tvMachineName = findViewById(R.id.tvMachineName);
        TextView tvLocation = findViewById(R.id.tvLocation);
        TextView tvFaultCategory = findViewById(R.id.tvFaultCategory);
        TextView tvFaultDetails = findViewById(R.id.tvFaultDetails);

        tvCallStatus = findViewById(R.id.tvCallStatus);
        tvCallTimer = findViewById(R.id.tvCallTimer);
        tvHelperHint = findViewById(R.id.tvHelperHint);
        layoutRingingActions = findViewById(R.id.layoutRingingActions);
        btnEndCall = findViewById(R.id.btnEndCall);

        String urgency = safeExtra(intent, EXTRA_URGENCY, "CRITICAL");
        String unit = safeExtra(intent, EXTRA_UNIT, "UNIT - 1");
        String zone = safeExtra(intent, EXTRA_ZONE, "");
        String line = safeExtra(intent, EXTRA_LINE, "Line 01");
        String locationText = zone.isEmpty() || zone.equalsIgnoreCase(line)
            ? unit + " • " + line
            : unit + " • " + line + " (" + zone + ")";

        tvCallBadge.setText(isTest ? "TEST VOICE CALL" : urgency + " BREAKDOWN CALL");
        tvAttemptBadge.setText("ATTEMPT #" + attemptNumber);
        tvMachineId.setText(safeExtra(intent, EXTRA_MACHINE_ID, "MACHINE"));
        tvMachineName.setText(safeExtra(intent, EXTRA_MACHINE_NAME, "Industrial Machine"));
        tvLocation.setText(locationText);
        tvFaultCategory.setText(safeExtra(intent, EXTRA_FAULT_CATEGORY, "Machine Breakdown"));
        tvFaultDetails.setText(safeExtra(intent, EXTRA_FAULT_DETAILS, "Reported via floor QR scan."));

        tvCallStatus.setText("INCOMING BREAKDOWN CALL");
        tvHelperHint.setText("Answer to hear machine issue & floor line details");
        layoutRingingActions.setVisibility(View.VISIBLE);
        btnEndCall.setVisibility(View.GONE);

        Button btnDecline = findViewById(R.id.btnDeclineCall);
        Button btnAnswer = findViewById(R.id.btnAnswerCall);

        btnDecline.setOnClickListener(v -> endCallAndFinish("DECLINED", false));
        btnAnswer.setOnClickListener(v -> answerCall());
        btnEndCall.setOnClickListener(v -> endCallAndFinish("ANSWERED_HUNG_UP", !isTest));
    }

    private void registerCancelReceiver() {
        IntentFilter filter = new IntentFilter(MechanicCallService.ACTION_CANCEL_CALL);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(cancelReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(cancelReceiver, filter);
        }
    }

    private void answerCall() {
        if (isAnswered || isFinished) return;
        isAnswered = true;

        // Immediately stop ringing + vibration started by MechanicCallService
        MechanicCallService.stopRingingAndCancelTimeout(this);

        answeredElapsedMs = SystemClock.elapsedRealtime();
        attendSeconds = (int) Math.max(0L, Math.round((answeredElapsedMs - ringStartedElapsedMs) / 1000.0));

        tvCallStatus.setText("VOICE ANNOUNCEMENT PLAYING");
        tvHelperHint.setText("Call will auto-cut after voice message and open your ticket.");
        layoutRingingActions.setVisibility(View.GONE);
        btnEndCall.setVisibility(View.VISIBLE);

        MechanicCallService.reportCallEventAsync(
            this,
            callId,
            attemptId,
            attemptNumber,
            "ANSWERED",
            null,
            attendSeconds,
            null
        );
        requestKeyguardDismissSafely();
        startVoiceAnnouncement();
    }

    private void requestKeyguardDismissSafely() {
        try {
            KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            if (km != null && km.isKeyguardLocked()) {
                km.requestDismissKeyguard(this, null);
            }
        } catch (Exception ignored) {}
    }

    private void startVoiceAnnouncement() {
        long estimatedMs = Math.min(40_000L, Math.max(8_000L, voiceScript.length() * 90L));
        mainHandler.postDelayed(speechSafetyCutRunnable, estimatedMs + 4_000L);

        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                am.setMode(AudioManager.MODE_NORMAL);
                am.setSpeakerphoneOn(true);
            }
        } catch (Exception ignored) {}

        tts = new TextToSpeech(this, status -> {
            if (isFinished) return;
            if (status == TextToSpeech.SUCCESS && tts != null) {
                int langResult = tts.setLanguage(new Locale("en", "IN"));
                if (langResult == TextToSpeech.LANG_MISSING_DATA || langResult == TextToSpeech.LANG_NOT_SUPPORTED) {
                    tts.setLanguage(Locale.US);
                }
                tts.setSpeechRate(0.95f);
                tts.setPitch(1.0f);
                tts.setAudioAttributes(
                    new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                );
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override
                    public void onStart(String utteranceId) {}

                    @Override
                    public void onDone(String utteranceId) {
                        mainHandler.postDelayed(() -> {
                            if (isAnswered && !isFinished) {
                                endCallAndFinish("ANSWERED_AUTO_CUT", !isTest);
                            }
                        }, 900L);
                    }

                    @Override
                    public void onError(String utteranceId) {
                        mainHandler.postDelayed(() -> {
                            if (isAnswered && !isFinished) {
                                endCallAndFinish("ANSWERED_AUTO_CUT", !isTest);
                            }
                        }, 900L);
                    }
                });

                Bundle params = new Bundle();
                params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f);
                tts.speak(voiceScript, TextToSpeech.QUEUE_FLUSH, params, UTTERANCE_ID);
            }
        });
    }

    private void endCallAndFinish(String outcome, boolean openTicketPage) {
        if (isFinished) return;
        isFinished = true;

        stopLocalAudio();
        MechanicCallService.stopRingingAndCancelTimeout(this);
        MechanicCallService.clearActiveAttempt(attemptId);

        Integer listenSec = 0;
        if ("ANSWERED_AUTO_CUT".equals(outcome) || "ANSWERED_HUNG_UP".equals(outcome)) {
            listenSec = (int) Math.max(1L, Math.round((SystemClock.elapsedRealtime() - answeredElapsedMs) / 1000.0));
        }
        Integer attendPayload = attendSeconds >= 0 ? attendSeconds : null;

        MechanicCallService.reportCallEventAsync(
            this,
            callId,
            attemptId,
            attemptNumber,
            "ENDED",
            outcome,
            attendPayload,
            listenSec
        );

        if (openTicketPage && !ticketUrl.isEmpty()) {
            Intent openMain = new Intent(this, MainActivity.class);
            openMain.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            openMain.putExtra(MainActivity.EXTRA_OPEN_URL, ticketUrl);
            startActivity(openMain);
        }

        finish();
    }

    private void stopLocalAudio() {
        mainHandler.removeCallbacks(timerTickRunnable);
        mainHandler.removeCallbacks(speechSafetyCutRunnable);
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (Exception ignored) {}
            tts = null;
        }
    }

    @Override
    protected void onDestroy() {
        stopLocalAudio();
        try {
            unregisterReceiver(cancelReceiver);
        } catch (Exception ignored) {}
        super.onDestroy();
    }
}
