package com.nexus.filemanager;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * JVM unit tests for SafStorageManager validation, pagination bounds,
 * temp transfer naming, and byte/SHA-256 integrity verification helpers.
 */
public class SafStorageManagerTest {

    @Test
    public void validatesSafDocumentIdsAndEntryNamesStrictly() {
        assertTrue(SafStorageManager.isValidSafDocumentId("primary:Download/report.pdf"));
        assertTrue(SafStorageManager.isValidSafDocumentId("1A2B-3C4D:DCIM/Camera"));
        assertFalse(SafStorageManager.isValidSafDocumentId(null));
        assertFalse(SafStorageManager.isValidSafDocumentId(""));
        assertFalse(SafStorageManager.isValidSafDocumentId("../etc/passwd"));
        assertFalse(SafStorageManager.isValidSafDocumentId("foo\0bar"));

        assertTrue(SafStorageManager.isValidEntryName("Backup_2026.7z"));
        assertFalse(SafStorageManager.isValidEntryName(".."));
        assertFalse(SafStorageManager.isValidEntryName("."));
        assertFalse(SafStorageManager.isValidEntryName("a/b.txt"));
        assertFalse(SafStorageManager.isValidEntryName("a\\b.txt"));
    }

    @Test
    public void clampsPaginationBoundsAndGeneratesSafeTempNames() {
        assertEquals(SafStorageManager.DEFAULT_PAGE_LIMIT, SafStorageManager.clampPageLimit(0));
        assertEquals(SafStorageManager.DEFAULT_PAGE_LIMIT, SafStorageManager.clampPageLimit(-5));
        assertEquals(SafStorageManager.MAX_PAGE_LIMIT, SafStorageManager.clampPageLimit(99999));
        assertEquals(250, SafStorageManager.clampPageLimit(250));
        assertEquals(0, SafStorageManager.clampPageOffset(-10));
        assertEquals(50, SafStorageManager.clampPageOffset(50));

        String tmp = SafStorageManager.buildTempTransferName("report:final/1.pdf");
        assertTrue(tmp.startsWith(".zm_tmp_"));
        assertFalse(tmp.contains("/"));
        assertFalse(tmp.contains(":"));
    }

    @Test
    public void verifiesByteCountAndSha256IntegrityAccurately() {
        assertTrue(SafStorageManager.verifyTransferIntegrity(1024L, 1024L, null, null));
        assertFalse(SafStorageManager.verifyTransferIntegrity(1024L, 1000L, null, null));
        assertTrue(SafStorageManager.verifyTransferIntegrity(512L, 512L, "ab12cd", "AB12CD"));
        assertFalse(SafStorageManager.verifyTransferIntegrity(512L, 512L, "ab12cd", "ff00aa"));
        assertTrue(SafStorageManager.verifyTransferIntegrity(0L, 0L, "e3b0c442", "e3b0c442"));
    }

    @Test
    public void encodesHexLowercaseCorrectly() {
        assertEquals("000fff", SafStorageManager.bytesToHex(new byte[]{0x00, 0x0f, (byte) 0xff}));
        assertEquals("", SafStorageManager.bytesToHex(new byte[0]));
    }

    @Test
    public void resolvesNonOverwritingLocalFilesWithoutSilentOverwrite() throws Exception {
        java.io.File tempDir = java.nio.file.Files.createTempDirectory("zmanager_saf_test").toFile();
        try {
            java.io.File desired = new java.io.File(tempDir, "report.pdf");
            assertEquals(desired, SafStorageManager.resolveNonOverwritingLocalFile(desired));
            assertTrue(desired.createNewFile());

            java.io.File first = SafStorageManager.resolveNonOverwritingLocalFile(desired);
            assertEquals("report (1).pdf", first.getName());
            assertTrue(first.createNewFile());

            java.io.File second = SafStorageManager.resolveNonOverwritingLocalFile(desired);
            assertEquals("report (2).pdf", second.getName());
        } finally {
            java.io.File[] files = tempDir.listFiles();
            if (files != null) {
                for (java.io.File f : files) f.delete();
            }
            tempDir.delete();
        }
    }

    @Test
    public void normalizesDocumentFileDisplayNamesSafely() {
        assertEquals("SD Card", SafStorageManager.normalizeDocumentFileDisplayName("  SD Card\n", "Fallback"));
        assertEquals("Fallback", SafStorageManager.normalizeDocumentFileDisplayName("..", "Fallback"));
        assertEquals("Fallback", SafStorageManager.normalizeDocumentFileDisplayName("   ", "Fallback"));
        assertEquals("External Storage", SafStorageManager.normalizeDocumentFileDisplayName(null, null));
    }
}
