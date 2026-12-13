package com.nexus.filemanager;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.security.keystore.KeyProperties;
import java.security.KeyStore;
import org.json.JSONObject;

/**
 * Inspects Android device lock-screen, biometric hardware capability, and AndroidKeyStore
 * availability for Secure Vault hardening without faking biometric enrollment or silently
 * falling back to plaintext storage.
 */
public final class BiometricVaultManager {
    static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    static final String VAULT_MASTER_ALIAS = "zmanager_vault_device_guard_v1";

    private BiometricVaultManager() {}

    public static JSONObject getDeviceSecurityStatus(Context context) {
        JSONObject out = new JSONObject();
        try {
            boolean deviceSecure = false;
            boolean keyguardSupported = false;
            if (context != null) {
                KeyguardManager km = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
                if (km != null) {
                    keyguardSupported = true;
                    deviceSecure = km.isDeviceSecure();
                }
            }

            boolean biometricHardware = false;
            if (context != null && context.getPackageManager() != null) {
                PackageManager pm = context.getPackageManager();
                biometricHardware =
                    pm.hasSystemFeature(PackageManager.FEATURE_FINGERPRINT)
                        || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                            && (pm.hasSystemFeature(PackageManager.FEATURE_FACE)
                                || pm.hasSystemFeature(PackageManager.FEATURE_IRIS)));
            }

            boolean keystoreAvailable = false;
            boolean vaultKeyPresent = false;
            try {
                KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
                ks.load(null);
                keystoreAvailable = true;
                vaultKeyPresent = ks.containsAlias(VAULT_MASTER_ALIAS);
            } catch (Exception ignored) {
                keystoreAvailable = false;
            }

            out.put("ok", true);
            out.put("platform", "android");
            out.put("sdkInt", Build.VERSION.SDK_INT);
            out.put("keyguardSupported", keyguardSupported);
            out.put("deviceScreenLockEnabled", deviceSecure);
            out.put("biometricHardwarePresent", biometricHardware);
            out.put("androidKeystoreAvailable", keystoreAvailable);
            out.put("vaultDeviceKeyPresent", vaultKeyPresent);
            out.put("cipherAlgorithm", KeyProperties.KEY_ALGORITHM_AES + "-256-GCM");
            out.put(
                "summary",
                buildHonestSummary(deviceSecure, biometricHardware, keystoreAvailable)
            );
            return out;
        } catch (Exception e) {
            try {
                out.put("ok", false);
                out.put("error", "Unable to inspect Android device security state.");
            } catch (Exception ignored) {}
            return out;
        }
    }

    static String buildHonestSummary(
        boolean deviceSecure,
        boolean biometricHardware,
        boolean keystoreAvailable
    ) {
        if (!keystoreAvailable) {
            return "AndroidKeyStore unavailable in this runtime; Secure Vault relies strictly on user-supplied AES-256-GCM passphrases.";
        }
        if (deviceSecure && biometricHardware) {
            return "Device lock screen, biometric hardware, and AndroidKeyStore are available. Vault payloads remain independently encrypted with AES-256-GCM + passphrase.";
        }
        if (deviceSecure) {
            return "Device lock screen and AndroidKeyStore are available (no biometric sensor reported). Vault payloads remain encrypted with AES-256-GCM + passphrase.";
        }
        return "No device lock screen is configured; biometric/Keystore unlock is unavailable until a screen lock is set. Vault still enforces AES-256-GCM passphrase encryption.";
    }
}
