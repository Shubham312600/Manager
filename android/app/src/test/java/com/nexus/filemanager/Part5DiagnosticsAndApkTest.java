package com.nexus.filemanager;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.List;
import org.junit.Test;

/**
 * JVM unit tests for Part 5 native Android helpers (DeviceDiagnosticsManager & ApkInspector).
 */
public class Part5DiagnosticsAndApkTest {
    @Test
    public void compatibilityEvaluationFlagsHigherMinSdk() {
        List<String> warnings = DeviceDiagnosticsManager.evaluateApkCompatibilityWarnings(
            30,
            new String[] { "arm64-v8a", "armeabi-v7a" },
            34,
            new String[] { "arm64-v8a" }
        );
        assertFalse(warnings.isEmpty());
        assertEquals(1, warnings.size());
        assertTrue(warnings.get(0).contains("API 34"));
    }

    @Test
    public void compatibilityEvaluationFlagsAbiMismatch() {
        List<String> warnings = DeviceDiagnosticsManager.evaluateApkCompatibilityWarnings(
            34,
            new String[] { "arm64-v8a" },
            23,
            new String[] { "x86_64" }
        );
        assertFalse(warnings.isEmpty());
        assertEquals(1, warnings.size());
        assertTrue(warnings.get(0).contains("ABI"));
    }

    @Test
    public void compatibilityEvaluationPassesMatchingSdkAndAbi() {
        List<String> warnings = DeviceDiagnosticsManager.evaluateApkCompatibilityWarnings(
            34,
            new String[] { "arm64-v8a", "armeabi-v7a" },
            23,
            new String[] { "arm64-v8a" }
        );
        assertTrue(warnings.isEmpty());
    }

    @Test
    public void privacyNoteExplicitlyExcludesSensitiveIdentifiers() {
        String note = DeviceDiagnosticsManager.PRIVACY_NOTE.toLowerCase();
        assertTrue(note.contains("imei"));
        assertTrue(note.contains("serial"));
        assertTrue(note.contains("advertising"));
    }

    @Test
    public void launchSystemApkInstallerRejectsNullUri() {
        String errCode = ApkInspector.validateInstallerLaunchArgs(null, null);
        assertEquals("INVALID_URI", errCode);
    }
}
