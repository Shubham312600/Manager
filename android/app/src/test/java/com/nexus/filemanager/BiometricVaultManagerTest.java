package com.nexus.filemanager;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import androidx.biometric.BiometricManager;
import org.junit.Test;

public class BiometricVaultManagerTest {
    @Test
    public void buildHonestSummary_reportsFullHardwareWhenAvailable() {
        String s = BiometricVaultManager.buildHonestSummary(true, true, true);
        assertTrue(s.contains("AndroidKeyStore"));
        assertTrue(s.contains("biometric hardware"));
        assertTrue(s.contains("AES-256-GCM"));
    }

    @Test
    public void buildHonestSummary_distinguishesUnenrolledBiometricHardware() {
        String s = BiometricVaultManager.buildHonestSummary(true, true, false, true);
        assertTrue(s.contains("no strong biometrics are enrolled"));
        assertTrue(s.contains("AES-256-GCM"));
    }

    @Test
    public void buildHonestSummary_warnsWhenNoScreenLockConfigured() {
        String s = BiometricVaultManager.buildHonestSummary(false, true, true);
        assertTrue(s.contains("No device lock screen"));
        assertTrue(s.contains("AES-256-GCM"));
    }

    @Test
    public void buildHonestSummary_handlesMissingKeystoreHonestly() {
        String s = BiometricVaultManager.buildHonestSummary(false, false, false);
        assertTrue(s.contains("AndroidKeyStore unavailable"));
    }

    @Test
    public void classifyBiometricResult_mapsJetpackConstantsAccurately() {
        assertEquals("available", BiometricVaultManager.classifyBiometricResult(BiometricManager.BIOMETRIC_SUCCESS));
        assertEquals("none_enrolled", BiometricVaultManager.classifyBiometricResult(BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED));
        assertEquals("no_hardware", BiometricVaultManager.classifyBiometricResult(BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE));
        assertEquals("hw_unavailable", BiometricVaultManager.classifyBiometricResult(BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE));
        assertEquals("security_update_required", BiometricVaultManager.classifyBiometricResult(BiometricManager.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED));
        assertEquals("unsupported", BiometricVaultManager.classifyBiometricResult(BiometricManager.BIOMETRIC_ERROR_UNSUPPORTED));
    }
}
