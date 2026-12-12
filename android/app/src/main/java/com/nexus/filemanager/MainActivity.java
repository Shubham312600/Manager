package com.nexus.filemanager;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.StatFs;
import android.provider.Settings;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Respect Android 15+ edge-to-edge system bars and display cutouts so top header
        // and bottom navigation bar never overlap system status or navigation controls.
        View contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            ViewCompat.setOnApplyWindowInsetsListener(contentView, (view, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(contentView);
        }

        // Configure WebView cookies, User-Agent, and real native OS storage bridge.
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            WebSettings settings = webView.getSettings();
            String ua = settings.getUserAgentString();
            if (ua != null) {
                settings.setUserAgentString(
                    ua.replace("; wv)", ")").replace("Version/4.0 ", "")
                );
            }
            settings.setJavaScriptCanOpenWindowsAutomatically(true);
            settings.setSupportMultipleWindows(false);
            settings.setDomStorageEnabled(true);
            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            cookieManager.setAcceptThirdPartyCookies(webView, true);

            webView.addJavascriptInterface(new NexusNativeBridge(), "NexusNative");
        }
    }

    @Override
    public void onPause() {
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    public void onResume() {
        super.onResume();
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().post(() ->
                this.bridge.getWebView().evaluateJavascript(
                    "window.dispatchEvent(new Event('nexus-native-resume'));",
                    null
                )
            );
        }
    }

    private class NexusNativeBridge {
        @JavascriptInterface
        public boolean hasAllFilesAccess() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                return Environment.isExternalStorageManager();
            }
            return ContextCompat.checkSelfPermission(
                MainActivity.this,
                Manifest.permission.READ_EXTERNAL_STORAGE
            ) == PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface
        public boolean requestAllFilesAccess() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                try {
                    Intent intent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                    intent.setData(Uri.parse("package:" + getPackageName()));
                    startActivity(intent);
                    return true;
                } catch (Exception e) {
                    try {
                        Intent fallback = new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                        startActivity(fallback);
                        return true;
                    } catch (Exception ignored) {
                        return false;
                    }
                }
            }
            return false;
        }

        @JavascriptInterface
        public String getStorageStats() {
            try {
                JSONObject root = new JSONObject();

                // Real Internal Storage metrics via Android StatFs
                File internalDir = Environment.getExternalStorageDirectory();
                if (internalDir != null && internalDir.exists()) {
                    StatFs stat = new StatFs(internalDir.getAbsolutePath());
                    long total = stat.getTotalBytes();
                    long free = stat.getAvailableBytes();
                    long used = Math.max(0L, total - free);
                    JSONObject internal = new JSONObject();
                    internal.put("path", internalDir.getAbsolutePath());
                    internal.put("totalBytes", total);
                    internal.put("freeBytes", free);
                    internal.put("usedBytes", used);
                    root.put("internal", internal);
                }

                // Detect real mounted removable SD Card / USB OTG volumes
                File[] externalDirs = getExternalFilesDirs(null);
                if (externalDirs != null && externalDirs.length > 1) {
                    for (int i = 1; i < externalDirs.length; i++) {
                        File ext = externalDirs[i];
                        if (ext == null || !ext.exists()) continue;
                        String absPath = ext.getAbsolutePath();
                        int androidIdx = absPath.indexOf("/Android/data/");
                        String volumeRoot = androidIdx > 0 ? absPath.substring(0, androidIdx) : absPath;
                        File volFile = new File(volumeRoot);
                        if (!volFile.exists()) continue;

                        StatFs volStat = new StatFs(volFile.getAbsolutePath());
                        long total = volStat.getTotalBytes();
                        long free = volStat.getAvailableBytes();
                        long used = Math.max(0L, total - free);
                        JSONObject volJson = new JSONObject();
                        volJson.put("path", volFile.getAbsolutePath());
                        volJson.put("totalBytes", total);
                        volJson.put("freeBytes", free);
                        volJson.put("usedBytes", used);

                        String lower = volumeRoot.toLowerCase();
                        if (lower.contains("usb") || lower.contains("otg")) {
                            if (!root.has("usbOtg")) root.put("usbOtg", volJson);
                        } else {
                            if (!root.has("sdCard")) root.put("sdCard", volJson);
                        }
                    }
                }

                root.put("hasAllFilesAccess", hasAllFilesAccess());
                return root.toString();
            } catch (Exception e) {
                return "{}";
            }
        }
    }
}
