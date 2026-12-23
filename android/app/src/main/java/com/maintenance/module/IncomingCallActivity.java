package com.maintenance.module;

import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.appcompat.app.AppCompatActivity;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/**
 * Full-screen native incoming breakdown call UI for mechanics.
 * Rings + vibrates even over the lock screen. On Answer, speaks the machine issue & floor line
 * via Android TextToSpeech, logs exact attendSeconds & listenSeconds, auto-cuts when done,
 * and opens the ticket screen in MainActivity so the mechanic can tap Start Work immediately.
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

    private static final String UTTERANCE_ID = "geartrack_breakdown_voice";

    private String callId = "";
    private String attemptId = "";
    private int attemptNumber = 1;
    private String ticketId = "";
    private String voiceScript = "";
    private String ticketUrl = "";
    private int ringTimeoutSeconds = 40;
    private boolean isTest = false;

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

    private MediaPlayer ringPlayer;
    private Vibrator vibrator;
    private TextToSpeech tts;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService networkExecutor = Executors.newSingleThreadExecutor();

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

    private final Runnable ringTimeoutRunnable = () -> {
        if (!isAnswered && !isFinished) {
            endCallAndFinish("MISSED", false);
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
                stopAllAudio();
                isFinished = true;
                MechanicCallService.clearActiveAttempt(attemptId);
                dismissCallNotification();
                finish();
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureLockScreenDisplay();
        setContentView(R.layout.activity_incoming_call);

        readExtras(getIntent());
        bindViews();
        registerCancelReceiver();

        ringStartedElapsedMs = SystemClock.elapsedRealtime();
        postCallEventAsync("RING_STARTED", null, null, null);
        startRingtoneAndVibration();
        mainHandler.post(timerTickRunnable);
        mainHandler.postDelayed(ringTimeoutRunnable, Math.max(15, ringTimeoutSeconds) * 1000L);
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
        ringTimeoutSeconds = intent.getIntExtra(EXTRA_RING_TIMEOUT_SEC, 40);
        isTest = intent.getBooleanExtra(EXTRA_IS_TEST, false);
    }

    private String safeExtra(Intent intent, String key, String fallback) {
        String val = intent.getStringExtra(key);
        return val != null && !val.trim().isEmpty() ? val.trim() : fallback;
    }

    private void bindViews() {
        Intent intent = getIntent();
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

    private void startRingtoneAndVibration() {
        try {
            Uri ringtoneUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            if (ringtoneUri == null) {
                ringtoneUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            }
            if (ringtoneUri != null) {
                ringPlayer = new MediaPlayer();
                ringPlayer.setAudioAttributes(
                    new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                );
                ringPlayer.setDataSource(this, ringtoneUri);
                ringPlayer.setLooping(true);
                ringPlayer.prepare();
                ringPlayer.start();
            }
        } catch (Exception ignored) {}

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vm = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                vibrator = vm != null ? vm.getDefaultVibrator() : null;
            } else {
                vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            }
            if (vibrator != null && vibrator.hasVibrator()) {
                long[] pattern = new long[] { 0, 800, 500, 800, 500 };
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
            }
        } catch (Exception ignored) {}
    }

    private void stopRingtoneAndVibration() {
        mainHandler.removeCallbacks(ringTimeoutRunnable);
        if (ringPlayer != null) {
            try {
                if (ringPlayer.isPlaying()) ringPlayer.stop();
                ringPlayer.release();
            } catch (Exception ignored) {}
            ringPlayer = null;
        }
        if (vibrator != null) {
            try {
                vibrator.cancel();
            } catch (Exception ignored) {}
            vibrator = null;
        }
    }

    private void answerCall() {
        if (isAnswered || isFinished) return;
        isAnswered = true;
        stopRingtoneAndVibration();

        answeredElapsedMs = SystemClock.elapsedRealtime();
        attendSeconds = (int) Math.max(0L, Math.round((answeredElapsedMs - ringStartedElapsedMs) / 1000.0));

        tvCallStatus.setText("VOICE ANNOUNCEMENT PLAYING");
        tvHelperHint.setText("Call will auto-cut after voice message and open your ticket.");
        layoutRingingActions.setVisibility(View.GONE);
        btnEndCall.setVisibility(View.VISIBLE);

        postCallEventAsync("ANSWERED", null, attendSeconds, null);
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

        stopAllAudio();
        dismissCallNotification();
        MechanicCallService.clearActiveAttempt(attemptId);

        Integer listenSec = 0;
        if ("ANSWERED_AUTO_CUT".equals(outcome) || "ANSWERED_HUNG_UP".equals(outcome)) {
            listenSec = (int) Math.max(1L, Math.round((SystemClock.elapsedRealtime() - answeredElapsedMs) / 1000.0));
        }
        Integer attendPayload = attendSeconds >= 0 ? attendSeconds : null;

        postCallEventAsync("ENDED", outcome, attendPayload, listenSec);

        if (openTicketPage && !ticketUrl.isEmpty()) {
            Intent openMain = new Intent(this, MainActivity.class);
            openMain.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            openMain.putExtra(MainActivity.EXTRA_OPEN_URL, ticketUrl);
            startActivity(openMain);
        }

        finish();
    }

    private void stopAllAudio() {
        mainHandler.removeCallbacks(timerTickRunnable);
        mainHandler.removeCallbacks(ringTimeoutRunnable);
        mainHandler.removeCallbacks(speechSafetyCutRunnable);
        stopRingtoneAndVibration();
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (Exception ignored) {}
            tts = null;
        }
    }

    private void dismissCallNotification() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(MechanicCallService.INCOMING_CALL_NOTIFICATION_ID);
            }
        } catch (Exception ignored) {}
    }

    private void postCallEventAsync(
        String event,
        String outcome,
        Integer attendSec,
        Integer listenSec
    ) {
        final String baseUrl = MechanicCallPrefs.getApiBaseUrl(this);
        final String token = MechanicCallPrefs.getAuthToken(this);
        final String companySlug = MechanicCallPrefs.getCompanySlug(this);
        if (baseUrl.isEmpty() || token.isEmpty() || callId.isEmpty() || attemptId.isEmpty()) {
            return;
        }

        networkExecutor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(baseUrl + "/api/mechanic-calls/events");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setDoOutput(true);
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(6000);
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setRequestProperty("Authorization", "Bearer " + token);
                conn.setRequestProperty("x-company-slug", companySlug);

                JSONObject body = new JSONObject();
                body.put("callId", callId);
                body.put("attemptId", attemptId);
                body.put("attemptNumber", attemptNumber);
                body.put("event", event);
                body.put("clientPlatform", "ANDROID_APK");
                if (outcome != null) body.put("outcome", outcome);
                if (attendSec != null) body.put("attendSeconds", attendSec);
                if (listenSec != null) body.put("listenSeconds", listenSec);

                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bytes);
                }
                conn.getResponseCode();
            } catch (Exception ignored) {
                // Non-blocking telemetry
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    @Override
    protected void onDestroy() {
        stopAllAudio();
        try {
            unregisterReceiver(cancelReceiver);
        } catch (Exception ignored) {}
        networkExecutor.shutdown();
        super.onDestroy();
    }
}
