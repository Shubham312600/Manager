package com.nexus.filemanager;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;
import androidx.core.content.FileProvider;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Safe Android Installed App Inspector & Manager.
 * Respects Android 11+ package visibility (<queries> ACTION_MAIN + CATEGORY_LAUNCHER),
 * never silently modifies or uninstalls packages, and routes system actions through standard intents.
 */
public final class InstalledAppsManager {
    private static final long MAX_SHARE_APK_BYTES = 150L * 1024L * 1024L;

    private static final java.util.regex.Pattern VALID_PACKAGE_NAME =
        java.util.regex.Pattern.compile("^[a-zA-Z][a-zA-Z0-9_]*(\\.[a-zA-Z][a-zA-Z0-9_]*)+$");

    private InstalledAppsManager() {}

    private static boolean isValidPackageName(String pkg) {
        return pkg != null && VALID_PACKAGE_NAME.matcher(pkg.trim()).matches();
    }

    @SuppressWarnings("deprecation")
    public static JSONObject listLaunchableApps(Context context, boolean includeSystem) {
        JSONObject result = new JSONObject();
        try {
            PackageManager pm = context.getPackageManager();
            Intent mainIntent = new Intent(Intent.ACTION_MAIN, null);
            mainIntent.addCategory(Intent.CATEGORY_LAUNCHER);

            List<ResolveInfo> resolved = pm.queryIntentActivities(mainIntent, 0);
            JSONArray apps = new JSONArray();
            Set<String> seenPackages = new HashSet<>();

            for (ResolveInfo info : resolved) {
                if (info.activityInfo == null) continue;
                String pkg = info.activityInfo.packageName;
                if (pkg == null || seenPackages.contains(pkg)) continue;
                seenPackages.add(pkg);

                try {
                    PackageInfo pkgInfo = pm.getPackageInfo(pkg, 0);
                    ApplicationInfo appInfo = pkgInfo.applicationInfo;
                    boolean isSystem = appInfo != null && (appInfo.flags & ApplicationInfo.FLAG_SYSTEM) != 0;
                    if (!includeSystem && isSystem) continue;

                    JSONObject item = new JSONObject();
                    item.put("packageName", pkg);
                    CharSequence label = info.loadLabel(pm);
                    item.put("label", label != null ? label.toString() : pkg);
                    item.put("versionName", pkgInfo.versionName != null ? pkgInfo.versionName : "");
                    long vCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                        ? pkgInfo.getLongVersionCode()
                        : pkgInfo.versionCode;
                    item.put("versionCode", vCode);
                    item.put("isSystem", isSystem);
                    item.put("firstInstallTime", pkgInfo.firstInstallTime);
                    item.put("lastUpdateTime", pkgInfo.lastUpdateTime);

                    long apkSize = 0L;
                    if (appInfo != null && appInfo.publicSourceDir != null) {
                        File apkFile = new File(appInfo.publicSourceDir);
                        if (apkFile.exists()) apkSize = apkFile.length();
                    }
                    item.put("apkSizeBytes", apkSize);

                    String iconB64 = drawableToBase64(info.loadIcon(pm));
                    if (iconB64 != null) item.put("iconBase64", iconB64);

                    apps.put(item);
                    if (apps.length() >= 250) break;
                } catch (Exception ignored) {
                    // Skip packages not visible to caller
                }
            }

            result.put("ok", true);
            result.put("count", apps.length());
            result.put("apps", apps);
            result.put("visibilityNote", "Lists launcher-visible apps permitted under Android 11+ package visibility.");
            return result;
        } catch (Exception e) {
            return err("Unable to list installed apps.");
        }
    }

    public static JSONObject launchApp(Context context, String packageName) {
        if (!isValidPackageName(packageName)) {
            return err("A valid Android package name is required.");
        }
        try {
            Intent launch = context.getPackageManager().getLaunchIntentForPackage(packageName.trim());
            if (launch == null) {
                return err("App does not expose a launchable activity.");
            }
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(launch);
            JSONObject ok = new JSONObject();
            ok.put("ok", true);
            return ok;
        } catch (Exception e) {
            return err("Unable to launch app.");
        }
    }

    public static JSONObject openAppSettings(Context context, String packageName) {
        if (!isValidPackageName(packageName)) {
            return err("A valid Android package name is required.");
        }
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.parse("package:" + packageName.trim()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            JSONObject ok = new JSONObject();
            ok.put("ok", true);
            return ok;
        } catch (Exception e) {
            return err("Unable to open Android App Info.");
        }
    }

    public static JSONObject shareInstalledApk(Context context, String packageName) {
        if (!isValidPackageName(packageName)) {
            return err("A valid Android package name is required.");
        }
        try {
            PackageManager pm = context.getPackageManager();
            ApplicationInfo appInfo = pm.getApplicationInfo(packageName.trim(), 0);
            if (appInfo.publicSourceDir == null) {
                return err("Base APK path is not readable for this application.");
            }
            File srcApk = new File(appInfo.publicSourceDir);
            if (!srcApk.exists() || !srcApk.canRead()) {
                return err("APK file is not readable under Android scoped permissions.");
            }
            if (srcApk.length() > MAX_SHARE_APK_BYTES) {
                return err("APK exceeds 150 MB temporary share limit.");
            }

            File sharedCache = new File(context.getCacheDir(), "shared");
            if (!sharedCache.exists()) sharedCache.mkdirs();
            String safeBase = packageName.trim().replaceAll("[^a-zA-Z0-9._-]", "_");
            String safeName = safeBase + ".apk";
            File staged = new File(sharedCache, safeName);
            if (staged.exists()) {
                safeName = safeBase + "_" + java.util.UUID.randomUUID().toString().substring(0, 8) + ".apk";
                staged = new File(sharedCache, safeName);
            }
            copyFile(srcApk, staged);

            String authority = context.getPackageName() + ".fileprovider";
            Uri contentUri = FileProvider.getUriForFile(context, authority, staged);
            Intent shareIntent = new Intent(Intent.ACTION_SEND);
            shareIntent.setType("application/vnd.android.package-archive");
            shareIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(shareIntent, "Share APK");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(chooser);

            JSONObject ok = new JSONObject();
            ok.put("ok", true);
            ok.put("stagedName", safeName);
            return ok;
        } catch (Exception e) {
            return err("Unable to share installed APK.");
        }
    }

    private static void copyFile(File src, File dst) throws IOException {
        try (FileInputStream in = new FileInputStream(src);
             FileOutputStream out = new FileOutputStream(dst)) {
            byte[] buf = new byte[32768];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
            }
        }
    }

    private static String drawableToBase64(Drawable drawable) {
        if (drawable == null) return null;
        Bitmap sourceBmp = null;
        Bitmap bmp = null;
        try {
            if (drawable instanceof BitmapDrawable && ((BitmapDrawable) drawable).getBitmap() != null) {
                sourceBmp = ((BitmapDrawable) drawable).getBitmap();
                bmp = Bitmap.createScaledBitmap(sourceBmp, 48, 48, true);
            } else {
                bmp = Bitmap.createBitmap(48, 48, Bitmap.Config.ARGB_8888);
                Canvas canvas = new Canvas(bmp);
                drawable.setBounds(0, 0, canvas.getWidth(), canvas.getHeight());
                drawable.draw(canvas);
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.PNG, 80, baos);
            return "data:image/png;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) {
            return null;
        } finally {
            if (bmp != null && bmp != sourceBmp && !bmp.isRecycled()) {
                bmp.recycle();
            }
        }
    }

    private static JSONObject err(String msg) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("ok", false);
            obj.put("error", msg);
        } catch (Exception ignored) {}
        return obj;
    }
}
