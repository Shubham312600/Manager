package com.nexus.filemanager;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.content.pm.ServiceInfo;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.security.MessageDigest;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Native Android APK archive inspector backed by PackageManager.getPackageArchiveInfo.
 * Reads package metadata, SDK targets, requested permissions, exported components,
 * ABI compatibility, and X.509 signing certificate fingerprints without executing the APK.
 */
public final class ApkInspector {
    private ApkInspector() {}

    @SuppressWarnings("deprecation")
    public static JSONObject inspectApkFile(Context context, File apkFile) {
        JSONObject result = new JSONObject();
        try {
            if (apkFile == null || !apkFile.exists() || !apkFile.isFile()) {
                result.put("ok", false);
                result.put("error", "APK file not found or outside approved storage roots.");
                return result;
            }

            PackageManager pm = context.getPackageManager();
            int flags = PackageManager.GET_PERMISSIONS
                | PackageManager.GET_ACTIVITIES
                | PackageManager.GET_SERVICES
                | PackageManager.GET_RECEIVERS
                | PackageManager.GET_PROVIDERS;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                flags |= PackageManager.GET_SIGNING_CERTIFICATES;
            } else {
                flags |= PackageManager.GET_SIGNATURES;
            }

            PackageInfo pkgInfo = pm.getPackageArchiveInfo(apkFile.getAbsolutePath(), flags);
            if (pkgInfo == null) {
                result.put("ok", false);
                result.put("error", "Android PackageManager could not parse this APK file.");
                return result;
            }

            ApplicationInfo appInfo = pkgInfo.applicationInfo;
            if (appInfo != null) {
                appInfo.sourceDir = apkFile.getAbsolutePath();
                appInfo.publicSourceDir = apkFile.getAbsolutePath();
            }

            result.put("ok", true);
            result.put("fileName", apkFile.getName());
            result.put("fileSize", apkFile.length());
            result.put("packageName", pkgInfo.packageName != null ? pkgInfo.packageName : "");
            result.put("versionName", pkgInfo.versionName != null ? pkgInfo.versionName : "");
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? pkgInfo.getLongVersionCode()
                : pkgInfo.versionCode;
            result.put("versionCode", versionCode);

            int minSdk = 0;
            if (appInfo != null) {
                CharSequence label = pm.getApplicationLabel(appInfo);
                result.put("appLabel", label != null ? label.toString() : pkgInfo.packageName);
                result.put("targetSdkVersion", appInfo.targetSdkVersion);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    minSdk = appInfo.minSdkVersion;
                    result.put("minSdkVersion", minSdk);
                }
                result.put("debuggable", (appInfo.flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
            }

            String[] apkAbis = extractApkAbis(apkFile);
            JSONArray abisArr = new JSONArray();
            for (String abi : apkAbis) {
                abisArr.put(abi);
            }
            result.put("nativeAbis", abisArr);
            result.put(
                "deviceCompatibility",
                DeviceDiagnosticsManager.evaluateApkCompatibility(
                    Build.VERSION.SDK_INT,
                    Build.SUPPORTED_ABIS,
                    minSdk,
                    apkAbis
                )
            );

            JSONArray permsArr = new JSONArray();
            if (pkgInfo.requestedPermissions != null) {
                for (String perm : pkgInfo.requestedPermissions) {
                    if (perm != null) permsArr.put(perm);
                }
            }
            result.put("permissions", permsArr);

            JSONArray componentsArr = new JSONArray();
            if (pkgInfo.activities != null) {
                for (ActivityInfo info : pkgInfo.activities) {
                    componentsArr.put(componentJson("activity", info.name, info.exported, info.permission));
                }
            }
            if (pkgInfo.services != null) {
                for (ServiceInfo info : pkgInfo.services) {
                    componentsArr.put(componentJson("service", info.name, info.exported, info.permission));
                }
            }
            if (pkgInfo.receivers != null) {
                for (ActivityInfo info : pkgInfo.receivers) {
                    componentsArr.put(componentJson("receiver", info.name, info.exported, info.permission));
                }
            }
            if (pkgInfo.providers != null) {
                for (ProviderInfo info : pkgInfo.providers) {
                    componentsArr.put(componentJson("provider", info.name, info.exported, info.readPermission));
                }
            }
            result.put("components", componentsArr);

            JSONArray certsArr = new JSONArray();
            Signature[] signatures = extractSignatures(pkgInfo);
            if (signatures != null) {
                CertificateFactory cf = CertificateFactory.getInstance("X.509");
                for (Signature sig : signatures) {
                    if (sig == null) continue;
                    byte[] raw = sig.toByteArray();
                    JSONObject certObj = new JSONObject();
                    certObj.put("sha256", digestHex("SHA-256", raw));
                    certObj.put("sha1", digestHex("SHA-1", raw));
                    try (ByteArrayInputStream bais = new ByteArrayInputStream(raw)) {
                        X509Certificate cert = (X509Certificate) cf.generateCertificate(bais);
                        certObj.put("subject", cert.getSubjectX500Principal().getName());
                        certObj.put("issuer", cert.getIssuerX500Principal().getName());
                        certObj.put("validFrom", cert.getNotBefore().toString());
                        certObj.put("validTo", cert.getNotAfter().toString());
                    } catch (Exception ignored) {}
                    certsArr.put(certObj);
                }
            }
            result.put("certificates", certsArr);
            boolean hasMultipleSigners = false;
            boolean hasPastSigningCerts = false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && pkgInfo.signingInfo != null) {
                hasMultipleSigners = pkgInfo.signingInfo.hasMultipleSigners();
                hasPastSigningCerts = pkgInfo.signingInfo.hasPastSigningCertificates();
            }
            result.put("hasMultipleSigners", hasMultipleSigners);
            result.put("hasPastSigningCertificates", hasPastSigningCerts);
            result.put("certificateExtracted", certsArr.length() > 0);
            result.put(
                "signatureVerificationNote",
                certsArr.length() > 0
                    ? "Signing certificates extracted and verified by Android PackageManager.getPackageArchiveInfo. System Package Installer enforces full signing trust on install."
                    : "No signing certificates returned by PackageManager for this APK (unsigned or invalid signature)."
            );
            return result;
        } catch (Exception e) {
            try {
                result.put("ok", false);
                result.put("errorCode", "APK_INSPECT_FAILED");
                result.put("error", "Unable to inspect APK archive.");
            } catch (Exception ignored) {}
            return result;
        }
    }

    /**
     * Pure deterministic validation helper for system APK installer handoff arguments.
     * Returns an error code string when invalid, or null when arguments are acceptable.
     */
    public static String validateInstallerLaunchArgs(Context context, Uri contentUri) {
        if (context == null || contentUri == null) {
            return "INVALID_URI";
        }
        return null;
    }

    /**
     * Launches Android's standard system APK installer confirmation screen.
     * Never attempts silent installation.
     */
    public static JSONObject launchSystemApkInstaller(Context context, Uri contentUri) {
        JSONObject result = new JSONObject();
        try {
            String validationError = validateInstallerLaunchArgs(context, contentUri);
            if (validationError != null) {
                result.put("ok", false);
                result.put("errorCode", validationError);
                result.put("error", "Valid scoped APK content URI is required.");
                return result;
            }
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(contentUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(installIntent);
            result.put("ok", true);
            result.put("note", "Handed off to Android system Package Installer for explicit user confirmation.");
            return result;
        } catch (Exception e) {
            try {
                result.put("ok", false);
                result.put("errorCode", "INSTALL_LAUNCH_FAILED");
                result.put("error", "Unable to open Android system APK installer.");
            } catch (Exception ignored) {}
            return result;
        }
    }

    private static String[] extractApkAbis(File apkFile) {
        Set<String> abis = new HashSet<>();
        try (ZipFile zf = new ZipFile(apkFile)) {
            Enumeration<? extends ZipEntry> entries = zf.entries();
            int count = 0;
            while (entries.hasMoreElements() && count < 10000) {
                count++;
                ZipEntry entry = entries.nextElement();
                String name = entry.getName();
                if (name != null && name.startsWith("lib/") && name.endsWith(".so")) {
                    String[] parts = name.split("/");
                    if (parts.length >= 3 && parts[1].length() > 0) {
                        abis.add(parts[1]);
                    }
                }
            }
        } catch (Exception ignored) {}
        List<String> list = new ArrayList<>(abis);
        return list.toArray(new String[0]);
    }

    @SuppressWarnings("deprecation")
    private static Signature[] extractSignatures(PackageInfo pkgInfo) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && pkgInfo.signingInfo != null) {
            SigningInfo info = pkgInfo.signingInfo;
            return info.hasMultipleSigners()
                ? info.getApkContentsSigners()
                : info.getSigningCertificateHistory();
        }
        return pkgInfo.signatures;
    }

    private static JSONObject componentJson(String type, String name, boolean exported, String permission) throws Exception {
        JSONObject obj = new JSONObject();
        obj.put("type", type);
        obj.put("name", name != null ? name : "");
        obj.put("exported", exported);
        if (permission != null) obj.put("permission", permission);
        return obj;
    }

    private static String digestHex(String algorithm, byte[] data) throws Exception {
        MessageDigest md = MessageDigest.getInstance(algorithm);
        byte[] digest = md.digest(data);
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < digest.length; i++) {
            if (i > 0) sb.append(':');
            sb.append(String.format("%02X", digest[i] & 0xff));
        }
        return sb.toString();
    }
}
