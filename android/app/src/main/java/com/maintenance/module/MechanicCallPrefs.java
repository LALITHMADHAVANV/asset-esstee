package com.maintenance.module;

import android.content.Context;
import android.content.SharedPreferences;

public final class MechanicCallPrefs {
    private static final String PREF_NAME = "geartrack_mechanic_call_prefs";
    private static final String KEY_ENABLED = "monitoring_enabled";
    private static final String KEY_API_BASE_URL = "api_base_url";
    private static final String KEY_AUTH_TOKEN = "auth_token";
    private static final String KEY_COMPANY_SLUG = "company_slug";
    private static final String KEY_USER_UID = "user_uid";
    private static final String KEY_USER_NAME = "user_name";
    private static final String KEY_USER_ROLE = "user_role";

    private MechanicCallPrefs() {}

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
    }

    public static void saveConfig(
        Context context,
        String apiBaseUrl,
        String authToken,
        String companySlug,
        String userUid,
        String userName,
        String userRole
    ) {
        prefs(context)
            .edit()
            .putBoolean(KEY_ENABLED, true)
            .putString(KEY_API_BASE_URL, sanitizeBaseUrl(apiBaseUrl))
            .putString(KEY_AUTH_TOKEN, authToken != null ? authToken.trim() : "")
            .putString(KEY_COMPANY_SLUG, companySlug != null ? companySlug.trim() : "esstee")
            .putString(KEY_USER_UID, userUid != null ? userUid.trim() : "")
            .putString(KEY_USER_NAME, userName != null ? userName.trim() : "Mechanic")
            .putString(KEY_USER_ROLE, userRole != null ? userRole.trim() : "MECHANIC")
            .apply();
    }

    public static void clear(Context context) {
        prefs(context).edit().clear().apply();
    }

    public static boolean isEnabled(Context context) {
        SharedPreferences p = prefs(context);
        return p.getBoolean(KEY_ENABLED, false) && !getAuthToken(context).isEmpty() && !getApiBaseUrl(context).isEmpty();
    }

    public static String getApiBaseUrl(Context context) {
        return prefs(context).getString(KEY_API_BASE_URL, "");
    }

    public static String getAuthToken(Context context) {
        return prefs(context).getString(KEY_AUTH_TOKEN, "");
    }

    public static String getCompanySlug(Context context) {
        return prefs(context).getString(KEY_COMPANY_SLUG, "esstee");
    }

    public static String getUserName(Context context) {
        return prefs(context).getString(KEY_USER_NAME, "Mechanic");
    }

    private static String sanitizeBaseUrl(String raw) {
        if (raw == null) return "";
        String trimmed = raw.trim();
        while (trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        return trimmed;
    }
}
