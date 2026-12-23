package com.maintenance.module;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "MechanicCall",
    permissions = {
        @Permission(
            strings = { Manifest.permission.POST_NOTIFICATIONS },
            alias = "notifications"
        )
    }
)
public class MechanicCallPlugin extends Plugin {

    @PluginMethod
    public void startMonitoring(PluginCall call) {
        String apiBaseUrl = call.getString("apiBaseUrl", "");
        String authToken = call.getString("authToken", "");
        String companySlug = call.getString("companySlug", "esstee");
        String userUid = call.getString("userUid", "");
        String userName = call.getString("userName", "Mechanic");
        String userRole = call.getString("userRole", "MECHANIC");

        if (apiBaseUrl == null || apiBaseUrl.trim().isEmpty() || authToken == null || authToken.trim().isEmpty()) {
            call.reject("apiBaseUrl and authToken are required");
            return;
        }

        MechanicCallPrefs.saveConfig(
            getContext(),
            apiBaseUrl,
            authToken,
            companySlug,
            userUid,
            userName,
            userRole
        );

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationsPermissionCallback");
            return;
        }

        startServiceNow(call);
    }

    @PermissionCallback
    private void notificationsPermissionCallback(PluginCall call) {
        startServiceNow(call);
    }

    private void startServiceNow(PluginCall call) {
        try {
            Intent intent = new Intent(getContext(), MechanicCallService.class);
            intent.setAction(MechanicCallService.ACTION_START);
            ContextCompat.startForegroundService(getContext(), intent);

            call.resolve(buildStatusObject());
        } catch (Exception ex) {
            call.reject("Failed to start MechanicCallService: " + ex.getMessage());
        }
    }

    @PluginMethod
    public void stopMonitoring(PluginCall call) {
        MechanicCallPrefs.clear(getContext());
        try {
            Intent intent = new Intent(getContext(), MechanicCallService.class);
            intent.setAction(MechanicCallService.ACTION_STOP);
            getContext().stopService(intent);
        } catch (Exception ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void dismissActiveCall(PluginCall call) {
        String ticketId = call.getString("ticketId", "");
        MechanicCallService.stopRingingAndCancelTimeout(getContext());
        Intent cancelIntent = new Intent(MechanicCallService.ACTION_CANCEL_CALL);
        cancelIntent.setPackage(getContext().getPackageName());
        cancelIntent.putExtra(MechanicCallService.EXTRA_CANCEL_TICKET_ID, ticketId);
        getContext().sendBroadcast(cancelIntent);
        call.resolve();
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void openOverlaySettings(PluginCall call) {
        try {
            Intent intent = new Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:" + getContext().getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        } catch (Exception ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void openFullScreenIntentSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            try {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            } catch (Exception ignored) {}
        }
        call.resolve();
    }

    @PluginMethod
    public void requestIgnoreBatteryOptimizations(PluginCall call) {
        try {
            Intent intent = new Intent(
                Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                Uri.parse("package:" + getContext().getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        } catch (Exception ignored) {}
        call.resolve();
    }

    private JSObject buildStatusObject() {
        JSObject ret = new JSObject();
        ret.put("running", MechanicCallService.isRunning());
        ret.put("canDrawOverlays", Settings.canDrawOverlays(getContext()));

        boolean canFullScreen = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            canFullScreen = nm == null || nm.canUseFullScreenIntent();
        }
        ret.put("canUseFullScreenIntent", canFullScreen);

        boolean ignoringBattery = true;
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
            ignoringBattery = pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
        }
        ret.put("ignoringBatteryOptimizations", ignoringBattery);
        return ret;
    }
}
