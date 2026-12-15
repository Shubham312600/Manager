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
}
