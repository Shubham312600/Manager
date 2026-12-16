package com.nexus.filemanager;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import java.net.InetAddress;
import java.util.Arrays;
import java.util.List;
import org.junit.Test;

/**
 * JVM unit tests for Android WorkManager scheduling constraints, endpoint SSRF validation,
 * and MediaStore API-level permission/pagination helpers.
 */
public class WorkManagerAndMediaStoreTest {

    @Test
    public void testSyncWorkSchedulerUniqueNamingAndIntervalClamping() {
        assertEquals("zmanager_sync_periodic_webdav_1", SyncWorkScheduler.buildUniquePeriodicWorkName("webdav/1"));
        assertEquals("zmanager_sync_once_webdav_1", SyncWorkScheduler.buildUniqueOneTimeWorkName("webdav/1"));
        assertEquals(SyncWorkScheduler.MIN_INTERVAL_MINUTES, SyncWorkScheduler.clampIntervalMinutes(1L));
        assertEquals(SyncWorkScheduler.MIN_INTERVAL_MINUTES, SyncWorkScheduler.clampIntervalMinutes(0L));
        assertEquals(60L, SyncWorkScheduler.clampIntervalMinutes(60L));
        assertEquals(24L * 60L * 7L, SyncWorkScheduler.clampIntervalMinutes(999999L));
    }

    @Test
    public void testBackgroundSyncEndpointValidationBlocksHttpAndLoopback() throws Exception {
        assertNotNull(BackgroundSyncWorker.validateRemoteSyncEndpoint(""));
        assertNotNull(BackgroundSyncWorker.validateRemoteSyncEndpoint("http://cloud.example.com/dav"));
        assertNotNull(BackgroundSyncWorker.validateRemoteSyncEndpoint("https://localhost/dav"));
        assertNotNull(BackgroundSyncWorker.validateRemoteSyncEndpoint("https://127.0.0.1/dav"));
        assertNotNull(BackgroundSyncWorker.validateRemoteSyncEndpoint("https://169.254.169.254/latest"));
        assertNull(BackgroundSyncWorker.validateRemoteSyncEndpoint("https://dav.example.com/remote.php/dav/files/alice"));

        assertTrue(BackgroundSyncWorker.isBlockedRemoteAddress(InetAddress.getByName("127.0.0.1")));
        assertTrue(BackgroundSyncWorker.isBlockedRemoteAddress(InetAddress.getByName("169.254.169.254")));
        assertFalse(BackgroundSyncWorker.isBlockedRemoteAddress(InetAddress.getByName("93.184.216.34")));
    }

    @Test
    public void testMediaStoreCategoryNormalizationAndPaginationBounds() {
        assertEquals("images", MediaStoreIndexer.normalizeCategory("Photos"));
        assertEquals("videos", MediaStoreIndexer.normalizeCategory("VIDEO"));
        assertEquals("audio", MediaStoreIndexer.normalizeCategory("Music"));
        assertEquals("documents", MediaStoreIndexer.normalizeCategory("docs"));
        assertEquals("downloads", MediaStoreIndexer.normalizeCategory("Download"));
        assertEquals("images", MediaStoreIndexer.normalizeCategory("unknown"));

        assertEquals(MediaStoreIndexer.DEFAULT_PAGE_LIMIT, MediaStoreIndexer.clampLimit(0));
        assertEquals(MediaStoreIndexer.MAX_PAGE_LIMIT, MediaStoreIndexer.clampLimit(5000));
        assertEquals(50, MediaStoreIndexer.clampLimit(50));
        assertEquals(0, MediaStoreIndexer.clampOffset(-10));
        assertEquals(25, MediaStoreIndexer.clampOffset(25));
    }

    @Test
    public void testMediaStoreApiLevelPermissionMatrix() {
        List<String> api34Images = Arrays.asList(MediaStoreIndexer.getRequiredPermissionsForCategory("images", 34));
        assertTrue(api34Images.contains(Manifest.permission.READ_MEDIA_IMAGES));
        assertTrue(api34Images.contains(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED));

        List<String> api33Audio = Arrays.asList(MediaStoreIndexer.getRequiredPermissionsForCategory("audio", 33));
        assertEquals(1, api33Audio.size());
        assertEquals(Manifest.permission.READ_MEDIA_AUDIO, api33Audio.get(0));

        List<String> api32Images = Arrays.asList(MediaStoreIndexer.getRequiredPermissionsForCategory("images", 32));
        assertEquals(1, api32Images.size());
        assertEquals(Manifest.permission.READ_EXTERNAL_STORAGE, api32Images.get(0));
    }

    @Test
    public void testWebDavHrefOriginAndPathConfinement() {
        String base = "https://dav.example.com/dav/root";
        assertEquals("/dav/root", BackgroundSyncWorker.validateAndExtractConfinedHrefPath("/dav/root/", base));
        assertEquals("/dav/root/safe.txt", BackgroundSyncWorker.validateAndExtractConfinedHrefPath("/dav/root/safe.txt", base));
        assertEquals("/dav/root/sub/file.pdf", BackgroundSyncWorker.validateAndExtractConfinedHrefPath("https://dav.example.com/dav/root/sub/file.pdf", base));

        // Cross-origin, scheme downgrade, wrong port, base-path escape, and traversal must all fail closed
        assertNull(BackgroundSyncWorker.validateAndExtractConfinedHrefPath("https://evil.example.net/dav/root/file.txt", base));
        assertNull(BackgroundSyncWorker.validateAndExtractConfinedHrefPath("http://dav.example.com/dav/root/file.txt", base));
        assertNull(BackgroundSyncWorker.validateAndExtractConfinedHrefPath("https://dav.example.com:8443/dav/root/file.txt", base));
        assertNull(BackgroundSyncWorker.validateAndExtractConfinedHrefPath("/other-tenant/secret.txt", base));
        assertNull(BackgroundSyncWorker.validateAndExtractConfinedHrefPath("/dav/root/../escape.txt", base));
        assertNull(BackgroundSyncWorker.validateAndExtractConfinedHrefPath("/dav/root/%2e%2e/escape.txt", base));
    }

    @Test
    public void testBackgroundSyncSupportedProviderContractIsStrict() {
        // Supported native WorkManager targets
        assertTrue(BackgroundSyncWorker.isBackgroundSyncSupported("cloud_webdav"));
        assertTrue(BackgroundSyncWorker.isBackgroundSyncSupported("local_index"));
        assertEquals(2, BackgroundSyncWorker.getSupportedBackgroundSyncProviders().size());

        // Unsupported targets must never be advertised as background-sync capable
        assertFalse(BackgroundSyncWorker.isBackgroundSyncSupported("cloud_onedrive"));
        assertFalse(BackgroundSyncWorker.isBackgroundSyncSupported("cloud_dropbox"));
        assertFalse(BackgroundSyncWorker.isBackgroundSyncSupported("cloud_s3"));
        assertFalse(BackgroundSyncWorker.isBackgroundSyncSupported("cloud_sftp"));
        assertFalse(BackgroundSyncWorker.isBackgroundSyncSupported("cloud_ftps"));
        assertFalse(BackgroundSyncWorker.isBackgroundSyncSupported("cloud_ftp"));
        assertFalse(BackgroundSyncWorker.isBackgroundSyncSupported("cloud_smb"));
        assertFalse(BackgroundSyncWorker.isBackgroundSyncSupported("cloud_gdrive"));
        assertFalse(BackgroundSyncWorker.isBackgroundSyncSupported(""));
        assertFalse(BackgroundSyncWorker.isBackgroundSyncSupported(null));
    }

    @Test
    public void testRetryableVsPermanentHttpStatusClassification() {
        // Transient statuses retry with exponential backoff
        assertTrue(BackgroundSyncWorker.isRetryableHttpStatus(408));
        assertTrue(BackgroundSyncWorker.isRetryableHttpStatus(429));
        assertTrue(BackgroundSyncWorker.isRetryableHttpStatus(500));
        assertTrue(BackgroundSyncWorker.isRetryableHttpStatus(502));
        assertTrue(BackgroundSyncWorker.isRetryableHttpStatus(503));
        assertTrue(BackgroundSyncWorker.isRetryableHttpStatus(504));

        // Auth, permission, not-found, conflict, and client errors must NOT retry infinitely
        assertFalse(BackgroundSyncWorker.isRetryableHttpStatus(400));
        assertFalse(BackgroundSyncWorker.isRetryableHttpStatus(401));
        assertFalse(BackgroundSyncWorker.isRetryableHttpStatus(403));
        assertFalse(BackgroundSyncWorker.isRetryableHttpStatus(404));
        assertFalse(BackgroundSyncWorker.isRetryableHttpStatus(405));
        assertFalse(BackgroundSyncWorker.isRetryableHttpStatus(409));
        assertFalse(BackgroundSyncWorker.isRetryableHttpStatus(412));
    }

    @Test
    public void testSyncPlanDetectsSameSizeEditsConflictsAndBaselineSkips() {
        java.util.Map<String, BackgroundSyncWorker.LocalEntry> local = new java.util.HashMap<>();
        java.util.Map<String, BackgroundSyncWorker.RemoteEntry> remote = new java.util.HashMap<>();
        java.util.Map<String, BackgroundSyncWorker.BaselineEntry> baseline = new java.util.HashMap<>();

        // 1. Unchanged file with matching baseline SHA-256 and ETag -> SKIP
        local.put("unchanged.txt", new BackgroundSyncWorker.LocalEntry("unchanged.txt", null, 128L, 1000L, "sha_v1"));
        remote.put("unchanged.txt", new BackgroundSyncWorker.RemoteEntry("unchanged.txt", "/dav/unchanged.txt", false, 128L, 1000L, "\"etag-1\""));
        baseline.put("unchanged.txt", new BackgroundSyncWorker.BaselineEntry("unchanged.txt", "sha_v1", 128L, 1000L, "\"etag-1\"", 128L, 1000L));

        // 2. Same-size local edit (SHA-256 changed, remote unchanged) -> CONFLICT_KEEP_LOCAL (upload updated file)
        local.put("edited.txt", new BackgroundSyncWorker.LocalEntry("edited.txt", null, 128L, 2000L, "sha_v2"));
        remote.put("edited.txt", new BackgroundSyncWorker.RemoteEntry("edited.txt", "/dav/edited.txt", false, 128L, 1000L, "\"etag-1\""));
        baseline.put("edited.txt", new BackgroundSyncWorker.BaselineEntry("edited.txt", "sha_v1", 128L, 1000L, "\"etag-1\"", 128L, 1000L));

        // 3. Both sides modified -> conflict preserved with keep_both
        local.put("conflict.txt", new BackgroundSyncWorker.LocalEntry("conflict.txt", null, 200L, 3000L, "sha_local"));
        remote.put("conflict.txt", new BackgroundSyncWorker.RemoteEntry("conflict.txt", "/dav/conflict.txt", false, 210L, 3100L, "\"etag-2\""));
        baseline.put("conflict.txt", new BackgroundSyncWorker.BaselineEntry("conflict.txt", "sha_base", 190L, 1000L, "\"etag-1\"", 190L, 1000L));

        // 4. New local and new remote files
        local.put("new_local.txt", new BackgroundSyncWorker.LocalEntry("new_local.txt", null, 50L, 4000L, "sha_new"));
        remote.put("new_remote.txt", new BackgroundSyncWorker.RemoteEntry("new_remote.txt", "/dav/new_remote.txt", false, 60L, 4000L, "\"etag-new\""));

        List<BackgroundSyncWorker.SyncPlanItem> plan = BackgroundSyncWorker.buildSyncPlan(
            local, remote, baseline, "two_way", "keep_both"
        );
        java.util.Map<String, BackgroundSyncWorker.SyncActionType> byName = new java.util.HashMap<>();
        for (BackgroundSyncWorker.SyncPlanItem item : plan) {
            byName.put(item.name, item.action);
        }

        assertEquals(BackgroundSyncWorker.SyncActionType.SKIP, byName.get("unchanged.txt"));
        assertEquals(BackgroundSyncWorker.SyncActionType.CONFLICT_KEEP_LOCAL, byName.get("edited.txt"));
        assertEquals(BackgroundSyncWorker.SyncActionType.CONFLICT_KEEP_BOTH, byName.get("conflict.txt"));
        assertEquals(BackgroundSyncWorker.SyncActionType.UPLOAD, byName.get("new_local.txt"));
        assertEquals(BackgroundSyncWorker.SyncActionType.DOWNLOAD, byName.get("new_remote.txt"));
    }

    @Test
    public void testPropfindXmlParserRejectsMalformedEmptyXxeAndIncompleteResponses() {
        String base = "https://dav.example.com/dav/sync/";

        // Empty body must fail closed
        assertFalse(BackgroundSyncWorker.parseWebDavMultistatusXml(new byte[0], base).ok);

        // Malformed XML must fail closed
        assertFalse(BackgroundSyncWorker.parseWebDavMultistatusXml("<d:multistatus><broken".getBytes(), base).ok);

        // XXE / DOCTYPE declaration must fail closed
        String xxe = "<?xml version=\"1.0\"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM \"file:///etc/passwd\">]><d:multistatus xmlns:d=\"DAV:\"><d:response><d:href>/dav/sync/</d:href></d:response></d:multistatus>";
        assertFalse(BackgroundSyncWorker.parseWebDavMultistatusXml(xxe.getBytes(), base).ok);

        // Non-OK response status (incomplete listing) must abort without treating as empty folder
        String incomplete = "<?xml version=\"1.0\"?><d:multistatus xmlns:d=\"DAV:\"><d:response><d:href>/dav/sync/</d:href><d:status>HTTP/1.1 500 Internal Server Error</d:status></d:response></d:multistatus>";
        BackgroundSyncWorker.PropfindParseResult incompleteRes = BackgroundSyncWorker.parseWebDavMultistatusXml(incomplete.getBytes(), base);
        assertFalse(incompleteRes.ok);
        assertEquals(BackgroundSyncWorker.ERROR_REMOTE_LISTING_INVALID, incompleteRes.errorCode);

        // Valid multistatus parses child file accurately
        String valid = "<?xml version=\"1.0\"?><d:multistatus xmlns:d=\"DAV:\">"
            + "<d:response><d:href>/dav/sync/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>"
            + "<d:response><d:href>/dav/sync/report.pdf</d:href><d:propstat><d:prop><d:getcontentlength>4096</d:getcontentlength><d:getetag>\"abc123\"</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>"
            + "</d:multistatus>";
        BackgroundSyncWorker.PropfindParseResult validRes = BackgroundSyncWorker.parseWebDavMultistatusXml(valid.getBytes(), base);
        assertTrue(validRes.ok);
        assertEquals(1, validRes.entries.size());
        assertEquals("report.pdf", validRes.entries.get(0).name);
        assertEquals(4096L, validRes.entries.get(0).size);
        assertEquals("\"abc123\"", validRes.entries.get(0).etag);
    }

    @Test
    public void testSyncWorkSchedulerConstraintsConfiguration() {
        androidx.work.Constraints strict = SyncWorkScheduler.buildConstraints(true, true, true);
        assertEquals(androidx.work.NetworkType.UNMETERED, strict.getRequiredNetworkType());
        assertTrue(strict.requiresBatteryNotLow());
        assertTrue(strict.requiresCharging());

        androidx.work.Constraints relaxed = SyncWorkScheduler.buildConstraints(false, false, false);
        assertEquals(androidx.work.NetworkType.CONNECTED, relaxed.getRequiredNetworkType());
        assertFalse(relaxed.requiresBatteryNotLow());
        assertFalse(relaxed.requiresCharging());
    }
}
