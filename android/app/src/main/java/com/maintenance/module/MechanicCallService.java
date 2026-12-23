package com.maintenance.module;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Persistent foreground service that keeps the mechanic's APK connected to the
 * breakdown call queue while data is on — even when the screen is off or locked.
 */
public class MechanicCallService extends Service {

    private static final String TAG = "MechanicCallService";
    public static final String CHANNEL_MONITOR = "geartrack_call_monitor";
    public static final String CHANNEL_INCOMING_CALL = "geartrack_incoming_calls";
    public static final int MONITOR_NOTIFICATION_ID = 41001;
    public static final int INCOMING_CALL_NOTIFICATION_ID = 41002;

    public static final String ACTION_START = "com.maintenance.module.action.START_CALL_MONITOR";
    public static final String ACTION_STOP = "com.maintenance.module.action.STOP_CALL_MONITOR";
    public static final String ACTION_CANCEL_CALL = "com.maintenance.module.action.CANCEL_ACTIVE_CALL";
    public static final String EXTRA_CANCEL_TICKET_ID = "cancel_ticket_id";

    private static final AtomicBoolean RUNNING = new AtomicBoolean(false);
    private static volatile String activeRingingAttemptId = "";
    private static volatile String activeRingingTicketId = "";

    private ScheduledExecutorService scheduler;

    public static boolean isRunning() {
        return RUNNING.get();
    }

    public static void markActiveAttempt(String attemptId, String ticketId) {
        activeRingingAttemptId = attemptId != null ? attemptId : "";
        activeRingingTicketId = ticketId != null ? ticketId : "";
    }

    public static void clearActiveAttempt(String attemptId) {
        if (attemptId == null || attemptId.equals(activeRingingAttemptId)) {
            activeRingingAttemptId = "";
            activeRingingTicketId = "";
        }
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
        scheduler.scheduleWithFixedDelay(this::pollPendingCalls, 1, 4, TimeUnit.SECONDS);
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
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(6000);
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
                Intent cancelIntent = new Intent(ACTION_CANCEL_CALL);
                cancelIntent.setPackage(getPackageName());
                cancelIntent.putExtra(EXTRA_CANCEL_TICKET_ID, activeRingingTicketId);
                sendBroadcast(cancelIntent);
                clearActiveAttempt(null);
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.cancel(INCOMING_CALL_NOTIFICATION_ID);
            }

            // 2. Trigger full-screen incoming call when a new attempt is due
            JSONObject dueCall = json.optJSONObject("dueCall");
            if (dueCall == null) return;

            String attemptId = dueCall.optString("attemptId", "");
            String ticketId = dueCall.optString("ticketId", "");
            if (attemptId.isEmpty() || attemptId.equals(activeRingingAttemptId)) {
                return;
            }

            markActiveAttempt(attemptId, ticketId);
            launchIncomingCall(dueCall);
        } catch (Exception ex) {
            // Transient offline / cellular handoff — silently retry on next tick
            Log.d(TAG, "Poll skipped: " + ex.getMessage());
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private void launchIncomingCall(JSONObject dueCall) {
        wakeDeviceBriefly();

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

        PendingIntent fullScreenPendingIntent = PendingIntent.getActivity(
            this,
            202,
            callIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String machineId = dueCall.optString("machineId", "Machine");
        String line = dueCall.optString("line", "");
        String fault = dueCall.optString("faultCategory", "Breakdown Alert");
        int attemptNum = dueCall.optInt("attemptNumber", 1);

        Notification callNotification = new NotificationCompat.Builder(this, CHANNEL_INCOMING_CALL)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Breakdown Call #" + attemptNum + " • " + machineId)
            .setContentText(line + " — " + fault)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(true)
            .setContentIntent(fullScreenPendingIntent)
            .setFullScreenIntent(fullScreenPendingIntent, true)
            .build();

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify(INCOMING_CALL_NOTIFICATION_ID, callNotification);
        }

        // Direct launch when allowed (foreground/exempted) so the call screen opens immediately
        try {
            startActivity(callIntent);
        } catch (Exception ignored) {
            // Full-screen intent notification handles lock-screen / background wakeup on Android 10+
        }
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
                wl.acquire(10_000L);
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
        callChannel.setDescription("Full-screen ringing alerts when a machine breakdown is assigned");
        callChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        callChannel.setSound(null, null); // IncomingCallActivity plays looping ringtone directly
        callChannel.enableVibration(true);
        nm.createNotificationChannel(callChannel);
    }

    private void stopMonitoringInternal() {
        RUNNING.set(false);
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
