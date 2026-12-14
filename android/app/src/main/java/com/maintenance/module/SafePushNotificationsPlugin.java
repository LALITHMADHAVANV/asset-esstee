package com.maintenance.module;

import android.Manifest;
import com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

/**
 * SafePushNotificationsPlugin
 * Extends Capacitor's PushNotificationsPlugin and guards register() when Firebase
 * google_app_id is not configured, preventing crashes while enabling full FCM when present.
 */
@CapacitorPlugin(
    name = "PushNotifications",
    permissions = @Permission(
        strings = { Manifest.permission.POST_NOTIFICATIONS },
        alias = "receive"
    )
)
public class SafePushNotificationsPlugin extends PushNotificationsPlugin {

    @Override
    @PluginMethod
    public void register(PluginCall call) {
        int googleAppIdRes = getContext()
            .getResources()
            .getIdentifier("google_app_id", "string", getContext().getPackageName());
        if (googleAppIdRes == 0) {
            call.resolve();
            return;
        }
        try {
            super.register(call);
        } catch (Exception ex) {
            call.resolve();
        }
    }
}
