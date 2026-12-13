package com.nexus.filemanager;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.InvalidKeyException;
import java.security.KeyStore;
import java.security.UnrecoverableKeyException;
import java.util.regex.Pattern;
import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

/**
 * Hardware-backed Android Keystore credential vault for cloud provider secrets (e.g. WebDAV).
 *
 * Security invariants:
 * - AES-256-GCM authenticated encryption via AndroidKeyStore with randomized unique IV per write.
 * - Additional Authenticated Data (AAD) cryptographically binds every ciphertext to
 *   (providerId, accountId), preventing cross-account blob swapping.
 * - Only encrypted ciphertext + IV + non-secret metadata are persisted in app-private
 *   MODE_PRIVATE SharedPreferences. Plaintext secrets are never written to disk or logs.
 * - Handles Keystore invalidation / device credential changes by returning REAUTH_REQUIRED
 *   without silently replacing or regenerating credentials.
 */
public final class SecureCredentialStore {

    private static final String ANDROID_KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS_STANDARD = "zmanager_cloud_cred_master_v1";
    private static final String KEY_ALIAS_DEVICE_AUTH = "zmanager_cloud_cred_vault_auth_v1";
    private static final String PREFS_NAME = "zmanager_secure_creds_v1";
    private static final String CIPHER_TRANSFORM = "AES/GCM/NoPadding";
    private static final int GCM_TAG_BITS = 128;
    private static final int MAX_SECRET_BYTES = 16 * 1024;

    private static final Pattern SAFE_PROVIDER_PATTERN = Pattern.compile("^[a-z0-9_]{2,40}$");
    private static final Pattern SAFE_ACCOUNT_PATTERN = Pattern.compile("^[a-zA-Z0-9_.:-]{1,128}$");

    public static final String ERR_INVALID_ARGUMENT = "INVALID_ARGUMENT";
    public static final String ERR_NOT_FOUND = "NOT_FOUND";
    public static final String ERR_REAUTH_REQUIRED = "REAUTH_REQUIRED";
    public static final String ERR_KEYSTORE_UNAVAILABLE = "KEYSTORE_UNAVAILABLE";
    public static final String ERR_DEVICE_AUTH_UNAVAILABLE = "DEVICE_AUTH_UNAVAILABLE";

    private final Context appContext;

    public SecureCredentialStore(Context context) {
        this.appContext = context.getApplicationContext();
    }

    public JSONObject saveCredential(
        String providerId,
        String accountId,
        String secretPayload,
        boolean requireDeviceAuth
    ) {
        String validationErr = validateIdentity(providerId, accountId);
        if (validationErr != null) {
            return errorResult(ERR_INVALID_ARGUMENT, validationErr);
        }
        if (secretPayload == null || secretPayload.isEmpty()) {
            return errorResult(ERR_INVALID_ARGUMENT, "Credential payload cannot be empty.");
        }
        byte[] plaintext = secretPayload.getBytes(StandardCharsets.UTF_8);
        if (plaintext.length > MAX_SECRET_BYTES) {
            return errorResult(ERR_INVALID_ARGUMENT, "Credential payload exceeds maximum allowed size.");
        }

        if (requireDeviceAuth && !isDeviceSecure()) {
            return errorResult(
                ERR_DEVICE_AUTH_UNAVAILABLE,
                "Device screen lock authentication is not configured on this Android device."
            );
        }

        String alias = requireDeviceAuth ? KEY_ALIAS_DEVICE_AUTH : KEY_ALIAS_STANDARD;
        try {
            SecretKey key = getOrCreateSecretKey(alias, requireDeviceAuth);
            Cipher cipher = Cipher.getInstance(CIPHER_TRANSFORM);
            cipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] aad = buildAad(providerId, accountId);
            cipher.updateAAD(aad);
            byte[] ciphertext = cipher.doFinal(plaintext);
            byte[] iv = cipher.getIV();
            if (iv == null || iv.length != 12) {
                return errorResult(ERR_KEYSTORE_UNAVAILABLE, "Unexpected encryption nonce length.");
            }

            JSONObject record = new JSONObject();
            record.put("v", 1);
            record.put("providerId", providerId);
            record.put("accountId", accountId);
            record.put("keyAlias", alias);
            record.put("requireDeviceAuth", requireDeviceAuth);
            record.put("iv", Base64.encodeToString(iv, Base64.NO_WRAP));
            record.put("ct", Base64.encodeToString(ciphertext, Base64.NO_WRAP));
            record.put("updatedAt", System.currentTimeMillis());

            SharedPreferences prefs = getPrefs();
            boolean committed = prefs.edit().putString(storageKey(providerId, accountId), record.toString()).commit();
            if (!committed) {
                return errorResult(ERR_KEYSTORE_UNAVAILABLE, "Unable to persist encrypted credential.");
            }

            JSONObject ok = new JSONObject();
            ok.put("ok", true);
            ok.put("persisted", true);
            ok.put("storage", "android_keystore_aes256_gcm");
            ok.put("requireDeviceAuth", requireDeviceAuth);
            return ok;
        } catch (KeyPermanentlyInvalidatedException e) {
            return errorResult(
                ERR_REAUTH_REQUIRED,
                "Android Keystore key was permanently invalidated. Re-authenticate the account to re-encrypt credentials."
            );
        } catch (InvalidKeyException | UnrecoverableKeyException e) {
            return errorResult(
                ERR_REAUTH_REQUIRED,
                "Android Keystore key was invalidated. Re-authenticate the account to re-encrypt credentials."
            );
        } catch (Exception e) {
            return errorResult(ERR_KEYSTORE_UNAVAILABLE, "Unable to encrypt credential with Android Keystore.");
        } finally {
            java.util.Arrays.fill(plaintext, (byte) 0);
        }
    }

    public JSONObject getCredential(String providerId, String accountId) {
        String validationErr = validateIdentity(providerId, accountId);
        if (validationErr != null) {
            return errorResult(ERR_INVALID_ARGUMENT, validationErr);
        }
        SharedPreferences prefs = getPrefs();
        String raw = prefs.getString(storageKey(providerId, accountId), null);
        if (raw == null || raw.isEmpty()) {
            return errorResult(ERR_NOT_FOUND, "No stored credentials found for this account.");
        }

        byte[] decrypted = null;
        try {
            JSONObject record = new JSONObject(raw);
            String storedProvider = record.optString("providerId", "");
            String storedAccount = record.optString("accountId", "");
            if (!providerId.equals(storedProvider) || !accountId.equals(storedAccount)) {
                return errorResult(
                    ERR_REAUTH_REQUIRED,
                    "Credential identity mismatch detected. Re-authenticate this account."
                );
            }

            String alias = record.optString("keyAlias", KEY_ALIAS_STANDARD);
            String ivB64 = record.optString("iv", "");
            String ctB64 = record.optString("ct", "");
            if (ivB64.isEmpty() || ctB64.isEmpty()) {
                return errorResult(
                    ERR_REAUTH_REQUIRED,
                    "Stored credential metadata is incomplete. Re-authenticate this account."
                );
            }

            SecretKey key = getExistingSecretKey(alias);
            if (key == null) {
                return errorResult(
                    ERR_REAUTH_REQUIRED,
                    "Android Keystore key is no longer available. Re-authenticate this account."
                );
            }

            byte[] iv = Base64.decode(ivB64, Base64.NO_WRAP);
            byte[] ciphertext = Base64.decode(ctB64, Base64.NO_WRAP);

            Cipher cipher = Cipher.getInstance(CIPHER_TRANSFORM);
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(GCM_TAG_BITS, iv));
            cipher.updateAAD(buildAad(providerId, accountId));
            decrypted = cipher.doFinal(ciphertext);

            JSONObject ok = new JSONObject();
            ok.put("ok", true);
            ok.put("secret", new String(decrypted, StandardCharsets.UTF_8));
            ok.put("storage", "android_keystore_aes256_gcm");
            ok.put("updatedAt", record.optLong("updatedAt", 0L));
            return ok;
        } catch (KeyPermanentlyInvalidatedException e) {
            return errorResult(
                ERR_REAUTH_REQUIRED,
                "Stored credentials could not be decrypted because the Android Keystore key was permanently invalidated. Please re-authenticate."
            );
        } catch (AEADBadTagException | InvalidKeyException | UnrecoverableKeyException e) {
            return errorResult(
                ERR_REAUTH_REQUIRED,
                "Stored credentials could not be decrypted (Keystore invalidated or device credentials changed). Please re-authenticate."
            );
        } catch (Exception e) {
            return errorResult(
                ERR_REAUTH_REQUIRED,
                "Stored credentials are unreadable and require re-authentication."
            );
        } finally {
            if (decrypted != null) {
                java.util.Arrays.fill(decrypted, (byte) 0);
            }
        }
    }

    public JSONObject hasCredential(String providerId, String accountId) {
        String validationErr = validateIdentity(providerId, accountId);
        if (validationErr != null) {
            return errorResult(ERR_INVALID_ARGUMENT, validationErr);
        }
        boolean exists = getPrefs().contains(storageKey(providerId, accountId));
        try {
            JSONObject ok = new JSONObject();
            ok.put("ok", true);
            ok.put("hasCredential", exists);
            return ok;
        } catch (Exception e) {
            return errorResult(ERR_KEYSTORE_UNAVAILABLE, "Unable to inspect credential status.");
        }
    }

    public JSONObject deleteCredential(String providerId, String accountId) {
        String validationErr = validateIdentity(providerId, accountId);
        if (validationErr != null) {
            return errorResult(ERR_INVALID_ARGUMENT, validationErr);
        }
        String key = storageKey(providerId, accountId);
        boolean existed = getPrefs().contains(key);
        getPrefs().edit().remove(key).commit();
        try {
            JSONObject ok = new JSONObject();
            ok.put("ok", true);
            ok.put("deleted", existed);
            return ok;
        } catch (Exception e) {
            return errorResult(ERR_KEYSTORE_UNAVAILABLE, "Unable to delete credential.");
        }
    }

    public JSONObject clearAllCredentials() {
        getPrefs().edit().clear().commit();
        try {
            JSONObject ok = new JSONObject();
            ok.put("ok", true);
            return ok;
        } catch (Exception e) {
            return errorResult(ERR_KEYSTORE_UNAVAILABLE, "Unable to clear credentials.");
        }
    }

    private SharedPreferences getPrefs() {
        return appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private boolean isDeviceSecure() {
        try {
            KeyguardManager km = (KeyguardManager) appContext.getSystemService(Context.KEYGUARD_SERVICE);
            return km != null && km.isDeviceSecure();
        } catch (Exception e) {
            return false;
        }
    }

    private SecretKey getExistingSecretKey(String alias) throws Exception {
        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);
        if (!ks.containsAlias(alias)) {
            return null;
        }
        KeyStore.Entry entry = ks.getEntry(alias, null);
        if (entry instanceof KeyStore.SecretKeyEntry) {
            return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
        }
        return null;
    }

    private SecretKey getOrCreateSecretKey(String alias, boolean requireDeviceAuth) throws Exception {
        SecretKey existing = getExistingSecretKey(alias);
        if (existing != null) {
            return existing;
        }
        KeyGenerator keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE);
        KeyGenParameterSpec.Builder builder = new KeyGenParameterSpec.Builder(
            alias,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setKeySize(256)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true);

        if (requireDeviceAuth) {
            builder.setUserAuthenticationRequired(true);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                builder.setUserAuthenticationParameters(
                    60,
                    KeyProperties.AUTH_DEVICE_CREDENTIAL | KeyProperties.AUTH_BIOMETRIC_STRONG
                );
            } else {
                //noinspection deprecation
                builder.setUserAuthenticationValidityDurationSeconds(60);
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                builder.setInvalidatedByBiometricEnrollment(true);
            }
        }

        keyGenerator.init(builder.build());
        return keyGenerator.generateKey();
    }

    private static byte[] buildAad(String providerId, String accountId) {
        return ("zmanager:cred:v1:" + providerId + ":" + accountId).getBytes(StandardCharsets.UTF_8);
    }

    private static String storageKey(String providerId, String accountId) {
        return "cred:" + providerId + ":" + accountId;
    }

    private static String validateIdentity(String providerId, String accountId) {
        if (providerId == null || !SAFE_PROVIDER_PATTERN.matcher(providerId).matches()) {
            return "Invalid cloud provider identifier.";
        }
        if ("cloud_sandbox".equals(providerId)) {
            return "Obsolete sandbox provider is not allowed.";
        }
        if (accountId == null || !SAFE_ACCOUNT_PATTERN.matcher(accountId).matches()) {
            return "Invalid cloud account identifier.";
        }
        return null;
    }

    private static JSONObject errorResult(String errorCode, String message) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("ok", false);
            obj.put("errorCode", errorCode);
            obj.put("error", message);
        } catch (Exception ignored) {}
        return obj;
    }
}
