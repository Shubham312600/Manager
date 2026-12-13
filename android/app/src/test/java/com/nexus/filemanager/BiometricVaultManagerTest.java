package com.nexus.filemanager;

import static org.junit.Assert.assertTrue;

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
}
