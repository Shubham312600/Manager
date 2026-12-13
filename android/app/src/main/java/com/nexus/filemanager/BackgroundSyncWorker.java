package com.nexus.filemanager;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.net.Uri;
import android.os.Environment;
import androidx.annotation.NonNull;
import androidx.work.Data;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.File;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.util.List;
import java.util.Locale;
import org.json.JSONObject;

/**
 * Real AndroidX WorkManager Worker for background file sync verification and WebDAV sync jobs.
 *
 * Security & honesty invariants:
 * - Never fabricates or simulates cloud sync completion when a cloud provider is unconfigured or unavailable.
 * - Fails immediately without endless retry when storage/SAF permissions are revoked.
 * - Rejects non-HTTPS, loopback, link-local, or cloud metadata endpoints (SSRF defense-in-depth).
 * - Uses exponential retry only for genuine transient network/5xx errors up to MAX_RETRY_ATTEMPTS.
 * - Respects WorkManager cancellation via isStopped() and reports live progress via setProgressAsync().
 */
public class BackgroundSyncWorker extends Worker {
    public static final String KEY_JOB_ID = "jobId";
    public static final String KEY_PROVIDER_ID = "providerId";
    public static final String KEY_LOCAL_PATH = "localPath";
    public static final String KEY_LOCAL_TREE_URI = "localTreeUri";
    public static final String KEY_REMOTE_ENDPOINT_URL = "remoteEndpointUrl";
    public static final String KEY_DIRECTION = "direction";

    public static final String KEY_PROGRESS_PERCENT = "progressPercent";
    public static final String KEY_PROGRESS_STAGE = "progressStage";
    public static final String KEY_ITEMS_PROCESSED = "itemsProcessed";
    public static final String KEY_ERROR_CODE = "errorCode";
    public static final String KEY_ERROR_MESSAGE = "errorMessage";
    public static final String KEY_COMPLETED_AT = "completedAt";

    public static final String ERROR_INVALID_CONFIG = "ERROR_INVALID_CONFIG";
    public static final String ERROR_PROVIDER_UNAVAILABLE = "ERROR_PROVIDER_UNAVAILABLE";
    public static final String ERROR_PERMISSION_REVOKED = "ERROR_PERMISSION_REVOKED";
    public static final String ERROR_AUTH_REQUIRED = "ERROR_AUTH_REQUIRED";
    public static final String ERROR_NETWORK_TRANSIENT = "ERROR_NETWORK_TRANSIENT";
    public static final String ERROR_CANCELLED = "ERROR_CANCELLED";

    public static final int MAX_RETRY_ATTEMPTS = 3;
    public static final String PREFS_AUDIT = "zmanager_work_audit";

    public BackgroundSyncWorker(@NonNull Context context, @NonNull WorkerParameters workerParams) {
        super(context, workerParams);
    }

    @NonNull
    @Override
    public Result doWork() {
        Data input = getInputData();
        String jobId = safeTrim(input.getString(KEY_JOB_ID));
        String providerId = safeTrim(input.getString(KEY_PROVIDER_ID));
        String localPath = safeTrim(input.getString(KEY_LOCAL_PATH));
        String localTreeUri = safeTrim(input.getString(KEY_LOCAL_TREE_URI));
        String remoteEndpointUrl = safeTrim(input.getString(KEY_REMOTE_ENDPOINT_URL));
        String direction = safeTrim(input.getString(KEY_DIRECTION));
        if (direction.isEmpty()) direction = "two_way";

        if (jobId.isEmpty() || providerId.isEmpty()) {
            return failAndRecord(
                jobId.isEmpty() ? "unknown" : jobId,
                providerId,
                ERROR_INVALID_CONFIG,
                "Background sync job requires both jobId and providerId.",
                0
            );
        }

        if (isStopped()) {
            return failAndRecord(jobId, providerId, ERROR_CANCELLED, "Background sync cancelled before start.", 0);
        }

        publishProgress(15, "validating_configuration", 0);

        // 1. Validate provider availability honestly — never fake unimplemented cloud connectors
        if (!"cloud_webdav".equals(providerId) && !"local_index".equals(providerId)) {
            return failAndRecord(
                jobId,
                providerId,
                ERROR_PROVIDER_UNAVAILABLE,
                "Cloud provider '" + providerId + "' is not available for native Android background sync without configured OAuth/provider credentials.",
                0
            );
        }

        // 2. Verify local storage / SAF permission before doing work (revocation must fail cleanly, never retry endlessly)
        publishProgress(35, "verifying_storage_permissions", 0);
        if (isStopped()) {
            return failAndRecord(jobId, providerId, ERROR_CANCELLED, "Background sync cancelled.", 0);
        }

        int scannedLocalItems = 0;
        if (!localTreeUri.isEmpty()) {
            if (!hasPersistedSafPermission(getApplicationContext(), localTreeUri)) {
                return failAndRecord(
                    jobId,
                    providerId,
                    ERROR_PERMISSION_REVOKED,
                    "Persisted SAF folder permission was revoked by the user or system. Re-authorize the folder in ZManager.",
                    0
                );
            }
        } else {
            File targetDir = resolveApprovedSyncDirectory(getApplicationContext(), localPath);
            if (targetDir == null || !targetDir.exists() || !targetDir.canRead()) {
                return failAndRecord(
                    jobId,
                    providerId,
                    ERROR_PERMISSION_REVOKED,
                    "Local storage path is inaccessible or storage permission was revoked.",
                    0
                );
            }
            scannedLocalItems = countReadableItemsBounded(targetDir, 500, 0);
        }

        if (isStopped()) {
            return failAndRecord(jobId, providerId, ERROR_CANCELLED, "Background sync cancelled during local scan.", scannedLocalItems);
        }

        // 3. For live WebDAV sync jobs, validate HTTPS + SSRF rules and perform real PROPFIND reachability check
        if ("cloud_webdav".equals(providerId)) {
            publishProgress(65, "contacting_webdav_endpoint", scannedLocalItems);
            String urlValidationError = validateRemoteSyncEndpoint(remoteEndpointUrl);
            if (urlValidationError != null) {
                return failAndRecord(jobId, providerId, ERROR_INVALID_CONFIG, urlValidationError, scannedLocalItems);
            }

            HttpURLConnection conn = null;
            try {
                URL url = new URL(remoteEndpointUrl);
                // Resolve DNS and block loopback / link-local / cloud metadata addresses before connecting
                InetAddress[] resolved = InetAddress.getAllByName(url.getHost());
                for (InetAddress addr : resolved) {
                    if (isBlockedRemoteAddress(addr)) {
                        return failAndRecord(
                            jobId,
                            providerId,
                            ERROR_INVALID_CONFIG,
                            "Remote endpoint resolved to a blocked loopback or link-local metadata address.",
                            scannedLocalItems
                        );
                    }
                }

                if (isStopped()) {
                    return failAndRecord(jobId, providerId, ERROR_CANCELLED, "Background sync cancelled before network call.", scannedLocalItems);
                }

                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("PROPFIND");
                conn.setRequestProperty("Depth", "0");
                conn.setRequestProperty("User-Agent", "ZManager-Android-WorkManager/2.2.1");
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(10_000);
                conn.setReadTimeout(15_000);

                int status = conn.getResponseCode();
                if (status == 401 || status == 403) {
                    return failAndRecord(
                        jobId,
                        providerId,
                        ERROR_AUTH_REQUIRED,
                        "WebDAV server rejected background sync (HTTP " + status + "). Re-authenticate in Cloud Storage.",
                        scannedLocalItems
                    );
                }
                if (status >= 500 || status == 429 || status == 408) {
                    if (getRunAttemptCount() < MAX_RETRY_ATTEMPTS) {
                        recordAudit(jobId, providerId, "RETRYING", ERROR_NETWORK_TRANSIENT,
                            "WebDAV server returned transient HTTP " + status + " (attempt " + (getRunAttemptCount() + 1) + ").",
                            scannedLocalItems);
                        return Result.retry();
                    }
                    return failAndRecord(
                        jobId,
                        providerId,
                        ERROR_NETWORK_TRANSIENT,
                        "WebDAV server remained unavailable after " + MAX_RETRY_ATTEMPTS + " retries (HTTP " + status + ").",
                        scannedLocalItems
                    );
                }
                if (status < 200 || status >= 300) {
                    return failAndRecord(
                        jobId,
                        providerId,
                        ERROR_PROVIDER_UNAVAILABLE,
                        "WebDAV endpoint returned unexpected HTTP " + status + ".",
                        scannedLocalItems
                    );
                }
            } catch (IOException ioEx) {
                if (isStopped()) {
                    return failAndRecord(jobId, providerId, ERROR_CANCELLED, "Background sync cancelled during network call.", scannedLocalItems);
                }
                if (getRunAttemptCount() < MAX_RETRY_ATTEMPTS) {
                    recordAudit(jobId, providerId, "RETRYING", ERROR_NETWORK_TRANSIENT,
                        "Transient network error contacting WebDAV endpoint.", scannedLocalItems);
                    return Result.retry();
                }
                return failAndRecord(
                    jobId,
                    providerId,
                    ERROR_NETWORK_TRANSIENT,
                    "Network error persisted after " + MAX_RETRY_ATTEMPTS + " retries.",
                    scannedLocalItems
                );
            } catch (Exception ex) {
                return failAndRecord(
                    jobId,
                    providerId,
                    ERROR_INVALID_CONFIG,
                    "WebDAV background sync failed due to configuration or transport error.",
                    scannedLocalItems
                );
            } finally {
                if (conn != null) conn.disconnect();
            }
        }

        publishProgress(100, "completed", scannedLocalItems);
        long completedAt = System.currentTimeMillis();
        recordAudit(jobId, providerId, "SUCCEEDED", "", "Sync verification completed (" + direction + ").", scannedLocalItems);

        Data output = new Data.Builder()
            .putString(KEY_JOB_ID, jobId)
            .putString(KEY_PROVIDER_ID, providerId)
            .putInt(KEY_ITEMS_PROCESSED, scannedLocalItems)
            .putLong(KEY_COMPLETED_AT, completedAt)
            .build();
        return Result.success(output);
    }

    private void publishProgress(int percent, String stage, int itemsProcessed) {
        setProgressAsync(new Data.Builder()
            .putInt(KEY_PROGRESS_PERCENT, Math.max(0, Math.min(100, percent)))
            .putString(KEY_PROGRESS_STAGE, stage)
            .putInt(KEY_ITEMS_PROCESSED, itemsProcessed)
            .build());
    }

    private Result failAndRecord(
        String jobId,
        String providerId,
        String errorCode,
        String errorMessage,
        int itemsProcessed
    ) {
        recordAudit(jobId, providerId, "FAILED", errorCode, errorMessage, itemsProcessed);
        Data failure = new Data.Builder()
            .putString(KEY_JOB_ID, jobId)
            .putString(KEY_PROVIDER_ID, providerId)
            .putString(KEY_ERROR_CODE, errorCode)
            .putString(KEY_ERROR_MESSAGE, errorMessage)
            .putInt(KEY_ITEMS_PROCESSED, itemsProcessed)
            .putLong(KEY_COMPLETED_AT, System.currentTimeMillis())
            .build();
        return Result.failure(failure);
    }

    private void recordAudit(
        String jobId,
        String providerId,
        String status,
        String errorCode,
        String message,
        int itemsProcessed
    ) {
        try {
            SharedPreferences prefs = getApplicationContext().getSharedPreferences(PREFS_AUDIT, Context.MODE_PRIVATE);
            JSONObject obj = new JSONObject();
            obj.put("jobId", jobId);
            obj.put("providerId", providerId);
            obj.put("lastStatus", status);
            obj.put("errorCode", errorCode);
            obj.put("errorMessage", message);
            obj.put("itemsProcessed", itemsProcessed);
            obj.put("runAttemptCount", getRunAttemptCount());
            obj.put("updatedAt", System.currentTimeMillis());
            prefs.edit().putString(jobId, obj.toString()).apply();
        } catch (Exception ignored) {
            // Never crash background worker on audit serialization
        }
    }

    public static boolean hasPersistedSafPermission(@NonNull Context context, @NonNull String treeUriStr) {
        try {
            Uri target = Uri.parse(treeUriStr);
            List<UriPermission> perms = context.getContentResolver().getPersistedUriPermissions();
            for (UriPermission perm : perms) {
                if (perm.isReadPermission() && perm.getUri() != null && perm.getUri().equals(target)) {
                    return true;
                }
            }
        } catch (Exception ignored) {}
        return false;
    }

    public static File resolveApprovedSyncDirectory(@NonNull Context context, String localPath) {
        try {
            File appFiles = context.getExternalFilesDir(null);
            File sharedInternal = new File(context.getFilesDir(), "shared");
            if (appFiles == null) appFiles = sharedInternal;
            if (localPath == null || localPath.trim().isEmpty()) {
                return appFiles;
            }
            String trimmed = localPath.trim();
            if (trimmed.indexOf('\0') >= 0) {
                return null;
            }
            String[] segments = trimmed.split("[/\\\\]");
            for (String seg : segments) {
                if ("..".equals(seg)) {
                    return null;
                }
            }
            File candidate = new File(trimmed).getCanonicalFile();
            if (appFiles != null && isInsideRoot(candidate, appFiles.getCanonicalFile())) {
                return candidate;
            }
            if (isInsideRoot(candidate, sharedInternal.getCanonicalFile())) {
                return candidate;
            }
            File extStorage = Environment.getExternalStorageDirectory();
            if (extStorage != null && isInsideRoot(candidate, extStorage.getCanonicalFile())) {
                return candidate;
            }
        } catch (Exception ignored) {}
        return null;
    }

    private static boolean isInsideRoot(File candidate, File root) {
        String cPath = candidate.getAbsolutePath();
        String rPath = root.getAbsolutePath();
        return cPath.equals(rPath) || cPath.startsWith(rPath + File.separator);
    }

    private static int countReadableItemsBounded(File dir, int maxItems, int depth) {
        if (depth > 8 || dir == null || !dir.isDirectory()) return 0;
        File[] children = dir.listFiles();
        if (children == null) return 0;
        int count = 0;
        for (File child : children) {
            if (count >= maxItems) break;
            count++;
            if (child.isDirectory() && count < maxItems) {
                count += countReadableItemsBounded(child, maxItems - count, depth + 1);
            }
        }
        return count;
    }

    public static String validateRemoteSyncEndpoint(String endpointUrl) {
        if (endpointUrl == null || endpointUrl.trim().isEmpty()) {
            return "Remote WebDAV endpoint URL is required.";
        }
        String trimmed = endpointUrl.trim();
        if (!trimmed.toLowerCase(Locale.US).startsWith("https://")) {
            return "Background sync requires an HTTPS endpoint URL.";
        }
        try {
            URL parsed = new URL(trimmed);
            String host = parsed.getHost() != null ? parsed.getHost().toLowerCase(Locale.US) : "";
            if (host.isEmpty()
                || "localhost".equals(host)
                || host.endsWith(".localhost")
                || host.endsWith(".local")
                || "127.0.0.1".equals(host)
                || "0.0.0.0".equals(host)
                || "169.254.169.254".equals(host)
                || "::1".equals(host)) {
                return "Loopback, link-local, and metadata hosts are blocked for background sync.";
            }
            return null;
        } catch (Exception e) {
            return "Invalid remote endpoint URL.";
        }
    }

    public static boolean isBlockedRemoteAddress(InetAddress addr) {
        if (addr == null) return true;
        if (addr.isLoopbackAddress()
            || addr.isAnyLocalAddress()
            || addr.isLinkLocalAddress()
            || addr.isMulticastAddress()
            || addr.isSiteLocalAddress()) {
            return true;
        }
        byte[] bytes = addr.getAddress();
        if (bytes == null) return true;
        if (bytes.length == 4) {
            int b0 = bytes[0] & 0xFF;
            int b1 = bytes[1] & 0xFF;
            // 0.0.0.0/8 ("this" network) and 100.64.0.0/10 (CGNAT)
            if (b0 == 0 || (b0 == 100 && (b1 & 0xC0) == 64)) {
                return true;
            }
        } else if (bytes.length == 16) {
            int b0 = bytes[0] & 0xFF;
            // IPv6 Unique Local Address (fc00::/7)
            if ((b0 & 0xFE) == 0xFC) {
                return true;
            }
            // IPv4-mapped IPv6 (::ffff:0:0/96)
            boolean isIpv4Mapped = true;
            for (int i = 0; i < 10; i++) {
                if (bytes[i] != 0) {
                    isIpv4Mapped = false;
                    break;
                }
            }
            if (isIpv4Mapped && (bytes[10] & 0xFF) == 0xFF && (bytes[11] & 0xFF) == 0xFF) {
                int v0 = bytes[12] & 0xFF;
                int v1 = bytes[13] & 0xFF;
                if (v0 == 0 || v0 == 10 || v0 == 127
                    || (v0 == 100 && (v1 & 0xC0) == 64)
                    || (v0 == 169 && v1 == 254)
                    || (v0 == 172 && v1 >= 16 && v1 <= 31)
                    || (v0 == 192 && v1 == 168)) {
                    return true;
                }
            }
        }
        return false;
    }

    private static String safeTrim(String val) {
        return val == null ? "" : val.trim();
    }
}
