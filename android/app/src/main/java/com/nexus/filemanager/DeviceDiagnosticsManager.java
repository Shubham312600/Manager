package com.nexus.filemanager;

import android.Manifest;
import android.app.ActivityManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkInfo;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import androidx.core.content.ContextCompat;
import java.io.File;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Privacy-safe Android Device & System Diagnostics (Part 5).
 * Clearly separates whole-device RAM from app-process memory and whole-volume
 * storage from app-accessible storage. Never reads IMEI, serial numbers,
 * advertising IDs, contacts, call logs, or precise location.
 */
public final class DeviceDiagnosticsManager {
    public static final String PRIVACY_NOTE =
        "Privacy-safe diagnostics only: never collects IMEI, device serial numbers, advertising IDs, contacts, call logs, or precise location.";

    private DeviceDiagnosticsManager() {}

    public static JSONObject collectDiagnostics(Context context) {
        JSONObject report = new JSONObject();
        try {
            report.put("ok", true);
            report.put("runtime", "android_native");
            report.put("appVersion", BuildConfig.VERSION_NAME);
            report.put("appVersionCode", BuildConfig.VERSION_CODE);
            report.put("osLabel", "Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")");
            report.put("androidApiLevel", Build.VERSION.SDK_INT);
            String manufacturer = Build.MANUFACTURER != null ? Build.MANUFACTURER : "";
            String model = Build.MODEL != null ? Build.MODEL : "";
            report.put("deviceModel", (manufacturer + " " + model).trim());
            String[] abis = Build.SUPPORTED_ABIS != null ? Build.SUPPORTED_ABIS : new String[0];
            report.put("cpuArch", abis.length > 0 ? abis[0] : "unknown");

            JSONArray abisArr = new JSONArray();
            for (String abi : abis) {
                if (abi != null) abisArr.put(abi);
            }
            report.put("supportedAbis", abisArr);

            report.put("memory", collectMemoryMetrics(context));
            report.put("volumes", collectVolumeMetrics(context));
            report.put("permissions", collectPermissionMetrics(context));
            report.put("network", collectNetworkSummary(context));
            report.put("privacyNote", PRIVACY_NOTE);
            report.put("collectedAt", System.currentTimeMillis());
        } catch (Exception e) {
            try {
                report.put("ok", false);
                report.put("error", "Unable to collect device diagnostics.");
            } catch (Exception ignored) {}
        }
        return report;
    }

    private static JSONArray collectMemoryMetrics(Context context) throws Exception {
        JSONArray list = new JSONArray();
        try {
            ActivityManager am = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null) {
                ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                am.getMemoryInfo(mi);
                JSONObject deviceMem = new JSONObject();
                deviceMem.put("scope", "whole_device");
                deviceMem.put("label", "Device System RAM");
                deviceMem.put("totalBytes", mi.totalMem);
                deviceMem.put("availableBytes", mi.availMem);
                deviceMem.put("usedBytes", Math.max(0L, mi.totalMem - mi.availMem));
                deviceMem.put("lowMemory", mi.lowMemory);
                list.put(deviceMem);
            }
        } catch (Exception ignored) {}

        Runtime rt = Runtime.getRuntime();
        long maxHeap = rt.maxMemory();
        long usedHeap = Math.max(0L, rt.totalMemory() - rt.freeMemory());
        JSONObject appMem = new JSONObject();
        appMem.put("scope", "app_process");
        appMem.put("label", "ZManager App Process JVM Heap");
        appMem.put("totalBytes", maxHeap);
        appMem.put("availableBytes", Math.max(0L, maxHeap - usedHeap));
        appMem.put("usedBytes", usedHeap);
        list.put(appMem);

        return list;
    }

    private static JSONArray collectVolumeMetrics(Context context) throws Exception {
        JSONArray volumes = new JSONArray();
        try {
            File extDir = Environment.getExternalStorageDirectory();
            if (extDir != null && extDir.exists()) {
                StatFs stat = new StatFs(extDir.getAbsolutePath());
                long total = stat.getTotalBytes();
                long free = stat.getAvailableBytes();
                JSONObject v = new JSONObject();
                v.put("id", "local_internal");
                v.put("label", "Primary Shared Storage Volume");
                v.put("scope", "whole_volume");
                v.put("totalBytes", total);
                v.put("freeBytes", free);
                v.put("usedBytes", Math.max(0L, total - free));
                v.put("accessible", hasAllFilesAccess(context));
                volumes.put(v);
            }
        } catch (Exception ignored) {}

        try {
            File appDir = context.getExternalFilesDir(null);
            if (appDir != null && appDir.exists()) {
                StatFs stat = new StatFs(appDir.getAbsolutePath());
                long total = stat.getTotalBytes();
                long free = stat.getAvailableBytes();
                JSONObject v = new JSONObject();
                v.put("id", "app_external_files");
                v.put("label", "App-Specific External Storage");
                v.put("scope", "app_accessible");
                v.put("totalBytes", total);
                v.put("freeBytes", free);
                v.put("usedBytes", Math.max(0L, total - free));
                v.put("accessible", true);
                volumes.put(v);
            }
        } catch (Exception ignored) {}
        return volumes;
    }

    private static JSONArray collectPermissionMetrics(Context context) throws Exception {
        JSONArray perms = new JSONArray();

        JSONObject allFiles = new JSONObject();
        allFiles.put("name", Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
            ? "MANAGE_EXTERNAL_STORAGE (All Files Access)"
            : "READ_EXTERNAL_STORAGE");
        allFiles.put("state", hasAllFilesAccess(context) ? "granted" : "denied");
        allFiles.put("detail", Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
            ? "Required only for broad local folder management outside SAF/MediaStore."
            : "Legacy shared storage read permission.");
        perms.put(allFiles);

        JSONObject media = new JSONObject();
        media.put("name", "Scoped MediaStore Access");
        try {
            JSONObject mediaStatus = MediaStoreIndexer.getPermissionStatusJson(context);
            String img = mediaStatus.optString("images", "denied");
            String vid = mediaStatus.optString("videos", "denied");
            String aud = mediaStatus.optString("audio", "denied");
            String state = ("granted".equals(img) && "granted".equals(vid) && "granted".equals(aud))
                ? "granted"
                : ("granted".equals(img) || "granted".equals(vid) || "granted".equals(aud)
                    || "partial".equals(img) || "partial".equals(vid))
                ? "partial"
                : "denied";
            media.put("state", state);
            media.put("detail", "Images: " + img + ", Videos: " + vid + ", Audio: " + aud);
        } catch (Exception ignored) {
            media.put("state", "denied");
            media.put("detail", "Unable to query MediaStore permission status.");
        }
        perms.put(media);

        if (Build.VERSION.SDK_INT >= 33) {
            boolean notifGranted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED;
            JSONObject notif = new JSONObject();
            notif.put("name", "POST_NOTIFICATIONS");
            notif.put("state", notifGranted ? "granted" : "denied");
            notif.put("detail", "Used for long-running background sync and transfer progress alerts.");
            perms.put(notif);
        }

        return perms;
    }

    @SuppressWarnings("deprecation")
    private static JSONObject collectNetworkSummary(Context context) throws Exception {
        JSONObject net = new JSONObject();
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) {
                net.put("connected", false);
                net.put("type", "unknown");
                net.put("isMetered", JSONObject.NULL);
                net.put("detail", "ConnectivityManager service unavailable.");
                return net;
            }
            boolean metered = cm.isActiveNetworkMetered();
            boolean connected = false;
            String type = "offline";
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Network active = cm.getActiveNetwork();
                NetworkCapabilities caps = active != null ? cm.getNetworkCapabilities(active) : null;
                if (caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
                    connected = true;
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) type = "wifi";
                    else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) type = "cellular";
                    else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) type = "ethernet";
                    else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) type = "vpn";
                    else type = "other";
                }
            } else {
                NetworkInfo info = cm.getActiveNetworkInfo();
                if (info != null && info.isConnected()) {
                    connected = true;
                    type = info.getTypeName() != null ? info.getTypeName().toLowerCase() : "connected";
                }
            }
            net.put("connected", connected);
            net.put("type", type);
            net.put("isMetered", connected ? metered : JSONObject.NULL);
            net.put("detail", connected
                ? ("Connected via " + type.toUpperCase() + (metered ? " (metered)" : " (unmetered)"))
                : "No active internet connectivity detected.");
        } catch (Exception e) {
            net.put("connected", false);
            net.put("type", "unknown");
            net.put("isMetered", JSONObject.NULL);
            net.put("detail", "Network state could not be queried.");
        }
        return net;
    }

    private static boolean hasAllFilesAccess(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return Environment.isExternalStorageManager();
        }
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.READ_EXTERNAL_STORAGE
        ) == PackageManager.PERMISSION_GRANTED;
    }

    /**
     * Pure deterministic JVM-testable helper for evaluating APK SDK + ABI compatibility against a device.
     */
    public static java.util.List<String> evaluateApkCompatibilityWarnings(
        int deviceSdk,
        String[] deviceAbis,
        int apkMinSdk,
        String[] apkAbis
    ) {
        java.util.List<String> warnings = new java.util.ArrayList<String>();
        if (apkMinSdk > 0 && deviceSdk > 0 && apkMinSdk > deviceSdk) {
            warnings.add("APK requires Android API " + apkMinSdk + " (this device runs API " + deviceSdk + ").");
        }
        if (apkAbis != null && apkAbis.length > 0 && deviceAbis != null && deviceAbis.length > 0) {
            boolean hasOverlap = false;
            for (String a : apkAbis) {
                if (a == null) continue;
                for (String d : deviceAbis) {
                    if (a.equals(d)) {
                        hasOverlap = true;
                        break;
                    }
                }
                if (hasOverlap) break;
            }
            if (!hasOverlap) {
                warnings.add("No matching native ABI found between APK libraries and device supported ABIs.");
            }
        }
        return warnings;
    }

    /**
     * JSON bridge wrapper for evaluating APK SDK + ABI compatibility against a device.
     */
    public static JSONObject evaluateApkCompatibility(
        int deviceSdk,
        String[] deviceAbis,
        int apkMinSdk,
        String[] apkAbis
    ) {
        JSONObject res = new JSONObject();
        JSONArray warnings = new JSONArray();
        try {
            java.util.List<String> list = evaluateApkCompatibilityWarnings(
                deviceSdk,
                deviceAbis,
                apkMinSdk,
                apkAbis
            );
            for (String w : list) {
                warnings.put(w);
            }
            res.put("deviceSdk", deviceSdk);
            res.put("compatible", list.isEmpty());
            res.put("warnings", warnings);
        } catch (Exception ignored) {}
        return res;
    }
}
