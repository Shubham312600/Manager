package com.nexus.filemanager;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkInfo;
import androidx.work.WorkManager;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Manages real AndroidX WorkManager sync jobs with unique work naming (duplicate prevention),
 * network/battery constraints, exponential backoff, cancellation, and restart-resilient status reporting.
 */
public final class SyncWorkScheduler {
    public static final String TAG_SYNC_ALL = "zmanager_sync_all";
    public static final String TAG_JOB_PREFIX = "zmanager_sync_job_";
    public static final String PREFS_REGISTRY = "zmanager_work_registry";
    public static final long MIN_INTERVAL_MINUTES = 15L;
    public static final long DEFAULT_BACKOFF_SECONDS = 30L;

    private SyncWorkScheduler() {}

    public static String sanitizeJobId(String rawJobId) {
        if (rawJobId == null) return "";
        return rawJobId.trim().replaceAll("[^A-Za-z0-9._-]", "_");
    }

    public static String buildUniquePeriodicWorkName(String jobId) {
        return "zmanager_sync_periodic_" + sanitizeJobId(jobId);
    }

    public static String buildUniqueOneTimeWorkName(String jobId) {
        return "zmanager_sync_once_" + sanitizeJobId(jobId);
    }

    public static long clampIntervalMinutes(long requestedMinutes) {
        if (requestedMinutes < MIN_INTERVAL_MINUTES) return MIN_INTERVAL_MINUTES;
        return Math.min(requestedMinutes, 24L * 60L * 7L); // cap at 7 days
    }

    public static Constraints buildConstraints(
        boolean requiresUnmeteredNetwork,
        boolean requiresBatteryNotLow,
        boolean requiresCharging
    ) {
        return new Constraints.Builder()
            .setRequiredNetworkType(requiresUnmeteredNetwork ? NetworkType.UNMETERED : NetworkType.CONNECTED)
            .setRequiresBatteryNotLow(requiresBatteryNotLow)
            .setRequiresCharging(requiresCharging)
            .build();
    }

    public static JSONObject schedulePeriodicSync(@NonNull Context context, @NonNull JSONObject config) {
        JSONObject res = new JSONObject();
        try {
            String jobId = sanitizeJobId(config.optString("jobId", ""));
            String providerId = config.optString("providerId", "").trim();
            if (jobId.isEmpty() || providerId.isEmpty()) {
                res.put("ok", false);
                res.put("error", "jobId and providerId are required to schedule background sync.");
                return res;
            }
            if (!BackgroundSyncWorker.isBackgroundSyncSupported(providerId)) {
                res.put("ok", false);
                res.put("errorCode", BackgroundSyncWorker.ERROR_PROVIDER_UNAVAILABLE);
                res.put(
                    "error",
                    "Provider '" + providerId + "' does not have a native Android WorkManager background sync adapter. Supported targets: cloud_webdav, local_index."
                );
                return res;
            }

            long intervalMinutes = clampIntervalMinutes(config.optLong("intervalMinutes", 60L));
            boolean unmeteredOnly = config.optBoolean("requiresUnmeteredNetwork", true);
            boolean batteryNotLow = config.optBoolean("requiresBatteryNotLow", true);
            boolean chargingOnly = config.optBoolean("requiresCharging", false);
            String accountId = config.optString("accountId", "").trim();
            String localPath = config.optString("localPath", "").trim();
            String localTreeUri = config.optString("localTreeUri", "").trim();
            String remoteEndpointUrl = config.optString("remoteEndpointUrl", "").trim();
            String direction = config.optString("direction", "two_way").trim();
            String conflictPolicy = config.optString("conflictPolicy", "keep_both").trim();
            String syncMode = config.optString("syncMode", BackgroundSyncWorker.MODE_SYNC).trim();

            if ("cloud_webdav".equals(providerId)) {
                String urlErr = BackgroundSyncWorker.validateRemoteSyncEndpoint(remoteEndpointUrl);
                if (urlErr != null) {
                    res.put("ok", false);
                    res.put("error", urlErr);
                    return res;
                }
            }

            // Never place passwords, tokens, or encryption keys in WorkManager input Data
            Data inputData = new Data.Builder()
                .putString(BackgroundSyncWorker.KEY_JOB_ID, jobId)
                .putString(BackgroundSyncWorker.KEY_PROVIDER_ID, providerId)
                .putString(BackgroundSyncWorker.KEY_ACCOUNT_ID, accountId)
                .putString(BackgroundSyncWorker.KEY_LOCAL_PATH, localPath)
                .putString(BackgroundSyncWorker.KEY_LOCAL_TREE_URI, localTreeUri)
                .putString(BackgroundSyncWorker.KEY_REMOTE_ENDPOINT_URL, remoteEndpointUrl)
                .putString(BackgroundSyncWorker.KEY_DIRECTION, direction)
                .putString(BackgroundSyncWorker.KEY_CONFLICT_POLICY, conflictPolicy)
                .putString(BackgroundSyncWorker.KEY_SYNC_MODE, syncMode)
                .build();

            Constraints constraints = buildConstraints(unmeteredOnly, batteryNotLow, chargingOnly);
            String uniqueName = buildUniquePeriodicWorkName(jobId);

            PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
                BackgroundSyncWorker.class,
                intervalMinutes,
                TimeUnit.MINUTES
            )
                .setConstraints(constraints)
                .setInputData(inputData)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, DEFAULT_BACKOFF_SECONDS, TimeUnit.SECONDS)
                .addTag(TAG_SYNC_ALL)
                .addTag(TAG_JOB_PREFIX + jobId)
                .build();

            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                uniqueName,
                ExistingPeriodicWorkPolicy.UPDATE,
                request
            );

            saveRegistryEntry(context, jobId, providerId, uniqueName, "periodic", intervalMinutes,
                unmeteredOnly, batteryNotLow, chargingOnly, localPath, localTreeUri, remoteEndpointUrl, direction);

            res.put("ok", true);
            res.put("jobId", jobId);
            res.put("workId", request.getId().toString());
            res.put("uniqueWorkName", uniqueName);
            res.put("intervalMinutes", intervalMinutes);
            res.put("requiresUnmeteredNetwork", unmeteredOnly);
            return res;
        } catch (Exception e) {
            return errorObj(e.getMessage() != null ? e.getMessage() : "Failed to schedule periodic background sync.");
        }
    }

    public static JSONObject enqueueImmediateSync(@NonNull Context context, @NonNull JSONObject config) {
        JSONObject res = new JSONObject();
        try {
            String jobId = sanitizeJobId(config.optString("jobId", ""));
            String providerId = config.optString("providerId", "").trim();
            if (jobId.isEmpty() || providerId.isEmpty()) {
                res.put("ok", false);
                res.put("error", "jobId and providerId are required to run background sync.");
                return res;
            }
            if (!BackgroundSyncWorker.isBackgroundSyncSupported(providerId)) {
                res.put("ok", false);
                res.put("errorCode", BackgroundSyncWorker.ERROR_PROVIDER_UNAVAILABLE);
                res.put(
                    "error",
                    "Provider '" + providerId + "' does not have a native Android WorkManager background sync adapter. Supported targets: cloud_webdav, local_index."
                );
                return res;
            }

            boolean unmeteredOnly = config.optBoolean("requiresUnmeteredNetwork", false);
            boolean batteryNotLow = config.optBoolean("requiresBatteryNotLow", false);
            boolean chargingOnly = config.optBoolean("requiresCharging", false);
            String accountId = config.optString("accountId", "").trim();
            String localPath = config.optString("localPath", "").trim();
            String localTreeUri = config.optString("localTreeUri", "").trim();
            String remoteEndpointUrl = config.optString("remoteEndpointUrl", "").trim();
            String direction = config.optString("direction", "two_way").trim();
            String conflictPolicy = config.optString("conflictPolicy", "keep_both").trim();
            String syncMode = config.optString("syncMode", BackgroundSyncWorker.MODE_SYNC).trim();

            if ("cloud_webdav".equals(providerId)) {
                String urlErr = BackgroundSyncWorker.validateRemoteSyncEndpoint(remoteEndpointUrl);
                if (urlErr != null) {
                    res.put("ok", false);
                    res.put("error", urlErr);
                    return res;
                }
            }

            // Never place passwords, tokens, or encryption keys in WorkManager input Data
            Data inputData = new Data.Builder()
                .putString(BackgroundSyncWorker.KEY_JOB_ID, jobId)
                .putString(BackgroundSyncWorker.KEY_PROVIDER_ID, providerId)
                .putString(BackgroundSyncWorker.KEY_ACCOUNT_ID, accountId)
                .putString(BackgroundSyncWorker.KEY_LOCAL_PATH, localPath)
                .putString(BackgroundSyncWorker.KEY_LOCAL_TREE_URI, localTreeUri)
                .putString(BackgroundSyncWorker.KEY_REMOTE_ENDPOINT_URL, remoteEndpointUrl)
                .putString(BackgroundSyncWorker.KEY_DIRECTION, direction)
                .putString(BackgroundSyncWorker.KEY_CONFLICT_POLICY, conflictPolicy)
                .putString(BackgroundSyncWorker.KEY_SYNC_MODE, syncMode)
                .build();

            Constraints constraints = buildConstraints(unmeteredOnly, batteryNotLow, chargingOnly);
            String uniqueName = buildUniqueOneTimeWorkName(jobId);

            OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(BackgroundSyncWorker.class)
                .setConstraints(constraints)
                .setInputData(inputData)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, DEFAULT_BACKOFF_SECONDS, TimeUnit.SECONDS)
                .addTag(TAG_SYNC_ALL)
                .addTag(TAG_JOB_PREFIX + jobId)
                .build();

            // ExistingWorkPolicy.KEEP prevents duplicate concurrent executions of the same sync job
            WorkManager.getInstance(context).enqueueUniqueWork(
                uniqueName,
                ExistingWorkPolicy.KEEP,
                request
            );

            saveRegistryEntry(context, jobId, providerId, uniqueName, "one_time", 0L,
                unmeteredOnly, batteryNotLow, chargingOnly, localPath, localTreeUri, remoteEndpointUrl, direction);

            res.put("ok", true);
            res.put("jobId", jobId);
            res.put("workId", request.getId().toString());
            res.put("uniqueWorkName", uniqueName);
            return res;
        } catch (Exception e) {
            return errorObj(e.getMessage() != null ? e.getMessage() : "Failed to enqueue immediate background sync.");
        }
    }

    public static JSONObject cancelJob(@NonNull Context context, String rawJobId) {
        JSONObject res = new JSONObject();
        try {
            String jobId = sanitizeJobId(rawJobId);
            if (jobId.isEmpty()) {
                return errorObj("jobId is required to cancel a background sync job.");
            }
            WorkManager wm = WorkManager.getInstance(context);
            wm.cancelUniqueWork(buildUniquePeriodicWorkName(jobId));
            wm.cancelUniqueWork(buildUniqueOneTimeWorkName(jobId));
            wm.cancelAllWorkByTag(TAG_JOB_PREFIX + jobId);

            SharedPreferences reg = context.getSharedPreferences(PREFS_REGISTRY, Context.MODE_PRIVATE);
            reg.edit().remove(jobId).apply();

            res.put("ok", true);
            res.put("jobId", jobId);
            res.put("cancelled", true);
            return res;
        } catch (Exception e) {
            return errorObj(e.getMessage() != null ? e.getMessage() : "Failed to cancel sync job.");
        }
    }

    public static JSONObject cancelAllSyncJobs(@NonNull Context context) {
        JSONObject res = new JSONObject();
        try {
            WorkManager.getInstance(context).cancelAllWorkByTag(TAG_SYNC_ALL);
            context.getSharedPreferences(PREFS_REGISTRY, Context.MODE_PRIVATE).edit().clear().apply();
            res.put("ok", true);
            res.put("cancelledAll", true);
            return res;
        } catch (Exception e) {
            return errorObj(e.getMessage() != null ? e.getMessage() : "Failed to cancel all sync jobs.");
        }
    }

    public static JSONObject listWorkStatuses(@NonNull Context context) {
        JSONObject res = new JSONObject();
        try {
            SharedPreferences reg = context.getSharedPreferences(PREFS_REGISTRY, Context.MODE_PRIVATE);
            SharedPreferences audit = context.getSharedPreferences(BackgroundSyncWorker.PREFS_AUDIT, Context.MODE_PRIVATE);

            Map<String, WorkInfo> liveByJobId = new HashMap<>();
            try {
                List<WorkInfo> infos = WorkManager.getInstance(context)
                    .getWorkInfosByTag(TAG_SYNC_ALL)
                    .get(3, TimeUnit.SECONDS);
                if (infos != null) {
                    for (WorkInfo info : infos) {
                        for (String tag : info.getTags()) {
                            if (tag.startsWith(TAG_JOB_PREFIX)) {
                                String jobId = tag.substring(TAG_JOB_PREFIX.length());
                                WorkInfo existing = liveByJobId.get(jobId);
                                // Prefer RUNNING / ENQUEUED live state over historical finished entries
                                if (existing == null || (existing.getState().isFinished() && !info.getState().isFinished())) {
                                    liveByJobId.put(jobId, info);
                                }
                            }
                        }
                    }
                }
            } catch (Exception ignored) {
                // Fall back to persisted registry + audit status if WorkManager query times out
            }

            JSONArray jobsArray = new JSONArray();
            Map<String, ?> regEntries = reg.getAll();
            for (Map.Entry<String, ?> entry : regEntries.entrySet()) {
                if (!(entry.getValue() instanceof String)) continue;
                try {
                    JSONObject meta = new JSONObject((String) entry.getValue());
                    String jobId = meta.optString("jobId", entry.getKey());
                    WorkInfo live = liveByJobId.get(jobId);
                    JSONObject auditObj = null;
                    String auditRaw = audit.getString(jobId, null);
                    if (auditRaw != null) {
                        auditObj = new JSONObject(auditRaw);
                    }

                    JSONObject item = new JSONObject();
                    item.put("jobId", jobId);
                    item.put("providerId", meta.optString("providerId", ""));
                    item.put("uniqueWorkName", meta.optString("uniqueWorkName", ""));
                    item.put("mode", meta.optString("mode", "periodic"));
                    item.put("intervalMinutes", meta.optLong("intervalMinutes", 0L));
                    item.put("requiresUnmeteredNetwork", meta.optBoolean("requiresUnmeteredNetwork", true));
                    item.put("requiresBatteryNotLow", meta.optBoolean("requiresBatteryNotLow", true));
                    item.put("requiresCharging", meta.optBoolean("requiresCharging", false));
                    item.put("localPath", meta.optString("localPath", ""));
                    item.put("localTreeUri", meta.optString("localTreeUri", ""));
                    item.put("remoteEndpointUrl", meta.optString("remoteEndpointUrl", ""));
                    item.put("direction", meta.optString("direction", "two_way"));

                    if (live != null) {
                        item.put("workId", live.getId().toString());
                        item.put("state", live.getState().name().toLowerCase(Locale.US));
                        item.put("runAttemptCount", live.getRunAttemptCount());
                        Data progress = live.getProgress();
                        item.put("progressPercent", progress.getInt(BackgroundSyncWorker.KEY_PROGRESS_PERCENT, 0));
                        String stage = progress.getString(BackgroundSyncWorker.KEY_PROGRESS_STAGE);
                        item.put("progressStage", stage != null ? stage : "");
                        Data out = live.getOutputData();
                        String outErrCode = out.getString(BackgroundSyncWorker.KEY_ERROR_CODE);
                        String outErrMsg = out.getString(BackgroundSyncWorker.KEY_ERROR_MESSAGE);
                        if (outErrCode != null) item.put("errorCode", outErrCode);
                        if (outErrMsg != null) item.put("errorMessage", outErrMsg);
                        item.put("itemsProcessed", out.getInt(BackgroundSyncWorker.KEY_ITEMS_PROCESSED, 0));
                        item.put("uploadedCount", out.getInt(BackgroundSyncWorker.KEY_UPLOADED_COUNT, 0));
                        item.put("downloadedCount", out.getInt(BackgroundSyncWorker.KEY_DOWNLOADED_COUNT, 0));
                        item.put("verifiedCount", out.getInt(BackgroundSyncWorker.KEY_VERIFIED_COUNT, 0));
                        item.put("conflictCount", out.getInt(BackgroundSyncWorker.KEY_CONFLICT_COUNT, 0));
                        item.put("failedCount", out.getInt(BackgroundSyncWorker.KEY_FAILED_COUNT, 0));
                    } else {
                        item.put("state", auditObj != null
                            ? auditObj.optString("lastStatus", "unknown").toLowerCase(Locale.US)
                            : "enqueued");
                        item.put("runAttemptCount", auditObj != null ? auditObj.optInt("runAttemptCount", 0) : 0);
                        item.put("progressPercent", 0);
                        item.put("progressStage", "");
                        item.put("itemsProcessed", auditObj != null ? auditObj.optInt("itemsProcessed", 0) : 0);
                        item.put("uploadedCount", auditObj != null ? auditObj.optInt("uploadedCount", 0) : 0);
                        item.put("downloadedCount", auditObj != null ? auditObj.optInt("downloadedCount", 0) : 0);
                        item.put("verifiedCount", auditObj != null ? auditObj.optInt("verifiedCount", 0) : 0);
                        item.put("conflictCount", auditObj != null ? auditObj.optInt("conflictCount", 0) : 0);
                        item.put("failedCount", auditObj != null ? auditObj.optInt("failedCount", 0) : 0);
                    }

                    if (auditObj != null) {
                        if (!item.has("errorCode") && !auditObj.optString("errorCode", "").isEmpty()) {
                            item.put("errorCode", auditObj.optString("errorCode"));
                        }
                        if (!item.has("errorMessage") && !auditObj.optString("errorMessage", "").isEmpty()) {
                            item.put("errorMessage", auditObj.optString("errorMessage"));
                        }
                        item.put("lastRunStatus", auditObj.optString("lastStatus", ""));
                        item.put("updatedAt", auditObj.optLong("updatedAt", meta.optLong("updatedAt", 0L)));
                    } else {
                        item.put("updatedAt", meta.optLong("updatedAt", 0L));
                    }

                    jobsArray.put(item);
                } catch (Exception ignored) {}
            }

            res.put("ok", true);
            res.put("jobs", jobsArray);
            return res;
        } catch (Exception e) {
            return errorObj(e.getMessage() != null ? e.getMessage() : "Unable to list WorkManager jobs.");
        }
    }

    private static void saveRegistryEntry(
        Context context,
        String jobId,
        String providerId,
        String uniqueWorkName,
        String mode,
        long intervalMinutes,
        boolean unmeteredOnly,
        boolean batteryNotLow,
        boolean chargingOnly,
        String localPath,
        String localTreeUri,
        String remoteEndpointUrl,
        String direction
    ) {
        try {
            JSONObject meta = new JSONObject();
            meta.put("jobId", jobId);
            meta.put("providerId", providerId);
            meta.put("uniqueWorkName", uniqueWorkName);
            meta.put("mode", mode);
            meta.put("intervalMinutes", intervalMinutes);
            meta.put("requiresUnmeteredNetwork", unmeteredOnly);
            meta.put("requiresBatteryNotLow", batteryNotLow);
            meta.put("requiresCharging", chargingOnly);
            meta.put("localPath", localPath);
            meta.put("localTreeUri", localTreeUri);
            meta.put("remoteEndpointUrl", remoteEndpointUrl);
            meta.put("direction", direction);
            meta.put("updatedAt", System.currentTimeMillis());
            context.getSharedPreferences(PREFS_REGISTRY, Context.MODE_PRIVATE)
                .edit()
                .putString(jobId, meta.toString())
                .apply();
        } catch (Exception ignored) {}
    }

    private static JSONObject errorObj(String msg) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("ok", false);
            obj.put("error", msg);
        } catch (Exception ignored) {}
        return obj;
    }
}
