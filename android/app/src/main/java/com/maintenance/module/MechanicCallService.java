package com.maintenance.module;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.util.Log;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Persistent foreground service that detects new breakdown calls within ~2 seconds,
 * immediately starts ringing + vibrating, pops up IncomingCallActivity directly over
 * other apps (with Display Over Other Apps / Full-Screen Intent), and displays a
 * CallStyle incoming call banner with Answer/Decline controls.
 */
public class MechanicCallService extends Service {

    private static final String TAG = "MechanicCallService";
    public static final String CHANNEL_MONITOR = "geartrack_call_monitor";
    public static final String CHANNEL_INCOMING_CALL = "geartrack_incoming_calls_v2";
    public static final int MONITOR_NOTIFICATION_ID = 41001;
    public static final int INCOMING_CALL_NOTIFICATION_ID = 41002;

    public static final String ACTION_START = "com.maintenance.module.action.START_CALL_MONITOR";
    public static final String ACTION_STOP = "com.maintenance.module.action.STOP_CALL_MONITOR";
    public static final String ACTION_CANCEL_CALL = "com.maintenance.module.action.CANCEL_ACTIVE_CALL";
    public static final String EXTRA_CANCEL_TICKET_ID = "cancel_ticket_id";

    private static final AtomicBoolean RUNNING = new AtomicBoolean(false);
    private static final Handler MAIN_HANDLER = new Handler(Looper.getMainLooper());
    private static final ExecutorService EVENT_EXECUTOR = Executors.newCachedThreadPool();

    private static volatile String activeRingingCallId = "";
    private static volatile String activeRingingAttemptId = "";
    private static volatile int activeRingingAttemptNumber = 1;
    private static volatile String activeRingingTicketId = "";
    private static volatile long activeRingStartedElapsedMs = 0L;

    private static MediaPlayer sharedRingPlayer;
    private static Vibrator sharedVibrator;
    private static Runnable activeTimeoutRunnable;

    private ScheduledExecutorService scheduler;

    public static boolean isRunning() {
        return RUNNING.get();
    }

    public static long getActiveRingStartedElapsedMs() {
        return activeRingStartedElapsedMs;
    }

    public static synchronized void markActiveAttempt(
        String callId,
        String attemptId,
        int attemptNumber,
        String ticketId,
        long ringStartedElapsedMs
    ) {
        activeRingingCallId = callId != null ? callId : "";
        activeRingingAttemptId = attemptId != null ? attemptId : "";
        activeRingingAttemptNumber = attemptNumber;
        activeRingingTicketId = ticketId != null ? ticketId : "";
        activeRingStartedElapsedMs = ringStartedElapsedMs;
    }

    public static synchronized void clearActiveAttempt(String attemptId) {
        if (attemptId == null || attemptId.isEmpty() || attemptId.equals(activeRingingAttemptId)) {
            activeRingingCallId = "";
            activeRingingAttemptId = "";
            activeRingingAttemptNumber = 1;
            activeRingingTicketId = "";
            activeRingStartedElapsedMs = 0L;
        }
    }

    /**
     * Immediately stops looping ringtone, vibration, and missed-call timeout.
     */
    public static synchronized void stopRingingAndCancelTimeout(Context context) {
        if (activeTimeoutRunnable != null) {
            MAIN_HANDLER.removeCallbacks(activeTimeoutRunnable);
            activeTimeoutRunnable = null;
        }
        if (sharedRingPlayer != null) {
            try {
                if (sharedRingPlayer.isPlaying()) sharedRingPlayer.stop();
                sharedRingPlayer.release();
            } catch (Exception ignored) {}
            sharedRingPlayer = null;
        }
        if (sharedVibrator != null) {
            try {
                sharedVibrator.cancel();
            } catch (Exception ignored) {}
            sharedVibrator = null;
        }
        if (context != null) {
            try {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.cancel(INCOMING_CALL_NOTIFICATION_ID);
            } catch (Exception ignored) {}
        }
    }

    /**
     * Called when mechanic declines directly from the notification banner.
     */
    public static void declineActiveCall(
        Context context,
        String callId,
        String attemptId,
        int attemptNumber,
        String ticketId
    ) {
        stopRingingAndCancelTimeout(context);
        clearActiveAttempt(attemptId);

        Intent cancelIntent = new Intent(ACTION_CANCEL_CALL);
        cancelIntent.setPackage(context.getPackageName());
        cancelIntent.putExtra(EXTRA_CANCEL_TICKET_ID, ticketId != null ? ticketId : "");
        context.sendBroadcast(cancelIntent);

        reportCallEventAsync(context, callId, attemptId, attemptNumber, "ENDED", "DECLINED", null, 0);
    }

    public static void reportCallEventAsync(
        Context context,
        String callId,
        String attemptId,
        int attemptNumber,
        String event,
        String outcome,
        Integer attendSec,
        Integer listenSec
    ) {
        if (context == null || callId == null || callId.isEmpty() || attemptId == null || attemptId.isEmpty()) {
            return;
        }
        final Context appCtx = context.getApplicationContext();
        final String baseUrl = MechanicCallPrefs.getApiBaseUrl(appCtx);
        final String token = MechanicCallPrefs.getAuthToken(appCtx);
        final String companySlug = MechanicCallPrefs.getCompanySlug(appCtx);
        if (baseUrl.isEmpty() || token.isEmpty()) return;

        EVENT_EXECUTOR.execute(() -> {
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
    public void onCreate() {
        super.onCreate();
        createNotificationChannels();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;
        if (ACTION_STOP.equals(action) || !MechanicCallPrefs.isEnabled(this)) {
            stopMonitoringInternal();
            stopSelf();
            return START_NOT_STICKY;
        }

        startForegroundSafely();

        if (!RUNNING.getAndSet(true)) {
            startPollingLoop();
        }
        return START_STICKY;
    }

    private void startForegroundSafely() {
        String userName = MechanicCallPrefs.getUserName(this);
        Intent launchIntent = new Intent(this, MainActivity.class);
        PendingIntent contentPending = PendingIntent.getActivity(
            this,
            101,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification monitorNotification = new NotificationCompat.Builder(this, CHANNEL_MONITOR)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("GEAR TRACK Breakdown Call Line")
            .setContentText("Active for " + userName + " • Ready for incoming breakdown calls")
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(contentPending)
            .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                MONITOR_NOTIFICATION_ID,
                monitorNotification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            );
        } else {
            startForeground(MONITOR_NOTIFICATION_ID, monitorNotification);
        }
    }

    private void startPollingLoop() {
        scheduler = Executors.newSingleThreadScheduledExecutor();
        scheduler.scheduleWithFixedDelay(this::pollPendingCalls, 1, 2, TimeUnit.SECONDS);
    }

    private void pollPendingCalls() {
        if (!MechanicCallPrefs.isEnabled(this)) {
            stopMonitoringInternal();
            stopSelf();
            return;
        }

        HttpURLConnection conn = null;
        try {
            String baseUrl = MechanicCallPrefs.getApiBaseUrl(this);
            String token = MechanicCallPrefs.getAuthToken(this);
            String companySlug = MechanicCallPrefs.getCompanySlug(this);
            if (baseUrl.isEmpty() || token.isEmpty()) return;

            URL url = new URL(baseUrl + "/api/mechanic-calls/pending");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(5000);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("x-company-slug", companySlug);
            conn.setRequestProperty("Accept", "application/json");

            int code = conn.getResponseCode();
            if (code == 401 || code == 403) {
                Log.w(TAG, "Auth expired while polling mechanic calls (" + code + ")");
                return;
            }
            if (code < 200 || code >= 300) {
                return;
            }

            StringBuilder sb = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
            )) {
                String line;
                while ((line = reader.readLine()) != null) {
                    sb.append(line);
                }
            }

            JSONObject json = new JSONObject(sb.toString());
            if (!json.optBoolean("success", false)) return;

            // 1. If the currently ringing ticket has started work or closed, immediately stop ringing
            Set<String> activeTicketIds = new HashSet<>();
            JSONArray activeArr = json.optJSONArray("activeLoopTicketIds");
            if (activeArr != null) {
                for (int i = 0; i < activeArr.length(); i++) {
                    activeTicketIds.add(activeArr.optString(i, ""));
                }
            }
            if (!activeRingingTicketId.isEmpty() && !activeTicketIds.contains(activeRingingTicketId)) {
                String ticketToCancel = activeRingingTicketId;
                stopRingingAndCancelTimeout(this);
                clearActiveAttempt(null);
                Intent cancelIntent = new Intent(ACTION_CANCEL_CALL);
                cancelIntent.setPackage(getPackageName());
                cancelIntent.putExtra(EXTRA_CANCEL_TICKET_ID, ticketToCancel);
                sendBroadcast(cancelIntent);
            }

            // 2. Trigger direct ringing + full-screen incoming call when a new attempt is due
            JSONObject dueCall = json.optJSONObject("dueCall");
            if (dueCall == null) return;

            String callId = dueCall.optString("callId", "");
            String attemptId = dueCall.optString("attemptId", "");
            int attemptNum = dueCall.optInt("attemptNumber", 1);
            String ticketId = dueCall.optString("ticketId", "");
            if (attemptId.isEmpty() || attemptId.equals(activeRingingAttemptId)) {
                return;
            }

            long ringStartElapsed = SystemClock.elapsedRealtime();
            markActiveAttempt(callId, attemptId, attemptNum, ticketId, ringStartElapsed);
            launchIncomingCallDirectly(dueCall, ringStartElapsed);
        } catch (Exception ex) {
            Log.d(TAG, "Poll skipped: " + ex.getMessage());
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private void launchIncomingCallDirectly(JSONObject dueCall, long ringStartElapsed) {
        final String callId = dueCall.optString("callId", "");
        final String attemptId = dueCall.optString("attemptId", "");
        final int attemptNum = dueCall.optInt("attemptNumber", 1);
        final String ticketId = dueCall.optString("ticketId", "");
        final int ringTimeoutSec = Math.max(15, dueCall.optInt("ringTimeoutSeconds", 40));

        wakeDeviceBriefly();

        // 1. IMMEDIATELY start ringing + vibrating + report RING_STARTED (never wait for Activity tap!)
        startRingtoneAndVibrationNow(callId, attemptId, attemptNum, ticketId, ringTimeoutSec);
        reportCallEventAsync(this, callId, attemptId, attemptNum, "RING_STARTED", null, null, null);

        // 2. Build full-screen IncomingCallActivity Intent
        Intent fullScreenIntent = buildIncomingCallIntent(dueCall, ringStartElapsed, false);
        Intent autoAnswerIntent = buildIncomingCallIntent(dueCall, ringStartElapsed, true);

        PendingIntent fullScreenPendingIntent = PendingIntent.getActivity(
            this,
            202,
            fullScreenIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        PendingIntent answerPendingIntent = PendingIntent.getActivity(
            this,
            203,
            autoAnswerIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent declineBroadcast = new Intent(this, CallActionReceiver.class);
        declineBroadcast.setAction(CallActionReceiver.ACTION_DECLINE_CALL);
        declineBroadcast.putExtra(IncomingCallActivity.EXTRA_CALL_ID, callId);
        declineBroadcast.putExtra(IncomingCallActivity.EXTRA_ATTEMPT_ID, attemptId);
        declineBroadcast.putExtra(IncomingCallActivity.EXTRA_ATTEMPT_NUMBER, attemptNum);
        declineBroadcast.putExtra(IncomingCallActivity.EXTRA_TICKET_ID, ticketId);

        PendingIntent declinePendingIntent = PendingIntent.getBroadcast(
            this,
            204,
            declineBroadcast,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String machineId = dueCall.optString("machineId", "Machine");
        String unit = dueCall.optString("unit", "");
        String line = dueCall.optString("line", "");
        String fault = dueCall.optString("faultCategory", "Breakdown Alert");
        String callerTitle = "Breakdown #" + attemptNum + " • " + machineId;
        String locationAndFault = (unit.isEmpty() ? "" : unit + " • ") + line + " — " + fault;

        Person callerPerson = new Person.Builder()
            .setName(callerTitle)
            .setImportant(true)
            .build();

        // 3. Post Android CallStyle full-screen incoming call notification (pops up heads-up Answer/Decline + lockscreen full-screen)
        Notification callNotification = new NotificationCompat.Builder(this, CHANNEL_INCOMING_CALL)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(callerTitle)
            .setContentText(locationAndFault)
            .setStyle(
                NotificationCompat.CallStyle.forIncomingCall(
                    callerPerson,
                    declinePendingIntent,
                    answerPendingIntent
                )
            )
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setTimeoutAfter((ringTimeoutSec + 2) * 1000L)
            .setContentIntent(fullScreenPendingIntent)
            .setFullScreenIntent(fullScreenPendingIntent, true)
            .build();

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify(INCOMING_CALL_NOTIFICATION_ID, callNotification);
        }

        // 4. Directly open full-screen IncomingCallActivity immediately (succeeds over any app when Display Over Other Apps is enabled, or when app is foreground)
        MAIN_HANDLER.post(() -> {
            try {
                startActivity(fullScreenIntent);
            } catch (Exception ex) {
                Log.d(TAG, "Direct startActivity deferred to CallStyle/FullScreenIntent: " + ex.getMessage());
            }
        });
    }

    private Intent buildIncomingCallIntent(JSONObject dueCall, long ringStartElapsed, boolean autoAnswer) {
        Intent callIntent = new Intent(this, IncomingCallActivity.class);
        callIntent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
        );
        callIntent.putExtra(IncomingCallActivity.EXTRA_CALL_ID, dueCall.optString("callId", ""));
        callIntent.putExtra(IncomingCallActivity.EXTRA_ATTEMPT_ID, dueCall.optString("attemptId", ""));
        callIntent.putExtra(IncomingCallActivity.EXTRA_ATTEMPT_NUMBER, dueCall.optInt("attemptNumber", 1));
        callIntent.putExtra(IncomingCallActivity.EXTRA_TICKET_ID, dueCall.optString("ticketId", ""));
        callIntent.putExtra(IncomingCallActivity.EXTRA_MACHINE_ID, dueCall.optString("machineId", ""));
        callIntent.putExtra(IncomingCallActivity.EXTRA_MACHINE_NAME, dueCall.optString("machineName", ""));
        callIntent.putExtra(IncomingCallActivity.EXTRA_UNIT, dueCall.optString("unit", ""));
        callIntent.putExtra(IncomingCallActivity.EXTRA_ZONE, dueCall.optString("zone", ""));
        callIntent.putExtra(IncomingCallActivity.EXTRA_LINE, dueCall.optString("line", ""));
        callIntent.putExtra(IncomingCallActivity.EXTRA_FAULT_CATEGORY, dueCall.optString("faultCategory", ""));
        callIntent.putExtra(IncomingCallActivity.EXTRA_FAULT_DETAILS, dueCall.optString("faultDetails", ""));
        callIntent.putExtra(IncomingCallActivity.EXTRA_URGENCY, dueCall.optString("urgency", "CRITICAL"));
        callIntent.putExtra(IncomingCallActivity.EXTRA_VOICE_SCRIPT, dueCall.optString("voiceScript", ""));
        callIntent.putExtra(IncomingCallActivity.EXTRA_TICKET_URL, dueCall.optString("ticketUrl", ""));
        callIntent.putExtra(IncomingCallActivity.EXTRA_RING_TIMEOUT_SEC, dueCall.optInt("ringTimeoutSeconds", 40));
        callIntent.putExtra(IncomingCallActivity.EXTRA_IS_TEST, dueCall.optBoolean("isTest", false));
        callIntent.putExtra(IncomingCallActivity.EXTRA_RING_STARTED_ELAPSED_MS, ringStartElapsed);
        callIntent.putExtra(IncomingCallActivity.EXTRA_AUTO_ANSWER, autoAnswer);
        return callIntent;
    }

    private synchronized void startRingtoneAndVibrationNow(
        String callId,
        String attemptId,
        int attemptNum,
        String ticketId,
        int ringTimeoutSec
    ) {
        stopRingingAndCancelTimeout(null);

        try {
            Uri ringtoneUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            if (ringtoneUri == null) {
                ringtoneUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            }
            if (ringtoneUri != null) {
                sharedRingPlayer = new MediaPlayer();
                sharedRingPlayer.setAudioAttributes(
                    new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                );
                sharedRingPlayer.setDataSource(this, ringtoneUri);
                sharedRingPlayer.setLooping(true);
                sharedRingPlayer.prepare();
                sharedRingPlayer.start();
            }
        } catch (Exception ex) {
            Log.w(TAG, "Ringtone start warning: " + ex.getMessage());
        }

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vm = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                sharedVibrator = vm != null ? vm.getDefaultVibrator() : null;
            } else {
                sharedVibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            }
            if (sharedVibrator != null && sharedVibrator.hasVibrator()) {
                long[] pattern = new long[] { 0, 800, 500, 800, 500 };
                sharedVibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
            }
        } catch (Exception ignored) {}

        // Auto-miss timeout if mechanic doesn't answer within ringTimeoutSec (schedules 5-min retry)
        activeTimeoutRunnable = () -> {
            if (attemptId.equals(activeRingingAttemptId)) {
                stopRingingAndCancelTimeout(MechanicCallService.this);
                clearActiveAttempt(attemptId);

                Intent cancelIntent = new Intent(ACTION_CANCEL_CALL);
                cancelIntent.setPackage(getPackageName());
                cancelIntent.putExtra(EXTRA_CANCEL_TICKET_ID, ticketId);
                sendBroadcast(cancelIntent);

                reportCallEventAsync(
                    MechanicCallService.this,
                    callId,
                    attemptId,
                    attemptNum,
                    "ENDED",
                    "MISSED",
                    null,
                    0
                );
            }
        };
        MAIN_HANDLER.postDelayed(activeTimeoutRunnable, ringTimeoutSec * 1000L);
    }

    @SuppressWarnings("deprecation")
    private void wakeDeviceBriefly() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                PowerManager.WakeLock wl = pm.newWakeLock(
                    PowerManager.FULL_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP | PowerManager.ON_AFTER_RELEASE,
                    "GearTrack:IncomingCallWakeLock"
                );
                wl.acquire(12_000L);
            }
        } catch (Exception ignored) {}
    }

    private void createNotificationChannels() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel monitorChannel = new NotificationChannel(
            CHANNEL_MONITOR,
            "Breakdown Call Line (Background)",
            NotificationManager.IMPORTANCE_LOW
        );
        monitorChannel.setDescription("Keeps GEAR TRACK ready to receive breakdown voice calls");
        monitorChannel.setShowBadge(false);
        nm.createNotificationChannel(monitorChannel);

        NotificationChannel callChannel = new NotificationChannel(
            CHANNEL_INCOMING_CALL,
            "Incoming Breakdown Calls",
            NotificationManager.IMPORTANCE_HIGH
        );
        callChannel.setDescription("Direct full-screen ringing alerts when a machine breakdown is assigned");
        callChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        callChannel.setBypassDnd(true);
        callChannel.setSound(null, null); // MechanicCallService plays real looping ringtone immediately
        callChannel.enableVibration(true);
        nm.createNotificationChannel(callChannel);
    }

    private void stopMonitoringInternal() {
        RUNNING.set(false);
        stopRingingAndCancelTimeout(this);
        clearActiveAttempt(null);
        if (scheduler != null) {
            scheduler.shutdownNow();
            scheduler = null;
        }
        try {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } catch (Exception ignored) {}
    }

    @Override
    public void onDestroy() {
        stopMonitoringInternal();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
