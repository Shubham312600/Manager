package com.nexus.filemanager;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.security.keystore.KeyProperties;
import androidx.biometric.BiometricManager;
import java.security.KeyStore;
import org.json.JSONObject;

/**
 * Inspects Android device lock-screen, Jetpack Biometric enrollment/hardware capability, and
 * AndroidKeyStore availability for Secure Vault hardening without faking biometric enrollment
 * or silently falling back to plaintext storage.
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

            String biometricStatus = "unsupported";
            boolean biometricEnrolled = false;
            boolean deviceCredentialSupported = deviceSecure;
            if (context != null) {
                try {
                    BiometricManager bm = BiometricManager.from(context);
                    int strongResult = bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG);
                    biometricStatus = classifyBiometricResult(strongResult);
                    biometricEnrolled = strongResult == BiometricManager.BIOMETRIC_SUCCESS;
                    if (biometricEnrolled || strongResult == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED) {
                        biometricHardware = true;
                    }
                    // Official AndroidX guidance: BIOMETRIC_STRONG | DEVICE_CREDENTIAL is supported on API 30+.
                    // On API 23-29, fall back to KeyguardManager.isDeviceSecure().
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        int combined = bm.canAuthenticate(
                            BiometricManager.Authenticators.BIOMETRIC_STRONG
                                | BiometricManager.Authenticators.DEVICE_CREDENTIAL
                        );
                        deviceCredentialSupported = combined == BiometricManager.BIOMETRIC_SUCCESS;
                    }
                } catch (Exception ignored) {
                    biometricStatus = biometricHardware ? "hw_unavailable" : "no_hardware";
                }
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
            out.put("deviceCredentialSupported", deviceCredentialSupported);
            out.put("biometricLibraryAvailable", true);
            out.put("biometricHardwarePresent", biometricHardware);
            out.put("biometricEnrolled", biometricEnrolled);
            out.put("biometricStatus", biometricStatus);
            out.put("androidKeystoreAvailable", keystoreAvailable);
            out.put("vaultDeviceKeyPresent", vaultKeyPresent);
            out.put("cipherAlgorithm", KeyProperties.KEY_ALGORITHM_AES + "-256-GCM");
            out.put(
                "summary",
                buildHonestSummary(deviceSecure, biometricHardware, biometricEnrolled, keystoreAvailable)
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

    static String classifyBiometricResult(int result) {
        switch (result) {
            case BiometricManager.BIOMETRIC_SUCCESS:
                return "available";
            case BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED:
                return "none_enrolled";
            case BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE:
                return "no_hardware";
            case BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE:
                return "hw_unavailable";
            case BiometricManager.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED:
                return "security_update_required";
            case BiometricManager.BIOMETRIC_ERROR_UNSUPPORTED:
            default:
                return "unsupported";
        }
    }

    static String buildHonestSummary(
        boolean deviceSecure,
        boolean biometricHardware,
        boolean keystoreAvailable
    ) {
        return buildHonestSummary(deviceSecure, biometricHardware, biometricHardware && deviceSecure, keystoreAvailable);
    }

    static String buildHonestSummary(
        boolean deviceSecure,
        boolean biometricHardware,
        boolean biometricEnrolled,
        boolean keystoreAvailable
    ) {
        if (!keystoreAvailable) {
            return "AndroidKeyStore unavailable in this runtime; Secure Vault relies strictly on user-supplied AES-256-GCM passphrases.";
        }
        if (deviceSecure && biometricHardware && biometricEnrolled) {
            return "Device lock screen, enrolled strong biometric hardware, and AndroidKeyStore are available. Vault payloads remain independently encrypted with AES-256-GCM + passphrase.";
        }
        if (deviceSecure && biometricHardware) {
            return "Device lock screen and biometric hardware are present, but no strong biometrics are enrolled in Android Settings. Vault payloads remain encrypted with AES-256-GCM + passphrase.";
        }
        if (deviceSecure) {
            return "Device lock screen and AndroidKeyStore are available (no biometric sensor reported). Vault payloads remain encrypted with AES-256-GCM + passphrase.";
        }
        return "No device lock screen is configured; biometric/Keystore unlock is unavailable until a screen lock is set. Vault still enforces AES-256-GCM passphrase encryption.";
    }
}
