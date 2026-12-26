package com.maintenance.module;

import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private static final long BACK_EXIT_INTERVAL_MS = 2000L;
    public static final String EXTRA_OPEN_URL = "open_url";

    private static final String BACK_HANDLER_JS =
        "(function() {" +
        "  try {" +
        "    if (typeof window.__gearTrackHandleBack === 'function' && window.__gearTrackHandleBack()) {" +
        "      return true;" +
        "    }" +
        "    var backEvent = new CustomEvent('geartrack-back', { cancelable: true });" +
        "    if (!window.dispatchEvent(backEvent)) {" +
        "      return true;" +
        "    }" +
        "    var isVisible = function(el) {" +
        "      if (!el) return false;" +
        "      var style = window.getComputedStyle(el);" +
        "      return style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0;" +
        "    };" +
        "    var notifPanel = document.getElementById('workspace-notification-panel') || document.querySelector('.workspace-notification-panel');" +
        "    if (isVisible(notifPanel)) {" +
        "      document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));" +
        "      return true;" +
        "    }" +
        "    var dialogs = document.querySelectorAll('[role=\"dialog\"][aria-modal=\"true\"], [aria-modal=\"true\"]');" +
        "    for (var i = dialogs.length - 1; i >= 0; i--) {" +
        "      if (isVisible(dialogs[i])) {" +
        "        var closeBtn = dialogs[i].querySelector('button[aria-label*=\"Close\" i], button[aria-label*=\"Dismiss\" i], button[title*=\"Close\" i]');" +
        "        if (closeBtn) { closeBtn.click(); return true; }" +
        "        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));" +
        "        return true;" +
        "      }" +
        "    }" +
        "    var mobileNav = document.getElementById('mobile-navigation');" +
        "    if (isVisible(mobileNav)) {" +
        "      var navClose = mobileNav.querySelector('button[aria-label=\"Close navigation\"]');" +
        "      if (navClose) { navClose.click(); return true; }" +
        "    }" +
        "    var params = new URLSearchParams(window.location.search);" +
        "    if (params.get('tab') !== 'ppm') {" +
        "      var scanBackBtn = document.querySelector('button[aria-label=\"Back to scanned asset\"], button[aria-label=\"Back to asset hub\"]');" +
        "      if (isVisible(scanBackBtn)) {" +
        "        scanBackBtn.click();" +
        "        return true;" +
        "      }" +
        "    }" +
        "  } catch (e) {}" +
        "  return false;" +
        "})();";

    private long lastBackPressedAt = 0L;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SafePushNotificationsPlugin.class);
        registerPlugin(MechanicCallPlugin.class);
        super.onCreate(savedInstanceState);
        enablePersistentWebStorage();
        applySafeSystemBarInsets();
        registerBackNavigationHandler();
        handleOpenUrlIntent(getIntent());
    }

    @Override
    public void onPause() {
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    public void onStop() {
        CookieManager.getInstance().flush();
        super.onStop();
    }

    private void enablePersistentWebStorage() {
        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            cookieManager.setAcceptThirdPartyCookies(webView, true);
            WebSettings settings = webView.getSettings();
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleOpenUrlIntent(intent);
    }

    private void handleOpenUrlIntent(Intent intent) {
        if (intent == null) return;
        String openPath = intent.getStringExtra(EXTRA_OPEN_URL);
        if (openPath == null || openPath.trim().isEmpty()) return;
        intent.removeExtra(EXTRA_OPEN_URL);

        final String cleanPath = openPath.trim();
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        WebView webView = this.bridge.getWebView();
        webView.post(() -> {
            String targetUrl = cleanPath;
            if (!cleanPath.startsWith("http://") && !cleanPath.startsWith("https://")) {
                String baseUrl = MechanicCallPrefs.getApiBaseUrl(this);
                if (baseUrl == null || baseUrl.isEmpty()) {
                    String currentUrl = webView.getUrl();
                    if (currentUrl != null && !currentUrl.isEmpty()) {
                        try {
                            Uri parsed = Uri.parse(currentUrl);
                            if (parsed.getScheme() != null && parsed.getEncodedAuthority() != null) {
                                baseUrl = parsed.getScheme() + "://" + parsed.getEncodedAuthority();
                            }
                        } catch (Exception ignored) {}
                    }
                }
                if (baseUrl != null && !baseUrl.isEmpty()) {
                    targetUrl = baseUrl + (cleanPath.startsWith("/") ? cleanPath : "/" + cleanPath);
                }
            }
            if (targetUrl.startsWith("http://") || targetUrl.startsWith("https://")) {
                webView.loadUrl(targetUrl);
            }
        });
    }

    @SuppressWarnings("deprecation")
    private void applySafeSystemBarInsets() {
        Window window = getWindow();
        if (window != null) {
            WindowCompat.setDecorFitsSystemWindows(window, false);
            window.getDecorView().setBackgroundColor(Color.WHITE);
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) {
                window.setStatusBarColor(Color.WHITE);
                window.setNavigationBarColor(Color.WHITE);
            }
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
            if (controller != null) {
                controller.setAppearanceLightStatusBars(true);
                controller.setAppearanceLightNavigationBars(true);
            }
        }

        View contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            contentView.setBackgroundColor(Color.WHITE);
            ViewCompat.setOnApplyWindowInsetsListener(contentView, (view, windowInsets) -> {
                Insets systemBars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
                int bottomPadding = Math.max(systemBars.bottom, ime.bottom);
                view.setPadding(systemBars.left, systemBars.top, systemBars.right, bottomPadding);

                return new WindowInsetsCompat.Builder(windowInsets)
                    .setInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout(),
                        Insets.NONE
                    )
                    .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                    .setVisible(WindowInsetsCompat.Type.ime(), false)
                    .build();
            });
            ViewCompat.requestApplyInsets(contentView);
        }

        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().getSettings().setTextZoom(100);
        }
    }

    private void registerBackNavigationHandler() {
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = bridge != null ? bridge.getWebView() : null;
                if (webView == null) {
                    handleRootExitBack(this);
                    return;
                }

                webView.evaluateJavascript(BACK_HANDLER_JS, result -> {
                    if ("true".equals(result)) {
                        return;
                    }
                    if (webView.canGoBack()) {
                        webView.goBack();
                        return;
                    }
                    String fallbackUrl = resolveFallbackDashboardUrl(webView.getUrl());
                    if (fallbackUrl != null) {
                        webView.loadUrl(fallbackUrl);
                        return;
                    }
                    handleRootExitBack(this);
                });
            }
        });
    }

    private void handleRootExitBack(OnBackPressedCallback callback) {
        long now = SystemClock.elapsedRealtime();
        if (now - lastBackPressedAt <= BACK_EXIT_INTERVAL_MS) {
            callback.setEnabled(false);
            getOnBackPressedDispatcher().onBackPressed();
            return;
        }
        lastBackPressedAt = now;
        Toast.makeText(this, "Press back again to exit", Toast.LENGTH_SHORT).show();
    }

    private String resolveFallbackDashboardUrl(String currentUrl) {
        if (currentUrl == null || currentUrl.isEmpty()) {
            return null;
        }
        try {
            Uri uri = Uri.parse(currentUrl);
            String scheme = uri.getScheme();
            String authority = uri.getEncodedAuthority();
            String path = uri.getPath();
            if (scheme == null || authority == null || path == null) {
                return null;
            }
            String base = scheme + "://" + authority;
            if (path.matches("^/[^/]+/dashboard/.+")) {
                String company = path.split("/")[1];
                return base + "/" + company + "/dashboard";
            }
            if (path.matches("^/[^/]+/(scan(?:/.*)?|call-booking(?:/.*)?)$")) {
                String company = path.split("/")[1];
                return base + "/" + company + "/dashboard";
            }
            if (path.matches("^/dashboard/.+") || path.matches("^/(scan(?:/.*)?|call-booking(?:/.*)?)$")) {
                return base + "/dashboard";
            }
        } catch (Exception ignored) {
            // Fall through to root exit prompt
        }
        return null;
    }
}
