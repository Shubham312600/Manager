package com.nexus.filemanager;

import android.content.ContentResolver;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.util.Base64;
import androidx.annotation.NonNull;
import androidx.work.Data;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URI;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.UUID;
import javax.xml.parsers.DocumentBuilder;
import javax.xml.parsers.DocumentBuilderFactory;
import org.json.JSONArray;
import org.json.JSONObject;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

/**
 * Real AndroidX WorkManager Worker for background WebDAV file synchronization and local indexing.
 *
 * Security & data-integrity invariants:
 * - Never fabricates or simulates cloud sync completion when a provider is unconfigured or unavailable.
 * - Separates connectivity checks ("connectivity_check") from full file synchronization ("sync").
 * - Never reads or stores credentials in WorkManager input Data; retrieves encrypted credentials
 *   at runtime from Android Keystore-backed SecureCredentialStore and never logs secrets.
 * - Treats ONLY confirmed HTTP 404 as a missing remote folder; aborts on 401/403/5xx/timeouts/
 *   malformed XML/incomplete listings without ever treating failure as an empty folder.
 * - Uses streaming chunked HTTP PUT/GET with SHA-256 verification, atomic temp-file replacement,
 *   persisted baseline manifests for crash recovery, and explicit conflict handling.
 * - Respects WorkManager cancellation via isStopped() at every file and chunk boundary.
 * - Retries only genuine transient network/5xx/429/408 failures up to MAX_RETRY_ATTEMPTS and
 *   fails permanently on auth, configuration, or revoked permission errors.
 */
public class BackgroundSyncWorker extends Worker {
    public static final String KEY_JOB_ID = "jobId";
    public static final String KEY_PROVIDER_ID = "providerId";
    public static final String KEY_ACCOUNT_ID = "accountId";
    public static final String KEY_LOCAL_PATH = "localPath";
    public static final String KEY_LOCAL_TREE_URI = "localTreeUri";
    public static final String KEY_REMOTE_ENDPOINT_URL = "remoteEndpointUrl";
    public static final String KEY_DIRECTION = "direction";
    public static final String KEY_CONFLICT_POLICY = "conflictPolicy";
    public static final String KEY_SYNC_MODE = "syncMode";

    public static final String MODE_SYNC = "sync";
    public static final String MODE_CONNECTIVITY_CHECK = "connectivity_check";

    public static final String KEY_PROGRESS_PERCENT = "progressPercent";
    public static final String KEY_PROGRESS_STAGE = "progressStage";
    public static final String KEY_ITEMS_PROCESSED = "itemsProcessed";
    public static final String KEY_UPLOADED_COUNT = "uploadedCount";
    public static final String KEY_DOWNLOADED_COUNT = "downloadedCount";
    public static final String KEY_VERIFIED_COUNT = "verifiedCount";
    public static final String KEY_CONFLICT_COUNT = "conflictCount";
    public static final String KEY_FAILED_COUNT = "failedCount";
    public static final String KEY_ERROR_CODE = "errorCode";
    public static final String KEY_ERROR_MESSAGE = "errorMessage";
    public static final String KEY_COMPLETED_AT = "completedAt";

    public static final String ERROR_INVALID_CONFIG = "ERROR_INVALID_CONFIG";
    public static final String ERROR_PROVIDER_UNAVAILABLE = "ERROR_PROVIDER_UNAVAILABLE";
    public static final String ERROR_PERMISSION_REVOKED = "ERROR_PERMISSION_REVOKED";
    public static final String ERROR_AUTH_REQUIRED = "ERROR_AUTH_REQUIRED";
    public static final String ERROR_NETWORK_TRANSIENT = "ERROR_NETWORK_TRANSIENT";
    public static final String ERROR_REMOTE_LISTING_INVALID = "ERROR_REMOTE_LISTING_INVALID";
    public static final String ERROR_TRANSFER_FAILED = "ERROR_TRANSFER_FAILED";
    public static final String ERROR_INTEGRITY_FAILED = "ERROR_INTEGRITY_FAILED";
    public static final String ERROR_CANCELLED = "ERROR_CANCELLED";

    public static final int MAX_RETRY_ATTEMPTS = 3;
    public static final int MAX_SYNC_FILES_PER_RUN = 500;
    public static final long MAX_SYNC_FILE_BYTES = 128L * 1024L * 1024L; // 128 MB safe WorkManager ceiling
    public static final int MAX_XML_RESPONSE_BYTES = 4 * 1024 * 1024; // 4 MB PROPFIND cap
    public static final int STREAM_CHUNK_BYTES = 32 * 1024;
    public static final String PREFS_AUDIT = "zmanager_work_audit";
    public static final String PREFS_SYNC_MANIFEST = "zmanager_sync_manifest_v1";

    /**
     * Explicit allowlist of providers with genuine native Android WorkManager adapters.
     * Any provider not in this set MUST NOT be advertised as background-sync capable and
     * fails permanently with ERROR_PROVIDER_UNAVAILABLE instead of retrying or simulating sync.
     */
    public static final Set<String> BACKGROUND_SYNC_SUPPORTED_PROVIDERS;
    static {
        Set<String> supported = new HashSet<>();
        supported.add("cloud_webdav");
        supported.add("local_index");
        BACKGROUND_SYNC_SUPPORTED_PROVIDERS = Collections.unmodifiableSet(supported);
    }

    public static boolean isBackgroundSyncSupported(String providerId) {
        return providerId != null && BACKGROUND_SYNC_SUPPORTED_PROVIDERS.contains(providerId.trim());
    }

    public static Set<String> getSupportedBackgroundSyncProviders() {
        return BACKGROUND_SYNC_SUPPORTED_PROVIDERS;
    }

    public static final class LocalEntry {
        public final String name;
        public final File file;
        public final Uri safDocUri;
        public final long size;
        public final long lastModified;
        public final String sha256;

        public LocalEntry(String name, File file, long size, long lastModified, String sha256) {
            this(name, file, null, size, lastModified, sha256);
        }

        public LocalEntry(String name, File file, Uri safDocUri, long size, long lastModified, String sha256) {
            this.name = name;
            this.file = file;
            this.safDocUri = safDocUri;
            this.size = size;
            this.lastModified = lastModified;
            this.sha256 = sha256;
        }
    }

    public static final class RemoteEntry {
        public final String name;
        public final String href;
        public final boolean isDirectory;
        public final long size;
        public final long lastModified;
        public final String etag;

        public RemoteEntry(String name, String href, boolean isDirectory, long size, long lastModified, String etag) {
            this.name = name;
            this.href = href;
            this.isDirectory = isDirectory;
            this.size = size;
            this.lastModified = lastModified;
            this.etag = etag != null ? etag : "";
        }
    }

    public static final class BaselineEntry {
        public final String name;
        public final String localSha256;
        public final long localSize;
        public final long localMtime;
        public final String remoteEtag;
        public final long remoteSize;
        public final long remoteMtime;

        public BaselineEntry(
            String name,
            String localSha256,
            long localSize,
            long localMtime,
            String remoteEtag,
            long remoteSize,
            long remoteMtime
        ) {
            this.name = name;
            this.localSha256 = localSha256 != null ? localSha256 : "";
            this.localSize = localSize;
            this.localMtime = localMtime;
            this.remoteEtag = remoteEtag != null ? remoteEtag : "";
            this.remoteSize = remoteSize;
            this.remoteMtime = remoteMtime;
        }
    }

    public enum SyncActionType {
        SKIP,
        UPLOAD,
        DOWNLOAD,
        CONFLICT_KEEP_LOCAL,
        CONFLICT_KEEP_REMOTE,
        CONFLICT_KEEP_BOTH,
        CONFLICT_RECORD_ONLY
    }

    public static final class SyncPlanItem {
        public final String name;
        public final SyncActionType action;
        public final LocalEntry local;
        public final RemoteEntry remote;
        public final String reason;

        public SyncPlanItem(String name, SyncActionType action, LocalEntry local, RemoteEntry remote, String reason) {
            this.name = name;
            this.action = action;
            this.local = local;
            this.remote = remote;
            this.reason = reason;
        }
    }

    public static final class PropfindParseResult {
        public final boolean ok;
        public final String errorCode;
        public final String errorMessage;
        public final List<RemoteEntry> entries;

        public PropfindParseResult(boolean ok, String errorCode, String errorMessage, List<RemoteEntry> entries) {
            this.ok = ok;
            this.errorCode = errorCode;
            this.errorMessage = errorMessage;
            this.entries = entries;
        }
    }

    public BackgroundSyncWorker(@NonNull Context context, @NonNull WorkerParameters workerParams) {
        super(context, workerParams);
    }

    @NonNull
    @Override
    public Result doWork() {
        Data input = getInputData();
        String jobId = safeTrim(input.getString(KEY_JOB_ID));
        String providerId = safeTrim(input.getString(KEY_PROVIDER_ID));
        String accountId = safeTrim(input.getString(KEY_ACCOUNT_ID));
        String localPath = safeTrim(input.getString(KEY_LOCAL_PATH));
        String localTreeUri = safeTrim(input.getString(KEY_LOCAL_TREE_URI));
        String remoteEndpointUrl = safeTrim(input.getString(KEY_REMOTE_ENDPOINT_URL));
        String direction = safeTrim(input.getString(KEY_DIRECTION));
        String conflictPolicy = safeTrim(input.getString(KEY_CONFLICT_POLICY));
        String syncMode = safeTrim(input.getString(KEY_SYNC_MODE));

        if (direction.isEmpty()) direction = "two_way";
        if (conflictPolicy.isEmpty()) conflictPolicy = "keep_both";
        if (syncMode.isEmpty()) syncMode = MODE_SYNC;

        if (jobId.isEmpty() || providerId.isEmpty()) {
            return failAndRecord(
                jobId.isEmpty() ? "unknown" : jobId,
                providerId,
                ERROR_INVALID_CONFIG,
                "Background sync job requires both jobId and providerId.",
                0, 0, 0, 0, 0, 0
            );
        }

        if (isStopped()) {
            return failAndRecord(jobId, providerId, ERROR_CANCELLED, "Background sync cancelled before start.", 0, 0, 0, 0, 0, 0);
        }

        publishProgress(5, "validating_configuration", 0, 0, 0, 0);

        // 1. Validate provider availability honestly — never fake unimplemented cloud connectors
        if (!isBackgroundSyncSupported(providerId)) {
            return failAndRecord(
                jobId,
                providerId,
                ERROR_PROVIDER_UNAVAILABLE,
                "Cloud provider '" + providerId + "' is not supported by native Android WorkManager background sync.",
                0, 0, 0, 0, 0, 0
            );
        }

        // 2. Verify local storage / SAF permission before doing work
        publishProgress(15, "verifying_storage_permissions", 0, 0, 0, 0);
        if (isStopped()) {
            return failAndRecord(jobId, providerId, ERROR_CANCELLED, "Background sync cancelled.", 0, 0, 0, 0, 0, 0);
        }

        boolean needsLocalWrite = "download".equals(direction) || "two_way".equals(direction);
        File targetDir = null;
        Uri safTreeUri = null;
        String safRootDocId = null;
        if (!localTreeUri.isEmpty()) {
            if (!hasPersistedSafPermission(getApplicationContext(), localTreeUri, needsLocalWrite)) {
                return failAndRecord(
                    jobId,
                    providerId,
                    ERROR_PERMISSION_REVOKED,
                    "Persisted SAF folder permission was revoked or lacks required write access. Re-authorize the folder in ZManager.",
                    0, 0, 0, 0, 0, 0
                );
            }
            safTreeUri = Uri.parse(localTreeUri);
            try {
                safRootDocId = DocumentsContract.getTreeDocumentId(safTreeUri);
            } catch (Exception e) {
                return failAndRecord(
                    jobId,
                    providerId,
                    ERROR_INVALID_CONFIG,
                    "Invalid SAF tree URI configured for background sync.",
                    0, 0, 0, 0, 0, 0
                );
            }
        } else {
            targetDir = resolveApprovedSyncDirectory(getApplicationContext(), localPath);
            if (targetDir == null || !targetDir.exists() || !targetDir.isDirectory() || !targetDir.canRead()) {
                return failAndRecord(
                    jobId,
                    providerId,
                    ERROR_PERMISSION_REVOKED,
                    "Local storage path is inaccessible or storage permission was revoked.",
                    0, 0, 0, 0, 0, 0
                );
            }
            if (needsLocalWrite && !targetDir.canWrite()) {
                return failAndRecord(
                    jobId,
                    providerId,
                    ERROR_PERMISSION_REVOKED,
                    "Local sync folder is read-only; cannot write downloaded files.",
                    0, 0, 0, 0, 0, 0
                );
            }
        }

        // 3. Local-only indexing job (supports both local directory and persisted SAF tree URI)
        if ("local_index".equals(providerId)) {
            int scannedLocalItems = safTreeUri != null
                ? countReadableSafItemsBounded(getApplicationContext(), safTreeUri, safRootDocId, MAX_SYNC_FILES_PER_RUN, 0)
                : (targetDir != null ? countReadableItemsBounded(targetDir, MAX_SYNC_FILES_PER_RUN, 0) : 0);
            publishProgress(100, "local_index_completed", scannedLocalItems, 0, 0, 0);
            return succeedAndRecord(
                jobId,
                providerId,
                "Local storage index scan completed (" + scannedLocalItems + " items).",
                scannedLocalItems,
                0,
                0,
                scannedLocalItems,
                0
            );
        }

        // 4. WebDAV endpoint validation + DNS SSRF check
        String urlValidationError = validateRemoteSyncEndpoint(remoteEndpointUrl);
        if (urlValidationError != null) {
            return failAndRecord(jobId, providerId, ERROR_INVALID_CONFIG, urlValidationError, 0, 0, 0, 0, 0, 0);
        }

        String authHeader = null;
        if (!accountId.isEmpty()) {
            SecureCredentialStore credStore = new SecureCredentialStore(getApplicationContext());
            JSONObject credRes = credStore.getCredential("cloud_webdav", accountId);
            if (credRes.optBoolean("ok", false)) {
                authHeader = buildAuthHeaderFromSecretPayload(credRes.optString("secret", ""));
            } else {
                String errCode = credRes.optString("errorCode", "");
                if (SecureCredentialStore.ERR_REAUTH_REQUIRED.equals(errCode)) {
                    return failAndRecord(
                        jobId,
                        providerId,
                        ERROR_AUTH_REQUIRED,
                        "Stored WebDAV credentials were invalidated by Android Keystore. Re-authenticate in Cloud Storage.",
                        0, 0, 0, 0, 0, 0
                    );
                }
            }
        }

        try {
            URL baseUrl = new URL(remoteEndpointUrl);
            if (!validateResolvedAddressesSafe(baseUrl.getHost())) {
                return failAndRecord(
                    jobId,
                    providerId,
                    ERROR_INVALID_CONFIG,
                    "Remote endpoint resolved to a blocked loopback, private, or link-local metadata address.",
                    0, 0, 0, 0, 0, 0
                );
            }

            if (isStopped()) {
                return failAndRecord(jobId, providerId, ERROR_CANCELLED, "Background sync cancelled before network call.", 0, 0, 0, 0, 0, 0);
            }

            // Connectivity check is strictly separated from actual file synchronization
            if (MODE_CONNECTIVITY_CHECK.equals(syncMode)) {
                publishProgress(60, "checking_webdav_connectivity", 0, 0, 0, 0);
                int status = performPropfindConnectivityCheck(remoteEndpointUrl, authHeader);
                if (status == 401 || status == 403) {
                    return failAndRecord(
                        jobId, providerId, ERROR_AUTH_REQUIRED,
                        "WebDAV connectivity check rejected credentials (HTTP " + status + ").",
                        0, 0, 0, 0, 0, 0
                    );
                }
                if (isRetryableHttpStatus(status)) {
                    return retryOrFailTransient(
                        jobId, providerId,
                        "WebDAV server returned transient HTTP " + status + " during connectivity check.",
                        0, 0, 0, 0, 0
                    );
                }
                if (status != 207 && (status < 200 || status >= 300)) {
                    return failAndRecord(
                        jobId, providerId, ERROR_PROVIDER_UNAVAILABLE,
                        "WebDAV connectivity check returned HTTP " + status + ".",
                        0, 0, 0, 0, 0, 0
                    );
                }
                publishProgress(100, "connectivity_verified", 0, 0, 0, 0);
                return succeedAndRecord(
                    jobId,
                    providerId,
                    "WebDAV endpoint connectivity verified (HTTP " + status + "; no files transferred).",
                    0, 0, 0, 0, 0
                );
            }

            // 5. Real WebDAV File Synchronization: PROPFIND Depth: 1
            publishProgress(25, "listing_remote_files", 0, 0, 0, 0);
            HttpResponsePayload listRes = performWebDavPropfind(remoteEndpointUrl, authHeader, "1");
            Map<String, RemoteEntry> remoteMap = new HashMap<>();

            if (listRes.status == 404) {
                if ("upload".equals(direction) || "two_way".equals(direction)) {
                    int mkStatus = performWebDavMkcol(remoteEndpointUrl, authHeader);
                    if (mkStatus == 401 || mkStatus == 403) {
                        return failAndRecord(
                            jobId, providerId, ERROR_AUTH_REQUIRED,
                            "WebDAV server denied creating remote sync folder (HTTP " + mkStatus + ").",
                            0, 0, 0, 0, 0, 0
                        );
                    }
                    if (isRetryableHttpStatus(mkStatus)) {
                        return retryOrFailTransient(
                            jobId, providerId,
                            "Transient HTTP " + mkStatus + " creating remote WebDAV folder.",
                            0, 0, 0, 0, 0
                        );
                    }
                    if (mkStatus != 201 && mkStatus != 200 && mkStatus != 204 && mkStatus != 405) {
                        return failAndRecord(
                            jobId, providerId, ERROR_PROVIDER_UNAVAILABLE,
                            "Unable to create missing remote WebDAV folder (HTTP " + mkStatus + ").",
                            0, 0, 0, 0, 0, 0
                        );
                    }
                }
            } else if (listRes.status == 401 || listRes.status == 403) {
                return failAndRecord(
                    jobId, providerId, ERROR_AUTH_REQUIRED,
                    "WebDAV authentication failed during folder listing (HTTP " + listRes.status + "). Sync aborted to prevent data loss.",
                    0, 0, 0, 0, 0, 0
                );
            } else if (isRetryableHttpStatus(listRes.status)) {
                return retryOrFailTransient(
                    jobId, providerId,
                    "WebDAV listing returned transient HTTP " + listRes.status + ". Sync aborted safely.",
                    0, 0, 0, 0, 0
                );
            } else if (listRes.status != 207 && (listRes.status < 200 || listRes.status >= 300)) {
                return failAndRecord(
                    jobId, providerId, ERROR_REMOTE_LISTING_INVALID,
                    "Unexpected WebDAV listing status HTTP " + listRes.status + ". Sync aborted without overwriting files.",
                    0, 0, 0, 0, 0, 0
                );
            } else {
                PropfindParseResult parsed = parseWebDavMultistatusXml(listRes.body, remoteEndpointUrl);
                if (!parsed.ok) {
                    return failAndRecord(
                        jobId, providerId, parsed.errorCode,
                        parsed.errorMessage,
                        0, 0, 0, 0, 0, 0
                    );
                }
                for (RemoteEntry entry : parsed.entries) {
                    if (!entry.isDirectory && isSafeSingleFilename(entry.name)) {
                        remoteMap.put(entry.name, entry);
                    }
                }
            }

            if (isStopped()) {
                return failAndRecord(jobId, providerId, ERROR_CANCELLED, "Background sync cancelled after remote listing.", 0, 0, 0, 0, 0, 0);
            }

            // 6. Enumerate local files (filesystem or persisted SAF tree) and compute SHA-256 checksums
            publishProgress(40, "scanning_local_files", 0, 0, 0, 0);
            Map<String, LocalEntry> localMap = safTreeUri != null
                ? enumerateSafFiles(getApplicationContext(), safTreeUri, safRootDocId)
                : enumerateLocalFiles(targetDir);
            if (isStopped()) {
                return failAndRecord(jobId, providerId, ERROR_CANCELLED, "Background sync cancelled during local scan.", 0, 0, 0, 0, 0, 0);
            }

            // 7. Load persisted sync baseline manifest & build deterministic plan
            Map<String, BaselineEntry> baseline = loadBaselineManifest(getApplicationContext(), jobId);
            List<SyncPlanItem> plan = buildSyncPlan(localMap, remoteMap, baseline, direction, conflictPolicy);

            int totalOps = 0;
            for (SyncPlanItem item : plan) {
                if (item.action != SyncActionType.SKIP) totalOps++;
            }

            int uploadedCount = 0;
            int downloadedCount = 0;
            int verifiedCount = 0;
            int conflictCount = 0;
            int failedCount = 0;
            int processedOps = 0;
            boolean sawTransientFailure = false;
            String lastFailureMessage = "";

            // 8. Execute actual streaming transfers with verification and per-file baseline checkpointing
            for (SyncPlanItem item : plan) {
                if (item.action == SyncActionType.SKIP) continue;
                if (isStopped()) {
                    saveBaselineManifest(getApplicationContext(), jobId, baseline);
                    return failAndRecord(
                        jobId, providerId, ERROR_CANCELLED,
                        "Background sync cancelled mid-transfer (" + uploadedCount + " uploaded, " + downloadedCount + " downloaded).",
                        processedOps, uploadedCount, downloadedCount, verifiedCount, conflictCount, failedCount
                    );
                }

                processedOps++;
                int pct = totalOps > 0 ? 45 + Math.min(50, (processedOps * 50) / totalOps) : 90;
                publishProgress(pct, "transferring:" + item.action.name().toLowerCase(Locale.US), processedOps, uploadedCount, downloadedCount, conflictCount);

                try {
                    if (item.action == SyncActionType.UPLOAD || item.action == SyncActionType.CONFLICT_KEEP_LOCAL) {
                        if (item.local == null || item.local.size > MAX_SYNC_FILE_BYTES) {
                            failedCount++;
                            lastFailureMessage = "Local file '" + item.name + "' exceeds 128 MB background sync cap.";
                            continue;
                        }
                        String targetUrl = buildChildWebDavUrl(remoteEndpointUrl, item.name);
                        String ifMatch = (item.action == SyncActionType.CONFLICT_KEEP_LOCAL && item.remote != null && !item.remote.etag.isEmpty())
                            ? item.remote.etag
                            : null;
                        boolean requireNew = (item.remote == null);
                        UploadResult up = item.local.safDocUri != null
                            ? uploadSafFileStreaming(targetUrl, authHeader, item.local.safDocUri, item.local.size, requireNew, ifMatch)
                            : uploadFileStreaming(targetUrl, authHeader, item.local.file, requireNew, ifMatch);
                        if (up.transientFailure) {
                            sawTransientFailure = true;
                            failedCount++;
                            lastFailureMessage = up.errorMessage;
                            continue;
                        }
                        if (!up.ok) {
                            failedCount++;
                            lastFailureMessage = up.errorMessage;
                            continue;
                        }
                        // Verify uploaded file exists and byte length matches
                        RemoteEntry verifiedRemote = verifyRemoteFileAfterUpload(targetUrl, authHeader, item.local.size);
                        if (verifiedRemote == null) {
                            failedCount++;
                            lastFailureMessage = "Post-upload verification failed for '" + item.name + "'.";
                            continue;
                        }
                        uploadedCount++;
                        verifiedCount++;
                        baseline.put(
                            item.name,
                            new BaselineEntry(
                                item.name,
                                item.local.sha256,
                                item.local.size,
                                item.local.lastModified,
                                !verifiedRemote.etag.isEmpty() ? verifiedRemote.etag : up.etag,
                                verifiedRemote.size >= 0 ? verifiedRemote.size : item.local.size,
                                verifiedRemote.lastModified
                            )
                        );
                        saveBaselineManifest(getApplicationContext(), jobId, baseline);
                    } else if (item.action == SyncActionType.DOWNLOAD || item.action == SyncActionType.CONFLICT_KEEP_REMOTE) {
                        if (item.remote == null) continue;
                        if (item.remote.size > MAX_SYNC_FILE_BYTES) {
                            failedCount++;
                            lastFailureMessage = "Remote file '" + item.name + "' exceeds 128 MB background sync cap.";
                            continue;
                        }
                        String sourceUrl = buildChildWebDavUrl(remoteEndpointUrl, item.name);
                        DownloadResult dl;
                        long updatedLocalMtime;
                        if (safTreeUri != null) {
                            Uri existingDocUri = item.local != null ? item.local.safDocUri : null;
                            dl = downloadToSafStreamingAtomic(sourceUrl, authHeader, safTreeUri, safRootDocId, item.name, existingDocUri, item.remote.size);
                            updatedLocalMtime = System.currentTimeMillis();
                        } else {
                            File destFile = new File(targetDir, item.name);
                            dl = downloadFileStreamingAtomic(sourceUrl, authHeader, targetDir, destFile, item.remote.size);
                            updatedLocalMtime = destFile.lastModified();
                        }
                        if (dl.transientFailure) {
                            sawTransientFailure = true;
                            failedCount++;
                            lastFailureMessage = dl.errorMessage;
                            continue;
                        }
                        if (!dl.ok) {
                            failedCount++;
                            lastFailureMessage = dl.errorMessage;
                            continue;
                        }
                        downloadedCount++;
                        verifiedCount++;
                        baseline.put(
                            item.name,
                            new BaselineEntry(
                                item.name,
                                dl.sha256,
                                dl.bytesWritten,
                                updatedLocalMtime,
                                !dl.etag.isEmpty() ? dl.etag : item.remote.etag,
                                dl.bytesWritten,
                                item.remote.lastModified
                            )
                        );
                        saveBaselineManifest(getApplicationContext(), jobId, baseline);
                    } else if (item.action == SyncActionType.CONFLICT_KEEP_BOTH) {
                        conflictCount++;
                        if (item.remote != null && item.remote.size <= MAX_SYNC_FILE_BYTES) {
                            String sourceUrl = buildChildWebDavUrl(remoteEndpointUrl, item.name);
                            DownloadResult dl;
                            if (safTreeUri != null) {
                                String conflictName = createConflictCopyName(item.name);
                                dl = downloadToSafStreamingAtomic(sourceUrl, authHeader, safTreeUri, safRootDocId, conflictName, null, item.remote.size);
                            } else {
                                File conflictCopy = createConflictCopyFile(targetDir, item.name);
                                dl = downloadFileStreamingAtomic(sourceUrl, authHeader, targetDir, conflictCopy, item.remote.size);
                            }
                            if (dl.ok) {
                                downloadedCount++;
                                verifiedCount++;
                            } else {
                                failedCount++;
                                if (dl.transientFailure) sawTransientFailure = true;
                                lastFailureMessage = dl.errorMessage;
                            }
                        }
                    } else if (item.action == SyncActionType.CONFLICT_RECORD_ONLY) {
                        conflictCount++;
                    }
                } catch (IOException ioEx) {
                    sawTransientFailure = true;
                    failedCount++;
                    lastFailureMessage = "Transfer I/O failure for '" + item.name + "'.";
                }
            }

            saveBaselineManifest(getApplicationContext(), jobId, baseline);

            // Never report success when transfers failed!
            if (failedCount > 0) {
                if (sawTransientFailure && getRunAttemptCount() < MAX_RETRY_ATTEMPTS) {
                    return retryOrFailTransient(
                        jobId,
                        providerId,
                        "Partial sync failure (" + failedCount + " failed; " + lastFailureMessage + "). Retrying remaining items.",
                        processedOps,
                        uploadedCount,
                        downloadedCount,
                        verifiedCount,
                        conflictCount
                    );
                }
                return failAndRecord(
                    jobId,
                    providerId,
                    ERROR_TRANSFER_FAILED,
                    "Sync finished with " + failedCount + " failed transfer(s): " + lastFailureMessage,
                    processedOps,
                    uploadedCount,
                    downloadedCount,
                    verifiedCount,
                    conflictCount,
                    failedCount
                );
            }

            publishProgress(100, "completed", processedOps, uploadedCount, downloadedCount, conflictCount);
            String summary = "Verified sync completed (" + direction + "): "
                + uploadedCount + " uploaded, "
                + downloadedCount + " downloaded, "
                + verifiedCount + " verified"
                + (conflictCount > 0 ? ", " + conflictCount + " conflict(s) preserved." : ".");
            return succeedAndRecord(
                jobId,
                providerId,
                summary,
                processedOps,
                uploadedCount,
                downloadedCount,
                verifiedCount,
                conflictCount
            );
        } catch (IOException ioEx) {
            if (isStopped()) {
                return failAndRecord(jobId, providerId, ERROR_CANCELLED, "Background sync cancelled during network call.", 0, 0, 0, 0, 0, 0);
            }
            return retryOrFailTransient(
                jobId,
                providerId,
                "Transient network error contacting WebDAV endpoint.",
                0, 0, 0, 0, 0
            );
        } catch (Exception ex) {
            return failAndRecord(
                jobId,
                providerId,
                ERROR_INVALID_CONFIG,
                "WebDAV background sync failed due to configuration or transport error.",
                0, 0, 0, 0, 0, 0
            );
        }
    }

    /* ==================== Pure, Unit-Testable Sync Engine Helpers ==================== */

    public static List<SyncPlanItem> buildSyncPlan(
        Map<String, LocalEntry> localFiles,
        Map<String, RemoteEntry> remoteFiles,
        Map<String, BaselineEntry> baseline,
        String direction,
        String conflictPolicy
    ) {
        List<SyncPlanItem> plan = new ArrayList<>();
        Set<String> allNames = new HashSet<>();
        allNames.addAll(localFiles.keySet());
        allNames.addAll(remoteFiles.keySet());
        List<String> sortedNames = new ArrayList<>(allNames);
        Collections.sort(sortedNames);

        boolean allowUpload = "upload".equals(direction) || "two_way".equals(direction);
        boolean allowDownload = "download".equals(direction) || "two_way".equals(direction);

        for (String name : sortedNames) {
            LocalEntry loc = localFiles.get(name);
            RemoteEntry rem = remoteFiles.get(name);
            BaselineEntry base = baseline.get(name);

            if (loc != null && rem == null) {
                if (allowUpload) {
                    plan.add(new SyncPlanItem(name, SyncActionType.UPLOAD, loc, null, "New local file."));
                } else {
                    plan.add(new SyncPlanItem(name, SyncActionType.SKIP, loc, null, "Download-only direction."));
                }
                continue;
            }

            if (loc == null && rem != null) {
                if (allowDownload) {
                    plan.add(new SyncPlanItem(name, SyncActionType.DOWNLOAD, null, rem, "New remote file."));
                } else {
                    plan.add(new SyncPlanItem(name, SyncActionType.SKIP, null, rem, "Upload-only direction."));
                }
                continue;
            }

            if (loc == null || rem == null) {
                continue;
            }

            // Both exist: compare using persisted baseline + SHA-256 + ETag + size + mtime
            // NEVER assume equal file sizes mean equal contents.
            boolean localChanged;
            boolean remoteChanged;

            if (base != null) {
                localChanged = !base.localSha256.equals(loc.sha256) || base.localSize != loc.size;
                if (!base.remoteEtag.isEmpty() && !rem.etag.isEmpty()) {
                    remoteChanged = !base.remoteEtag.equals(rem.etag) || base.remoteSize != rem.size;
                } else {
                    remoteChanged = base.remoteSize != rem.size || Math.abs(base.remoteMtime - rem.lastModified) > 2000L;
                }
            } else {
                // No prior baseline: treat any size difference OR timestamp skew (>2s) as divergent
                // so same-size edited files are NEVER silently assumed identical.
                boolean sizeDiff = loc.size != rem.size;
                boolean mtimeDiff = rem.lastModified > 0 && Math.abs(loc.lastModified - rem.lastModified) > 2000L;
                if (!sizeDiff && !mtimeDiff) {
                    // Even with matching size & timestamp, without baseline we cannot prove byte equality;
                    // record conflict / keep_both unless user explicitly selected one side.
                    localChanged = true;
                    remoteChanged = true;
                } else {
                    localChanged = true;
                    remoteChanged = true;
                }
            }

            if (!localChanged && !remoteChanged) {
                plan.add(new SyncPlanItem(name, SyncActionType.SKIP, loc, rem, "Unchanged since verified baseline."));
                continue;
            }

            if (localChanged && !remoteChanged) {
                if (allowUpload) {
                    plan.add(new SyncPlanItem(name, SyncActionType.CONFLICT_KEEP_LOCAL, loc, rem, "Local file modified since baseline."));
                } else {
                    plan.add(new SyncPlanItem(name, SyncActionType.SKIP, loc, rem, "Download-only direction."));
                }
                continue;
            }

            if (!localChanged && remoteChanged) {
                if (allowDownload) {
                    plan.add(new SyncPlanItem(name, SyncActionType.CONFLICT_KEEP_REMOTE, loc, rem, "Remote file modified since baseline."));
                } else {
                    plan.add(new SyncPlanItem(name, SyncActionType.SKIP, loc, rem, "Upload-only direction."));
                }
                continue;
            }

            // Both sides changed or no baseline exists -> apply explicit conflict policy
            if ("keep_local".equals(conflictPolicy) && allowUpload) {
                plan.add(new SyncPlanItem(name, SyncActionType.CONFLICT_KEEP_LOCAL, loc, rem, "Conflict resolved by policy: keep_local."));
            } else if ("keep_remote".equals(conflictPolicy) && allowDownload) {
                plan.add(new SyncPlanItem(name, SyncActionType.CONFLICT_KEEP_REMOTE, loc, rem, "Conflict resolved by policy: keep_remote."));
            } else if ("keep_both".equals(conflictPolicy)) {
                plan.add(new SyncPlanItem(name, SyncActionType.CONFLICT_KEEP_BOTH, loc, rem, "Conflict preserved: keeping both versions."));
            } else {
                plan.add(new SyncPlanItem(name, SyncActionType.CONFLICT_RECORD_ONLY, loc, rem, "Conflict requires manual resolution."));
            }
        }
        return plan;
    }

    public static PropfindParseResult parseWebDavMultistatusXml(byte[] xmlBytes, String baseEndpointUrl) {
        if (xmlBytes == null || xmlBytes.length == 0) {
            return new PropfindParseResult(false, ERROR_REMOTE_LISTING_INVALID, "WebDAV server returned an empty PROPFIND body.", Collections.emptyList());
        }
        try {
            DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
            factory.setNamespaceAware(true);
            // Harden XML parser against XXE / DTD entity expansion
            try {
                factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            } catch (Exception ignored) {}
            try {
                factory.setFeature("http://xml.org/sax/features/external-general-entities", false);
                factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
            } catch (Exception ignored) {}

            DocumentBuilder builder = factory.newDocumentBuilder();
            Document doc = builder.parse(new ByteArrayInputStream(xmlBytes));
            Element root = doc.getDocumentElement();
            if (root == null || !"multistatus".equalsIgnoreCase(localTagName(root))) {
                return new PropfindParseResult(
                    false,
                    ERROR_REMOTE_LISTING_INVALID,
                    "WebDAV PROPFIND response is not a valid DAV:multistatus document.",
                    Collections.emptyList()
                );
            }

            String basePath = normalizeUrlPath(new URI(baseEndpointUrl).getPath());
            NodeList children = root.getChildNodes();
            List<RemoteEntry> entries = new ArrayList<>();
            int responseCount = 0;

            for (int i = 0; i < children.getLength(); i++) {
                Node node = children.item(i);
                if (node.getNodeType() != Node.ELEMENT_NODE) continue;
                Element respEl = (Element) node;
                if (!"response".equalsIgnoreCase(localTagName(respEl))) continue;
                responseCount++;

                // Check for top-level response error status (incomplete listing)
                String topStatus = directChildText(respEl, "status");
                if (topStatus != null && !topStatus.isEmpty() && !topStatus.contains(" 200 ") && !topStatus.contains(" 207 ")) {
                    return new PropfindParseResult(
                        false,
                        ERROR_REMOTE_LISTING_INVALID,
                        "WebDAV listing contains non-OK response status (" + topStatus + "). Aborting to prevent overwrite.",
                        Collections.emptyList()
                    );
                }

                String href = directChildText(respEl, "href");
                if (href == null || href.trim().isEmpty()) {
                    return new PropfindParseResult(
                        false,
                        ERROR_REMOTE_LISTING_INVALID,
                        "WebDAV PROPFIND response entry is missing <href>.",
                        Collections.emptyList()
                    );
                }

                String entryPath = validateAndExtractConfinedHrefPath(href, baseEndpointUrl);
                if (entryPath == null) {
                    return new PropfindParseResult(
                        false,
                        ERROR_REMOTE_LISTING_INVALID,
                        "WebDAV PROPFIND <href> escaped endpoint origin or base path. Sync aborted safely.",
                        Collections.emptyList()
                    );
                }
                if (entryPath.equals(basePath)) {
                    // Self directory entry
                    continue;
                }

                String name = extractLastPathSegment(entryPath);
                if (name.isEmpty()) continue;

                Element propEl = findOkPropElement(respEl);
                if (propEl == null) {
                    continue;
                }

                boolean isDir = hasCollectionResourceType(propEl);
                long size = parseLongSafe(findDescendantText(propEl, "getcontentlength"), 0L);
                long mtime = parseHttpDateSafe(findDescendantText(propEl, "getlastmodified"));
                String etag = safeTrim(findDescendantText(propEl, "getetag"));
                entries.add(new RemoteEntry(name, href.trim(), isDir, isDir ? 0L : size, mtime, etag));
            }

            if (responseCount == 0) {
                return new PropfindParseResult(
                    false,
                    ERROR_REMOTE_LISTING_INVALID,
                    "WebDAV PROPFIND multistatus contained zero <response> elements (expected at least the collection itself).",
                    Collections.emptyList()
                );
            }

            return new PropfindParseResult(true, "", "", entries);
        } catch (Exception ex) {
            return new PropfindParseResult(
                false,
                ERROR_REMOTE_LISTING_INVALID,
                "Malformed WebDAV XML listing received; sync aborted safely.",
                Collections.emptyList()
            );
        }
    }

    public static String computeFileSha256(File file) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new BufferedInputStream(new FileInputStream(file), STREAM_CHUNK_BYTES)) {
            byte[] buf = new byte[STREAM_CHUNK_BYTES];
            int n;
            while ((n = in.read(buf)) > 0) {
                md.update(buf, 0, n);
            }
        }
        return toHex(md.digest());
    }

    /* ==================== HTTP Streaming Transport ==================== */

    private static final class HttpResponsePayload {
        final int status;
        final byte[] body;
        final String etag;
        final long contentLength;

        HttpResponsePayload(int status, byte[] body, String etag, long contentLength) {
            this.status = status;
            this.body = body;
            this.etag = etag != null ? etag : "";
            this.contentLength = contentLength;
        }
    }

    private static final class UploadResult {
        final boolean ok;
        final boolean transientFailure;
        final String etag;
        final String errorMessage;

        UploadResult(boolean ok, boolean transientFailure, String etag, String errorMessage) {
            this.ok = ok;
            this.transientFailure = transientFailure;
            this.etag = etag != null ? etag : "";
            this.errorMessage = errorMessage != null ? errorMessage : "";
        }
    }

    private static final class DownloadResult {
        final boolean ok;
        final boolean transientFailure;
        final long bytesWritten;
        final String sha256;
        final String etag;
        final String errorMessage;

        DownloadResult(boolean ok, boolean transientFailure, long bytesWritten, String sha256, String etag, String errorMessage) {
            this.ok = ok;
            this.transientFailure = transientFailure;
            this.bytesWritten = bytesWritten;
            this.sha256 = sha256 != null ? sha256 : "";
            this.etag = etag != null ? etag : "";
            this.errorMessage = errorMessage != null ? errorMessage : "";
        }
    }

    private int performPropfindConnectivityCheck(String endpointUrl, String authHeader) throws IOException {
        HttpURLConnection conn = openHardenedConnection(endpointUrl, "PROPFIND", authHeader);
        try {
            conn.setRequestProperty("Depth", "0");
            return conn.getResponseCode();
        } finally {
            conn.disconnect();
        }
    }

    private HttpResponsePayload performWebDavPropfind(String endpointUrl, String authHeader, String depth) throws IOException {
        HttpURLConnection conn = openHardenedConnection(endpointUrl, "PROPFIND", authHeader);
        try {
            conn.setRequestProperty("Depth", depth);
            conn.setRequestProperty("Content-Type", "application/xml; charset=utf-8");
            conn.setDoOutput(true);
            byte[] reqBody = (
                "<?xml version=\"1.0\" encoding=\"utf-8\"?>"
                    + "<D:propfind xmlns:D=\"DAV:\"><D:prop>"
                    + "<D:resourcetype/><D:getcontentlength/><D:getlastmodified/><D:getetag/>"
                    + "</D:prop></D:propfind>"
            ).getBytes(StandardCharsets.UTF_8);
            conn.setFixedLengthStreamingMode(reqBody.length);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(reqBody);
            }
            int status = conn.getResponseCode();
            InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            byte[] body = stream != null ? readBoundedBytes(stream, MAX_XML_RESPONSE_BYTES) : new byte[0];
            return new HttpResponsePayload(status, body, conn.getHeaderField("ETag"), getContentLengthLongCompat(conn));
        } finally {
            conn.disconnect();
        }
    }

    private int performWebDavMkcol(String endpointUrl, String authHeader) throws IOException {
        HttpURLConnection conn = openHardenedConnection(endpointUrl, "MKCOL", authHeader);
        try {
            return conn.getResponseCode();
        } finally {
            conn.disconnect();
        }
    }

    private UploadResult uploadFileStreaming(
        String targetUrl,
        String authHeader,
        File sourceFile,
        boolean requireNew,
        String ifMatchEtag
    ) throws IOException {
        HttpURLConnection conn = openHardenedConnection(targetUrl, "PUT", authHeader);
        try {
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/octet-stream");
            if (requireNew) {
                conn.setRequestProperty("If-None-Match", "*");
            } else if (ifMatchEtag != null && !ifMatchEtag.isEmpty()) {
                conn.setRequestProperty("If-Match", ifMatchEtag);
            }
            long totalBytes = sourceFile.length();
            conn.setFixedLengthStreamingMode(totalBytes);

            try (InputStream fis = new BufferedInputStream(new FileInputStream(sourceFile), STREAM_CHUNK_BYTES);
                 OutputStream out = conn.getOutputStream()) {
                byte[] buf = new byte[STREAM_CHUNK_BYTES];
                int n;
                while ((n = fis.read(buf)) > 0) {
                    if (isStopped()) {
                        return new UploadResult(false, false, "", "Upload cancelled.");
                    }
                    out.write(buf, 0, n);
                }
                out.flush();
            }

            int status = conn.getResponseCode();
            if (status == 200 || status == 201 || status == 204) {
                return new UploadResult(true, false, safeTrim(conn.getHeaderField("ETag")), "");
            }
            if (status == 412) {
                return new UploadResult(false, false, "", "Remote file changed concurrently (HTTP 412 Precondition Failed).");
            }
            if (isRetryableHttpStatus(status)) {
                return new UploadResult(false, true, "", "Transient HTTP " + status + " uploading file.");
            }
            return new UploadResult(false, false, "", "WebDAV upload failed with HTTP " + status + ".");
        } finally {
            conn.disconnect();
        }
    }

    private UploadResult uploadSafFileStreaming(
        String targetUrl,
        String authHeader,
        Uri sourceDocUri,
        long totalBytes,
        boolean requireNew,
        String ifMatchEtag
    ) throws IOException {
        HttpURLConnection conn = openHardenedConnection(targetUrl, "PUT", authHeader);
        try {
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/octet-stream");
            if (requireNew) {
                conn.setRequestProperty("If-None-Match", "*");
            } else if (ifMatchEtag != null && !ifMatchEtag.isEmpty()) {
                conn.setRequestProperty("If-Match", ifMatchEtag);
            }
            if (totalBytes >= 0) {
                conn.setFixedLengthStreamingMode(totalBytes);
            } else {
                conn.setChunkedStreamingMode(STREAM_CHUNK_BYTES);
            }

            ContentResolver cr = getApplicationContext().getContentResolver();
            try (InputStream rawIn = cr.openInputStream(sourceDocUri);
                 OutputStream out = conn.getOutputStream()) {
                if (rawIn == null) {
                    return new UploadResult(false, false, "", "Unable to open SAF source document for upload.");
                }
                try (InputStream in = new BufferedInputStream(rawIn, STREAM_CHUNK_BYTES)) {
                    byte[] buf = new byte[STREAM_CHUNK_BYTES];
                    long sent = 0L;
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        if (isStopped()) {
                            return new UploadResult(false, false, "", "Upload cancelled.");
                        }
                        sent += n;
                        if (sent > MAX_SYNC_FILE_BYTES) {
                            return new UploadResult(false, false, "", "SAF file exceeded 128 MB background sync cap.");
                        }
                        out.write(buf, 0, n);
                    }
                    out.flush();
                }
            }

            int status = conn.getResponseCode();
            if (status == 200 || status == 201 || status == 204) {
                return new UploadResult(true, false, safeTrim(conn.getHeaderField("ETag")), "");
            }
            if (status == 412) {
                return new UploadResult(false, false, "", "Remote file changed concurrently (HTTP 412 Precondition Failed).");
            }
            if (isRetryableHttpStatus(status)) {
                return new UploadResult(false, true, "", "Transient HTTP " + status + " uploading SAF file.");
            }
            return new UploadResult(false, false, "", "WebDAV SAF upload failed with HTTP " + status + ".");
        } finally {
            conn.disconnect();
        }
    }

    private RemoteEntry verifyRemoteFileAfterUpload(String targetUrl, String authHeader, long expectedBytes) {
        HttpURLConnection conn = null;
        try {
            conn = openHardenedConnection(targetUrl, "HEAD", authHeader);
            int status = conn.getResponseCode();
            if (status >= 200 && status < 300) {
                long remoteLen = getContentLengthLongCompat(conn);
                if (remoteLen >= 0 && remoteLen != expectedBytes) {
                    return null;
                }
                String etag = safeTrim(conn.getHeaderField("ETag"));
                long lastMod = conn.getLastModified();
                return new RemoteEntry("", targetUrl, false, remoteLen >= 0 ? remoteLen : expectedBytes, lastMod, etag);
            }
            return null;
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private DownloadResult downloadFileStreamingAtomic(
        String sourceUrl,
        String authHeader,
        File targetDir,
        File destFile,
        long expectedSize
    ) throws IOException {
        HttpURLConnection conn = openHardenedConnection(sourceUrl, "GET", authHeader);
        File tempFile = new File(targetDir, ".zm_sync_" + UUID.randomUUID().toString().substring(0, 12) + ".tmp");
        try {
            int status = conn.getResponseCode();
            if (isRetryableHttpStatus(status)) {
                return new DownloadResult(false, true, 0L, "", "", "Transient HTTP " + status + " downloading file.");
            }
            if (status < 200 || status >= 300) {
                return new DownloadResult(false, false, 0L, "", "", "WebDAV download failed with HTTP " + status + ".");
            }

            long contentLength = getContentLengthLongCompat(conn);
            if (contentLength > MAX_SYNC_FILE_BYTES) {
                return new DownloadResult(false, false, 0L, "", "", "Remote file exceeds 128 MB background sync cap.");
            }

            MessageDigest md = MessageDigest.getInstance("SHA-256");
            long written = 0L;
            try (InputStream in = new BufferedInputStream(conn.getInputStream(), STREAM_CHUNK_BYTES);
                 FileOutputStream fos = new FileOutputStream(tempFile)) {
                byte[] buf = new byte[STREAM_CHUNK_BYTES];
                int n;
                while ((n = in.read(buf)) > 0) {
                    if (isStopped()) {
                        return new DownloadResult(false, false, written, "", "", "Download cancelled.");
                    }
                    written += n;
                    if (written > MAX_SYNC_FILE_BYTES) {
                        return new DownloadResult(false, false, written, "", "", "Downloaded stream exceeded 128 MB cap.");
                    }
                    md.update(buf, 0, n);
                    fos.write(buf, 0, n);
                }
                fos.getFD().sync();
            }

            if (contentLength >= 0 && written != contentLength) {
                return new DownloadResult(false, true, written, "", "", "Truncated download detected (bytes mismatch Content-Length).");
            }
            if (expectedSize > 0 && contentLength < 0 && written != expectedSize) {
                return new DownloadResult(false, true, written, "", "", "Downloaded byte count did not match expected remote size.");
            }

            // Atomic replacement into destination
            if (destFile.exists()) {
                File backup = new File(targetDir, ".zm_bak_" + UUID.randomUUID().toString().substring(0, 8) + ".tmp");
                if (!destFile.renameTo(backup)) {
                    return new DownloadResult(false, false, written, "", "", "Could not prepare existing destination for atomic replacement.");
                }
                if (!tempFile.renameTo(destFile)) {
                    // Roll back backup immediately
                    backup.renameTo(destFile);
                    return new DownloadResult(false, false, written, "", "", "Atomic rename into destination failed; original preserved.");
                }
                backup.delete();
            } else if (!tempFile.renameTo(destFile)) {
                return new DownloadResult(false, false, written, "", "", "Unable to commit downloaded file to destination.");
            }

            return new DownloadResult(true, false, written, toHex(md.digest()), safeTrim(conn.getHeaderField("ETag")), "");
        } catch (Exception e) {
            if (e instanceof IOException) throw (IOException) e;
            return new DownloadResult(false, false, 0L, "", "", "Download integrity verification failed.");
        } finally {
            conn.disconnect();
            if (tempFile.exists()) {
                tempFile.delete();
            }
        }
    }

    private DownloadResult downloadToSafStreamingAtomic(
        String sourceUrl,
        String authHeader,
        Uri treeUri,
        String parentDocId,
        String destName,
        Uri existingDocUri,
        long expectedSize
    ) throws IOException {
        HttpURLConnection conn = openHardenedConnection(sourceUrl, "GET", authHeader);
        ContentResolver cr = getApplicationContext().getContentResolver();
        Uri parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, parentDocId);
        Uri tempDocUri = null;
        try {
            int status = conn.getResponseCode();
            if (isRetryableHttpStatus(status)) {
                return new DownloadResult(false, true, 0L, "", "", "Transient HTTP " + status + " downloading file to SAF.");
            }
            if (status < 200 || status >= 300) {
                return new DownloadResult(false, false, 0L, "", "", "WebDAV SAF download failed with HTTP " + status + ".");
            }

            long contentLength = getContentLengthLongCompat(conn);
            if (contentLength > MAX_SYNC_FILE_BYTES) {
                return new DownloadResult(false, false, 0L, "", "", "Remote file exceeds 128 MB background sync cap.");
            }

            String tempName = ".zm_sync_" + UUID.randomUUID().toString().substring(0, 12) + ".tmp";
            tempDocUri = DocumentsContract.createDocument(cr, parentUri, "application/octet-stream", tempName);
            if (tempDocUri == null) {
                return new DownloadResult(false, false, 0L, "", "", "SAF provider declined creating temporary sync file.");
            }

            MessageDigest md = MessageDigest.getInstance("SHA-256");
            long written = 0L;
            try (InputStream in = new BufferedInputStream(conn.getInputStream(), STREAM_CHUNK_BYTES);
                 OutputStream out = cr.openOutputStream(tempDocUri, "w")) {
                if (out == null) {
                    return new DownloadResult(false, false, 0L, "", "", "Unable to open SAF output stream for download.");
                }
                byte[] buf = new byte[STREAM_CHUNK_BYTES];
                int n;
                while ((n = in.read(buf)) > 0) {
                    if (isStopped()) {
                        return new DownloadResult(false, false, written, "", "", "Download cancelled.");
                    }
                    written += n;
                    if (written > MAX_SYNC_FILE_BYTES) {
                        return new DownloadResult(false, false, written, "", "", "Downloaded stream exceeded 128 MB cap.");
                    }
                    md.update(buf, 0, n);
                    out.write(buf, 0, n);
                }
                out.flush();
            }

            if (contentLength >= 0 && written != contentLength) {
                return new DownloadResult(false, true, written, "", "", "Truncated SAF download detected (bytes mismatch Content-Length).");
            }
            if (expectedSize > 0 && contentLength < 0 && written != expectedSize) {
                return new DownloadResult(false, true, written, "", "", "Downloaded SAF byte count did not match expected remote size.");
            }

            String expectedSha = toHex(md.digest());
            String verifiedSha = computeSafStreamSha256(cr, tempDocUri);
            if (!expectedSha.equalsIgnoreCase(verifiedSha)) {
                return new DownloadResult(false, false, written, "", "", "Post-write SAF SHA-256 verification mismatch.");
            }

            if (existingDocUri != null) {
                try {
                    DocumentsContract.deleteDocument(cr, existingDocUri);
                } catch (Exception ignored) {}
            }
            Uri committedUri = DocumentsContract.renameDocument(cr, tempDocUri, destName);
            if (committedUri == null) {
                return new DownloadResult(false, false, written, "", "", "Unable to commit verified SAF temp file to final name.");
            }
            tempDocUri = null; // committed safely; do not delete in finally
            return new DownloadResult(true, false, written, verifiedSha, safeTrim(conn.getHeaderField("ETag")), "");
        } catch (Exception e) {
            if (e instanceof IOException) throw (IOException) e;
            return new DownloadResult(false, false, 0L, "", "", "SAF download integrity verification failed.");
        } finally {
            conn.disconnect();
            if (tempDocUri != null) {
                try {
                    DocumentsContract.deleteDocument(cr, tempDocUri);
                } catch (Exception ignored) {}
            }
        }
    }

    private HttpURLConnection openHardenedConnection(String urlStr, String method, String authHeader) throws IOException {
        URL url = new URL(urlStr);
        if (!"https".equalsIgnoreCase(url.getProtocol())) {
            throw new IOException("Only HTTPS endpoints are permitted for background sync.");
        }
        if (!validateResolvedAddressesSafe(url.getHost())) {
            throw new IOException("Blocked remote address.");
        }
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setRequestMethod(method);
        conn.setRequestProperty("User-Agent", "ZManager-Android-WorkManager/2.10.0");
        if (authHeader != null && !authHeader.isEmpty()) {
            conn.setRequestProperty("Authorization", authHeader);
        }
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(10_000);
        conn.setReadTimeout(25_000);
        return conn;
    }

    private static boolean validateResolvedAddressesSafe(String host) throws IOException {
        InetAddress[] resolved = InetAddress.getAllByName(host);
        if (resolved == null || resolved.length == 0) return false;
        for (InetAddress addr : resolved) {
            if (isBlockedRemoteAddress(addr)) {
                return false;
            }
        }
        return true;
    }

    private Map<String, LocalEntry> enumerateLocalFiles(File dir) {
        Map<String, LocalEntry> map = new HashMap<>();
        File[] children = dir.listFiles();
        if (children == null) return map;
        int count = 0;
        for (File child : children) {
            if (isStopped() || count >= MAX_SYNC_FILES_PER_RUN) break;
            if (!child.isFile() || !child.canRead()) continue;
            String name = child.getName();
            if (!isSafeSingleFilename(name) || name.startsWith(".zm_")) continue;
            try {
                String sha = computeFileSha256(child);
                map.put(name, new LocalEntry(name, child, child.length(), child.lastModified(), sha));
                count++;
            } catch (Exception ignored) {
                // Skip unreadable transient files
            }
        }
        return map;
    }

    private Map<String, LocalEntry> enumerateSafFiles(Context context, Uri treeUri, String parentDocId) {
        Map<String, LocalEntry> map = new HashMap<>();
        ContentResolver cr = context.getContentResolver();
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
        String[] projection = new String[]{
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED
        };
        int count = 0;
        try (Cursor c = cr.query(childrenUri, projection, null, null, null)) {
            if (c == null) return map;
            while (c.moveToNext() && !isStopped() && count < MAX_SYNC_FILES_PER_RUN) {
                String docId = c.getString(0);
                String name = c.getString(1);
                String mime = c.getString(2);
                long size = c.isNull(3) ? 0L : c.getLong(3);
                long lastMod = c.isNull(4) ? 0L : c.getLong(4);
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) continue;
                if (!isSafeSingleFilename(name) || name.startsWith(".zm_")) continue;
                try {
                    Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                    String sha = computeSafStreamSha256(cr, docUri);
                    map.put(name, new LocalEntry(name, null, docUri, size, lastMod, sha));
                    count++;
                } catch (Exception ignored) {}
            }
        } catch (Exception ignored) {}
        return map;
    }

    private static String computeSafStreamSha256(ContentResolver cr, Uri docUri) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream rawIn = cr.openInputStream(docUri)) {
            if (rawIn == null) throw new IOException("Unable to open SAF document stream for hashing.");
            try (InputStream in = new BufferedInputStream(rawIn, STREAM_CHUNK_BYTES)) {
                byte[] buf = new byte[STREAM_CHUNK_BYTES];
                int n;
                while ((n = in.read(buf)) > 0) {
                    md.update(buf, 0, n);
                }
            }
        }
        return toHex(md.digest());
    }

    /* ==================== Persisted Manifest Recovery ==================== */

    private static Map<String, BaselineEntry> loadBaselineManifest(Context context, String jobId) {
        Map<String, BaselineEntry> map = new HashMap<>();
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_SYNC_MANIFEST, Context.MODE_PRIVATE);
            String raw = prefs.getString(jobId, null);
            if (raw == null || raw.isEmpty()) return map;
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                String name = o.optString("name", "");
                if (name.isEmpty()) continue;
                map.put(
                    name,
                    new BaselineEntry(
                        name,
                        o.optString("localSha256", ""),
                        o.optLong("localSize", 0L),
                        o.optLong("localMtime", 0L),
                        o.optString("remoteEtag", ""),
                        o.optLong("remoteSize", 0L),
                        o.optLong("remoteMtime", 0L)
                    )
                );
            }
        } catch (Exception ignored) {}
        return map;
    }

    private static void saveBaselineManifest(Context context, String jobId, Map<String, BaselineEntry> baseline) {
        try {
            JSONArray arr = new JSONArray();
            for (BaselineEntry e : baseline.values()) {
                JSONObject o = new JSONObject();
                o.put("name", e.name);
                o.put("localSha256", e.localSha256);
                o.put("localSize", e.localSize);
                o.put("localMtime", e.localMtime);
                o.put("remoteEtag", e.remoteEtag);
                o.put("remoteSize", e.remoteSize);
                o.put("remoteMtime", e.remoteMtime);
                arr.put(o);
            }
            context.getSharedPreferences(PREFS_SYNC_MANIFEST, Context.MODE_PRIVATE)
                .edit()
                .putString(jobId, arr.toString())
                .apply();
        } catch (Exception ignored) {}
    }

    /* ==================== Progress, Audit & Result Helpers ==================== */

    private void publishProgress(int percent, String stage, int itemsProcessed, int uploaded, int downloaded, int conflicts) {
        setProgressAsync(new Data.Builder()
            .putInt(KEY_PROGRESS_PERCENT, Math.max(0, Math.min(100, percent)))
            .putString(KEY_PROGRESS_STAGE, stage)
            .putInt(KEY_ITEMS_PROCESSED, itemsProcessed)
            .putInt(KEY_UPLOADED_COUNT, uploaded)
            .putInt(KEY_DOWNLOADED_COUNT, downloaded)
            .putInt(KEY_CONFLICT_COUNT, conflicts)
            .build());
    }

    private Result succeedAndRecord(
        String jobId,
        String providerId,
        String message,
        int itemsProcessed,
        int uploaded,
        int downloaded,
        int verified,
        int conflicts
    ) {
        long completedAt = System.currentTimeMillis();
        recordAudit(jobId, providerId, "SUCCEEDED", "", message, itemsProcessed, uploaded, downloaded, verified, conflicts, 0);
        Data output = new Data.Builder()
            .putString(KEY_JOB_ID, jobId)
            .putString(KEY_PROVIDER_ID, providerId)
            .putInt(KEY_ITEMS_PROCESSED, itemsProcessed)
            .putInt(KEY_UPLOADED_COUNT, uploaded)
            .putInt(KEY_DOWNLOADED_COUNT, downloaded)
            .putInt(KEY_VERIFIED_COUNT, verified)
            .putInt(KEY_CONFLICT_COUNT, conflicts)
            .putInt(KEY_FAILED_COUNT, 0)
            .putLong(KEY_COMPLETED_AT, completedAt)
            .build();
        return Result.success(output);
    }

    private Result retryOrFailTransient(
        String jobId,
        String providerId,
        String message,
        int itemsProcessed,
        int uploaded,
        int downloaded,
        int verified,
        int conflicts
    ) {
        if (getRunAttemptCount() < MAX_RETRY_ATTEMPTS) {
            recordAudit(
                jobId, providerId, "RETRYING", ERROR_NETWORK_TRANSIENT,
                message + " (attempt " + (getRunAttemptCount() + 1) + ")",
                itemsProcessed, uploaded, downloaded, verified, conflicts, 1
            );
            return Result.retry();
        }
        return failAndRecord(
            jobId, providerId, ERROR_NETWORK_TRANSIENT,
            message + " Exhausted " + MAX_RETRY_ATTEMPTS + " retries.",
            itemsProcessed, uploaded, downloaded, verified, conflicts, 1
        );
    }

    private Result failAndRecord(
        String jobId,
        String providerId,
        String errorCode,
        String errorMessage,
        int itemsProcessed,
        int uploaded,
        int downloaded,
        int verified,
        int conflicts,
        int failed
    ) {
        recordAudit(jobId, providerId, "FAILED", errorCode, errorMessage, itemsProcessed, uploaded, downloaded, verified, conflicts, failed);
        Data failure = new Data.Builder()
            .putString(KEY_JOB_ID, jobId)
            .putString(KEY_PROVIDER_ID, providerId)
            .putString(KEY_ERROR_CODE, errorCode)
            .putString(KEY_ERROR_MESSAGE, errorMessage)
            .putInt(KEY_ITEMS_PROCESSED, itemsProcessed)
            .putInt(KEY_UPLOADED_COUNT, uploaded)
            .putInt(KEY_DOWNLOADED_COUNT, downloaded)
            .putInt(KEY_VERIFIED_COUNT, verified)
            .putInt(KEY_CONFLICT_COUNT, conflicts)
            .putInt(KEY_FAILED_COUNT, failed)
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
        int itemsProcessed,
        int uploaded,
        int downloaded,
        int verified,
        int conflicts,
        int failed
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
            obj.put("uploadedCount", uploaded);
            obj.put("downloadedCount", downloaded);
            obj.put("verifiedCount", verified);
            obj.put("conflictCount", conflicts);
            obj.put("failedCount", failed);
            obj.put("runAttemptCount", getRunAttemptCount());
            obj.put("updatedAt", System.currentTimeMillis());
            prefs.edit().putString(jobId, obj.toString()).apply();
        } catch (Exception ignored) {}
    }

    /* ==================== Validation & Utility Helpers ==================== */

    public static boolean hasPersistedSafPermission(@NonNull Context context, @NonNull String treeUriStr) {
        return hasPersistedSafPermission(context, treeUriStr, false);
    }

    public static boolean hasPersistedSafPermission(@NonNull Context context, @NonNull String treeUriStr, boolean requireWrite) {
        try {
            Uri target = Uri.parse(treeUriStr);
            List<UriPermission> perms = context.getContentResolver().getPersistedUriPermissions();
            for (UriPermission perm : perms) {
                if (!perm.isReadPermission()) continue;
                if (requireWrite && !perm.isWritePermission()) continue;
                if (perm.getUri() != null && perm.getUri().equals(target)) {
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

    private static int countReadableSafItemsBounded(
        Context context,
        Uri treeUri,
        String parentDocId,
        int maxItems,
        int depth
    ) {
        if (depth > 8 || context == null || treeUri == null || parentDocId == null || maxItems <= 0) {
            return 0;
        }
        ContentResolver cr = context.getContentResolver();
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
        String[] projection = new String[]{
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_MIME_TYPE
        };
        int count = 0;
        try (Cursor c = cr.query(childrenUri, projection, null, null, null)) {
            if (c == null) return 0;
            while (c.moveToNext() && count < maxItems) {
                String docId = c.getString(0);
                String mime = c.getString(1);
                count++;
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime) && count < maxItems && docId != null) {
                    count += countReadableSafItemsBounded(context, treeUri, docId, maxItems - count, depth + 1);
                }
            }
        } catch (Exception ignored) {}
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
            if (b0 == 0 || (b0 == 100 && (b1 & 0xC0) == 64)) {
                return true;
            }
        } else if (bytes.length == 16) {
            int b0 = bytes[0] & 0xFF;
            if ((b0 & 0xFE) == 0xFC) {
                return true;
            }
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

    public static boolean isRetryableHttpStatus(int status) {
        return status >= 500 || status == 429 || status == 408;
    }

    private static boolean isSafeSingleFilename(String name) {
        if (name == null) return false;
        String t = name.trim();
        if (t.isEmpty() || t.length() > 255) return false;
        if (".".equals(t) || "..".equals(t)) return false;
        return t.indexOf('/') < 0 && t.indexOf('\\') < 0 && t.indexOf('\0') < 0;
    }

    private static String buildChildWebDavUrl(String baseEndpointUrl, String fileName) throws IOException {
        String base = baseEndpointUrl.endsWith("/") ? baseEndpointUrl : baseEndpointUrl + "/";
        String encoded = URLEncoder.encode(fileName, "UTF-8").replace("+", "%20");
        return base + encoded;
    }

    private static String createConflictCopyName(String originalName) {
        int dot = originalName.lastIndexOf('.');
        String stem = dot > 0 ? originalName.substring(0, dot) : originalName;
        String ext = dot > 0 ? originalName.substring(dot) : "";
        return stem + "_remote_conflict_" + System.currentTimeMillis() + ext;
    }

    private static File createConflictCopyFile(File dir, String originalName) {
        return new File(dir, createConflictCopyName(originalName));
    }

    private static String buildAuthHeaderFromSecretPayload(String secretPayload) {
        if (secretPayload == null || secretPayload.trim().isEmpty()) return null;
        try {
            JSONObject obj = new JSONObject(secretPayload);
            String token = obj.optString("token", "").trim();
            if (!token.isEmpty()) {
                return "Bearer " + token;
            }
            String username = obj.optString("username", "").trim();
            String password = obj.optString("password", "");
            if (!username.isEmpty()) {
                String raw = username + ":" + password;
                return "Basic " + Base64.encodeToString(raw.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
            }
        } catch (Exception ignored) {}
        return null;
    }

    private static byte[] readBoundedBytes(InputStream in, int maxBytes) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream(4096);
        byte[] buf = new byte[8192];
        int total = 0;
        int n;
        while ((n = in.read(buf)) > 0) {
            total += n;
            if (total > maxBytes) {
                throw new IOException("Response body exceeded maximum bounded limit.");
            }
            baos.write(buf, 0, n);
        }
        return baos.toByteArray();
    }

    private static String localTagName(Element el) {
        String local = el.getLocalName();
        if (local != null && !local.isEmpty()) return local;
        String tag = el.getTagName();
        int colon = tag.indexOf(':');
        return colon >= 0 ? tag.substring(colon + 1) : tag;
    }

    private static String directChildText(Element parent, String targetLocalName) {
        NodeList children = parent.getChildNodes();
        for (int i = 0; i < children.getLength(); i++) {
            Node n = children.item(i);
            if (n.getNodeType() == Node.ELEMENT_NODE && targetLocalName.equalsIgnoreCase(localTagName((Element) n))) {
                return n.getTextContent();
            }
        }
        return null;
    }

    private static Element findOkPropElement(Element respEl) {
        NodeList children = respEl.getChildNodes();
        for (int i = 0; i < children.getLength(); i++) {
            Node n = children.item(i);
            if (n.getNodeType() != Node.ELEMENT_NODE) continue;
            Element ps = (Element) n;
            if (!"propstat".equalsIgnoreCase(localTagName(ps))) continue;
            String st = directChildText(ps, "status");
            if (st == null || st.contains(" 200 ")) {
                NodeList psKids = ps.getChildNodes();
                for (int j = 0; j < psKids.getLength(); j++) {
                    Node pk = psKids.item(j);
                    if (pk.getNodeType() == Node.ELEMENT_NODE && "prop".equalsIgnoreCase(localTagName((Element) pk))) {
                        return (Element) pk;
                    }
                }
            }
        }
        return null;
    }

    private static String findDescendantText(Element parent, String targetLocalName) {
        NodeList children = parent.getChildNodes();
        for (int i = 0; i < children.getLength(); i++) {
            Node n = children.item(i);
            if (n.getNodeType() != Node.ELEMENT_NODE) continue;
            Element el = (Element) n;
            if (targetLocalName.equalsIgnoreCase(localTagName(el))) {
                return el.getTextContent();
            }
            String nested = findDescendantText(el, targetLocalName);
            if (nested != null) return nested;
        }
        return null;
    }

    private static boolean hasCollectionResourceType(Element propEl) {
        NodeList children = propEl.getChildNodes();
        for (int i = 0; i < children.getLength(); i++) {
            Node n = children.item(i);
            if (n.getNodeType() != Node.ELEMENT_NODE) continue;
            Element el = (Element) n;
            if ("resourcetype".equalsIgnoreCase(localTagName(el))) {
                NodeList rtKids = el.getChildNodes();
                for (int j = 0; j < rtKids.getLength(); j++) {
                    Node rk = rtKids.item(j);
                    if (rk.getNodeType() == Node.ELEMENT_NODE && "collection".equalsIgnoreCase(localTagName((Element) rk))) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    /**
     * Validates that a WebDAV PROPFIND <href> belongs to the exact same origin (scheme, host,
     * effective port) as baseEndpointUrl, contains no path traversal ("..") or backslashes,
     * and stays confined within the base endpoint path. Returns null if untrusted.
     */
    public static String validateAndExtractConfinedHrefPath(String href, String baseEndpointUrl) {
        if (href == null || baseEndpointUrl == null) return null;
        String trimmed = href.trim();
        if (trimmed.isEmpty() || trimmed.indexOf('\\') >= 0 || trimmed.indexOf('\0') >= 0) {
            return null;
        }
        try {
            URI baseUri = new URI(baseEndpointUrl.trim());
            String baseScheme = baseUri.getScheme() != null ? baseUri.getScheme().toLowerCase(Locale.US) : "";
            String baseHost = baseUri.getHost() != null ? baseUri.getHost().toLowerCase(Locale.US) : "";
            int basePort = normalizeEffectivePort(baseScheme, baseUri.getPort());
            String basePath = normalizeUrlPath(URLDecoder.decode(baseUri.getRawPath() != null ? baseUri.getRawPath() : "/", "UTF-8"));

            String rawPath;
            if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
                URI hrefUri = new URI(trimmed);
                String hScheme = hrefUri.getScheme() != null ? hrefUri.getScheme().toLowerCase(Locale.US) : "";
                String hHost = hrefUri.getHost() != null ? hrefUri.getHost().toLowerCase(Locale.US) : "";
                int hPort = normalizeEffectivePort(hScheme, hrefUri.getPort());
                if (!baseScheme.equals(hScheme) || !baseHost.equals(hHost) || basePort != hPort) {
                    return null;
                }
                rawPath = hrefUri.getRawPath() != null ? hrefUri.getRawPath() : "/";
            } else if (trimmed.startsWith("//") || trimmed.contains("://")) {
                return null;
            } else {
                rawPath = trimmed;
            }

            String decoded = URLDecoder.decode(rawPath, "UTF-8");
            if (decoded.indexOf('\\') >= 0 || decoded.indexOf('\0') >= 0) {
                return null;
            }
            for (String seg : decoded.split("/")) {
                if ("..".equals(seg) || ".".equals(seg)) {
                    return null;
                }
            }
            String normalized = normalizeUrlPath(decoded);
            if ("/".equals(basePath)) {
                return normalized;
            }
            if (normalized.equals(basePath) || normalized.startsWith(basePath + "/")) {
                return normalized;
            }
            return null;
        } catch (Exception e) {
            return null;
        }
    }

    private static int normalizeEffectivePort(String scheme, int rawPort) {
        if (rawPort > 0) return rawPort;
        if ("https".equals(scheme)) return 443;
        if ("http".equals(scheme)) return 80;
        return -1;
    }

    private static String extractNormalizedPathFromHref(String href) {
        try {
            String trimmed = href.trim();
            String rawPath = trimmed.startsWith("http://") || trimmed.startsWith("https://")
                ? new URI(trimmed).getRawPath()
                : trimmed;
            return normalizeUrlPath(URLDecoder.decode(rawPath != null ? rawPath : "", "UTF-8"));
        } catch (Exception e) {
            return normalizeUrlPath(href);
        }
    }

    private static String normalizeUrlPath(String p) {
        if (p == null) return "/";
        String cleaned = p.trim();
        while (cleaned.length() > 1 && cleaned.endsWith("/")) {
            cleaned = cleaned.substring(0, cleaned.length() - 1);
        }
        if (!cleaned.startsWith("/")) cleaned = "/" + cleaned;
        return cleaned;
    }

    private static String extractLastPathSegment(String normalizedPath) {
        if (normalizedPath == null || "/".equals(normalizedPath)) return "";
        int slash = normalizedPath.lastIndexOf('/');
        return slash >= 0 ? normalizedPath.substring(slash + 1) : normalizedPath;
    }

    private static long getContentLengthLongCompat(HttpURLConnection conn) {
        if (conn == null) return -1L;
        String raw = conn.getHeaderField("Content-Length");
        if (raw != null && !raw.trim().isEmpty()) {
            long parsed = parseLongSafe(raw, -1L);
            if (parsed >= 0L) return parsed;
        }
        return conn.getContentLength();
    }

    private static long parseLongSafe(String val, long fallback) {
        if (val == null || val.trim().isEmpty()) return fallback;
        try {
            return Long.parseLong(val.trim());
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private static long parseHttpDateSafe(String val) {
        if (val == null || val.trim().isEmpty()) return 0L;
        String[] patterns = new String[]{
            "EEE, dd MMM yyyy HH:mm:ss zzz",
            "yyyy-MM-dd'T'HH:mm:ss'Z'"
        };
        for (String p : patterns) {
            try {
                SimpleDateFormat sdf = new SimpleDateFormat(p, Locale.US);
                sdf.setTimeZone(TimeZone.getTimeZone("GMT"));
                java.util.Date parsed = sdf.parse(val.trim());
                if (parsed != null) return parsed.getTime();
            } catch (Exception ignored) {}
        }
        return 0L;
    }

    private static String toHex(byte[] digest) {
        StringBuilder sb = new StringBuilder(digest.length * 2);
        for (byte b : digest) {
            sb.append(String.format(Locale.US, "%02x", b & 0xFF));
        }
        return sb.toString();
    }

    private static String safeTrim(String val) {
        return val == null ? "" : val.trim();
    }
}
