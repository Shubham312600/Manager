package com.nexus.filemanager;

import android.content.Context;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.content.pm.ServiceInfo;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.os.Build;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.security.MessageDigest;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Native Android APK archive inspector backed by PackageManager.getPackageArchiveInfo.
 * Reads package metadata, SDK targets, requested permissions, exported components,
 * and X.509 signing certificate fingerprints without executing or installing the APK.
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
            result.put("filePath", apkFile.getCanonicalPath());
            result.put("fileSize", apkFile.length());
            result.put("packageName", pkgInfo.packageName != null ? pkgInfo.packageName : "");
            result.put("versionName", pkgInfo.versionName != null ? pkgInfo.versionName : "");
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? pkgInfo.getLongVersionCode()
                : pkgInfo.versionCode;
            result.put("versionCode", versionCode);

            if (appInfo != null) {
                CharSequence label = pm.getApplicationLabel(appInfo);
                result.put("appLabel", label != null ? label.toString() : pkgInfo.packageName);
                result.put("targetSdkVersion", appInfo.targetSdkVersion);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    result.put("minSdkVersion", appInfo.minSdkVersion);
                }
                result.put("debuggable", (appInfo.flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
            }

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
            return result;
        } catch (Exception e) {
            try {
                result.put("ok", false);
                result.put("error", e.getMessage() != null ? e.getMessage() : "APK inspection failed.");
            } catch (Exception ignored) {}
            return result;
        }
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
