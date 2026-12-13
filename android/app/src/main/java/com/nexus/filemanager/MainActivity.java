package com.nexus.filemanager;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.StatFs;
import android.provider.Settings;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import android.system.Os;
import android.system.StructStat;
import android.webkit.MimeTypeMap;
import java.io.File;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Respect Android 15+ edge-to-edge system bars, display cutouts, and IME keyboard insets
        // so headers, bottom bars, and focused text inputs stay unobstructed.
        View contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            ViewCompat.setOnApplyWindowInsetsListener(contentView, (view, windowInsets) -> {
                Insets insets = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars()
                        | WindowInsetsCompat.Type.displayCutout()
                        | WindowInsetsCompat.Type.ime()
                );
                view.setPadding(insets.left, insets.top, insets.right, insets.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(contentView);
        }

        // Configure WebView cookies, User-Agent, and real native OS storage bridge.
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            WebSettings settings = webView.getSettings();
            String ua = settings.getUserAgentString();
            if (ua != null) {
                settings.setUserAgentString(
                    ua.replace("; wv)", ")").replace("Version/4.0 ", "")
                );
            }
            settings.setJavaScriptCanOpenWindowsAutomatically(true);
            settings.setSupportMultipleWindows(false);
            settings.setDomStorageEnabled(true);
            settings.setAllowFileAccess(true);
            settings.setAllowContentAccess(true);
            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            cookieManager.setAcceptThirdPartyCookies(webView, true);

            webView.addJavascriptInterface(new NexusNativeBridge(), "NexusNative");
        }
    }

    @Override
    public void onPause() {
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    public void onResume() {
        super.onResume();
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().post(() ->
                this.bridge.getWebView().evaluateJavascript(
                    "window.dispatchEvent(new Event('nexus-native-resume'));",
                    null
                )
            );
        }
    }

    private File resolveLocalFile(String pathOrUri) {
        if (pathOrUri == null || pathOrUri.trim().isEmpty()) return null;
        String clean = pathOrUri.trim();
        if (clean.startsWith("file://")) {
            try {
                Uri parsed = Uri.parse(clean);
                if (parsed.getPath() != null) {
                    return new File(parsed.getPath());
                }
            } catch (Exception ignored) {
                clean = clean.substring("file://".length());
            }
        }
        if (clean.startsWith("/")) {
            File abs = new File(clean);
            if (abs.exists()) return abs;
        }
        String rel = clean.replaceFirst("^/+", "");
        File extRoot = Environment.getExternalStorageDirectory();
        if (extRoot != null) {
            File candidate = new File(extRoot, rel);
            if (candidate.exists()) return candidate;
        }
        File docsCandidate = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS), rel);
        if (docsCandidate.exists()) return docsCandidate;
        File appCandidate = new File(getFilesDir(), rel);
        if (appCandidate.exists()) return appCandidate;
        return extRoot != null ? new File(extRoot, rel) : new File(clean);
    }

    private String resolveMimeForFile(File file, String providedMime) {
        if (providedMime != null && !providedMime.trim().isEmpty() && !providedMime.equals("application/octet-stream")) {
            return providedMime.trim();
        }
        String name = file.getName();
        int dot = name.lastIndexOf('.');
        if (dot >= 0 && dot < name.length() - 1) {
            String ext = name.substring(dot + 1).toLowerCase();
            String detected = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
            if (detected != null && !detected.isEmpty()) {
                return detected;
            }
        }
        return "*/*";
    }

    private class NexusNativeBridge {
        @JavascriptInterface
        public boolean hasAllFilesAccess() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                return Environment.isExternalStorageManager();
            }
            return ContextCompat.checkSelfPermission(
                MainActivity.this,
                Manifest.permission.READ_EXTERNAL_STORAGE
            ) == PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface
        public boolean requestAllFilesAccess() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                try {
                    Intent intent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                    intent.setData(Uri.parse("package:" + getPackageName()));
                    startActivity(intent);
                    return true;
                } catch (Exception e) {
                    try {
                        Intent fallback = new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                        startActivity(fallback);
                        return true;
                    } catch (Exception ignored) {
                        return false;
                    }
                }
            }
            return false;
        }

        @JavascriptInterface
        public String openFileWithApp(String pathOrUri, String mimeType) {
            JSONObject res = new JSONObject();
            try {
                File target = resolveLocalFile(pathOrUri);
                if (target == null || !target.exists()) {
                    res.put("ok", false);
                    res.put("error", "File not found on device storage.");
                    return res.toString();
                }
                Uri contentUri = FileProvider.getUriForFile(
                    MainActivity.this,
                    getPackageName() + ".fileprovider",
                    target
                );
                String finalMime = resolveMimeForFile(target, mimeType);
                Intent viewIntent = new Intent(Intent.ACTION_VIEW);
                viewIntent.setDataAndType(contentUri, finalMime);
                viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                Intent chooser = Intent.createChooser(viewIntent, "Open with");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(chooser);
                res.put("ok", true);
                return res.toString();
            } catch (Exception e) {
                try {
                    res.put("ok", false);
                    res.put("error", e.getMessage() != null ? e.getMessage() : "No installed app can open this file.");
                } catch (Exception ignored) {}
                return res.toString();
            }
        }

        @JavascriptInterface
        public String shareFile(String pathOrUri, String mimeType) {
            JSONObject res = new JSONObject();
            try {
                File target = resolveLocalFile(pathOrUri);
                if (target == null || !target.exists()) {
                    res.put("ok", false);
                    res.put("error", "File not found on device storage.");
                    return res.toString();
                }
                Uri contentUri = FileProvider.getUriForFile(
                    MainActivity.this,
                    getPackageName() + ".fileprovider",
                    target
                );
                String finalMime = resolveMimeForFile(target, mimeType);
                Intent shareIntent = new Intent(Intent.ACTION_SEND);
                shareIntent.setType(finalMime);
                shareIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                Intent chooser = Intent.createChooser(shareIntent, "Share file");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(chooser);
                res.put("ok", true);
                return res.toString();
            } catch (Exception e) {
                try {
                    res.put("ok", false);
                    res.put("error", e.getMessage() != null ? e.getMessage() : "Unable to share this file.");
                } catch (Exception ignored) {}
                return res.toString();
            }
        }

        private String mapAndroidUid(int uid) {
            if (uid == 0) return "root";
            if (uid == 1000) return "system";
            if (uid == 1001) return "radio";
            if (uid == 1015) return "sdcard_rw";
            if (uid == 1023) return "media_rw";
            if (uid == 2000) return "shell";
            if (uid == 9997) return "everybody";
            if (uid >= 10000) {
                int user = uid / 100000;
                int appId = uid % 100000;
                if (appId >= 10000) {
                    return "u" + user + "_a" + (appId - 10000);
                }
            }
            return String.valueOf(uid);
        }

        private void walkDirStats(File dir, long[] stats, int depth) {
            // stats[0] = totalBytes, stats[1] = fileCount, stats[2] = folderCount, stats[3] = visited
            if (depth > 20 || stats[3] > 20000) return;
            File[] children = dir.listFiles();
            if (children == null) return;
            for (File child : children) {
                if (stats[3] > 20000) break;
                stats[3]++;
                if (child.isDirectory()) {
                    stats[2]++;
                    walkDirStats(child, stats, depth + 1);
                } else {
                    stats[1]++;
                    stats[0] += Math.max(0L, child.length());
                }
            }
        }

        private void applyTimeRecursive(File target, long timeMs, boolean subFiles, boolean subFolders, int depth, int[] updated) {
            if (depth > 20 || updated[0] > 20000) return;
            File[] children = target.listFiles();
            if (children == null) return;
            for (File child : children) {
                if (updated[0] > 20000) break;
                if (child.isDirectory()) {
                    if (subFolders) {
                        if (child.setLastModified(timeMs)) updated[0]++;
                    }
                    if (subFiles || subFolders) {
                        applyTimeRecursive(child, timeMs, subFiles, subFolders, depth + 1, updated);
                    }
                } else if (subFiles) {
                    if (child.setLastModified(timeMs)) updated[0]++;
                }
            }
        }

        private boolean chmodSingle(File file, int mode) {
            try {
                Os.chmod(file.getAbsolutePath(), mode);
                return true;
            } catch (Exception e) {
                boolean ok = true;
                ok &= file.setReadable((mode & 0400) != 0, (mode & 0044) == 0);
                ok &= file.setWritable((mode & 0200) != 0, (mode & 0022) == 0);
                ok &= file.setExecutable((mode & 0100) != 0, (mode & 0011) == 0);
                return ok;
            }
        }

        private void applyChmodRecursive(File target, int mode, boolean subFiles, boolean subFolders, int depth, int[] updated) {
            if (depth > 20 || updated[0] > 20000) return;
            File[] children = target.listFiles();
            if (children == null) return;
            for (File child : children) {
                if (updated[0] > 20000) break;
                if (child.isDirectory()) {
                    if (subFolders && chmodSingle(child, mode)) updated[0]++;
                    if (subFiles || subFolders) {
                        applyChmodRecursive(child, mode, subFiles, subFolders, depth + 1, updated);
                    }
                } else if (subFiles) {
                    if (chmodSingle(child, mode)) updated[0]++;
                }
            }
        }

        private void applyChownRecursive(File target, int uid, int gid, boolean subFiles, boolean subFolders, int depth, int[] updated) throws Exception {
            if (depth > 20 || updated[0] > 20000) return;
            File[] children = target.listFiles();
            if (children == null) return;
            for (File child : children) {
                if (updated[0] > 20000) break;
                if (child.isDirectory()) {
                    if (subFolders) {
                        Os.chown(child.getAbsolutePath(), uid, gid);
                        updated[0]++;
                    }
                    if (subFiles || subFolders) {
                        applyChownRecursive(child, uid, gid, subFiles, subFolders, depth + 1, updated);
                    }
                } else if (subFiles) {
                    Os.chown(child.getAbsolutePath(), uid, gid);
                    updated[0]++;
                }
            }
        }

        @JavascriptInterface
        public String getDetailedProperties(String pathOrUri) {
            JSONObject res = new JSONObject();
            try {
                File target = resolveLocalFile(pathOrUri);
                if (target == null || !target.exists()) {
                    res.put("ok", false);
                    res.put("error", "Item not found on device storage.");
                    return res.toString();
                }
                boolean isDir = target.isDirectory();
                long size = isDir ? 0L : target.length();
                long fileCount = 0L;
                long folderCount = 0L;
                if (isDir) {
                    long[] stats = new long[4];
                    walkDirStats(target, stats, 0);
                    size = stats[0];
                    fileCount = stats[1];
                    folderCount = stats[2];
                }

                int modeBits = isDir ? 0755 : 0644;
                int uid = 10000;
                int gid = 1023;
                long mtime = target.lastModified();
                long ctime = mtime;

                try {
                    StructStat st = Os.lstat(target.getAbsolutePath());
                    modeBits = st.st_mode & 07777;
                    uid = st.st_uid;
                    gid = st.st_gid;
                    if (st.st_mtime > 0) mtime = st.st_mtime * 1000L;
                    if (st.st_ctime > 0) ctime = st.st_ctime * 1000L;
                } catch (Exception ignored) {
                    // Keep sensible defaults on restricted filesystems
                }

                String octal = String.format("%04o", modeBits);
                String parent = target.getParent();
                if (parent == null) parent = "/";
                if (!parent.endsWith("/")) parent = parent + "/";

                res.put("ok", true);
                res.put("name", target.getName());
                res.put("parentPath", parent);
                res.put("isDirectory", isDir);
                res.put("size", size);
                res.put("modifiedAt", mtime);
                res.put("createdAt", ctime);
                res.put("permissions", octal);
                res.put("ownerUid", uid);
                res.put("ownerName", mapAndroidUid(uid));
                res.put("groupGid", gid);
                res.put("groupName", mapAndroidUid(gid));
                res.put("fileCount", fileCount);
                res.put("folderCount", folderCount);
                return res.toString();
            } catch (Exception e) {
                try {
                    res.put("ok", false);
                    res.put("error", e.getMessage() != null ? e.getMessage() : "Unable to read properties.");
                } catch (Exception ignored) {}
                return res.toString();
            }
        }

        @JavascriptInterface
        public String modifyFileTime(String pathOrUri, long timeMs, boolean applySubFiles, boolean applySubFolders) {
            JSONObject res = new JSONObject();
            try {
                File target = resolveLocalFile(pathOrUri);
                if (target == null || !target.exists()) {
                    res.put("ok", false);
                    res.put("error", "Item not found on device storage.");
                    return res.toString();
                }
                boolean rootUpdated = target.setLastModified(timeMs);
                int[] updated = new int[]{ rootUpdated ? 1 : 0 };
                if (target.isDirectory() && (applySubFiles || applySubFolders)) {
                    applyTimeRecursive(target, timeMs, applySubFiles, applySubFolders, 0, updated);
                }
                res.put("ok", rootUpdated || updated[0] > 0);
                res.put("updatedCount", updated[0]);
                if (!rootUpdated && updated[0] == 0) {
                    res.put("error", "Android filesystem prevented changing this file timestamp.");
                }
                return res.toString();
            } catch (Exception e) {
                try {
                    res.put("ok", false);
                    res.put("error", e.getMessage() != null ? e.getMessage() : "Unable to modify timestamp.");
                } catch (Exception ignored) {}
                return res.toString();
            }
        }

        @JavascriptInterface
        public String changeFilePermissions(String pathOrUri, String octalMode, boolean applySubFiles, boolean applySubFolders) {
            JSONObject res = new JSONObject();
            try {
                File target = resolveLocalFile(pathOrUri);
                if (target == null || !target.exists()) {
                    res.put("ok", false);
                    res.put("error", "Item not found on device storage.");
                    return res.toString();
                }
                int mode = Integer.parseInt(octalMode.trim(), 8) & 07777;
                boolean rootUpdated = chmodSingle(target, mode);
                int[] updated = new int[]{ rootUpdated ? 1 : 0 };
                if (target.isDirectory() && (applySubFiles || applySubFolders)) {
                    applyChmodRecursive(target, mode, applySubFiles, applySubFolders, 0, updated);
                }
                res.put("ok", rootUpdated || updated[0] > 0);
                res.put("updatedCount", updated[0]);
                if (!rootUpdated && updated[0] == 0) {
                    res.put("error", "Android shared storage (FUSE/sdcardfs) restricts POSIX chmod without root.");
                }
                return res.toString();
            } catch (Exception e) {
                try {
                    res.put("ok", false);
                    res.put("error", e.getMessage() != null ? e.getMessage() : "Unable to update permissions.");
                } catch (Exception ignored) {}
                return res.toString();
            }
        }

        @JavascriptInterface
        public String changeFileOwner(String pathOrUri, int uid, int gid, boolean applySubFiles, boolean applySubFolders) {
            JSONObject res = new JSONObject();
            try {
                File target = resolveLocalFile(pathOrUri);
                if (target == null || !target.exists()) {
                    res.put("ok", false);
                    res.put("error", "Item not found on device storage.");
                    return res.toString();
                }
                Os.chown(target.getAbsolutePath(), uid, gid);
                int[] updated = new int[]{ 1 };
                if (target.isDirectory() && (applySubFiles || applySubFolders)) {
                    applyChownRecursive(target, uid, gid, applySubFiles, applySubFolders, 0, updated);
                }
                res.put("ok", true);
                res.put("updatedCount", updated[0]);
                return res.toString();
            } catch (Exception e) {
                try {
                    res.put("ok", false);
                    res.put("error", "Changing file owner/group requires root privileges on Android (" + (e.getMessage() != null ? e.getMessage() : "EPERM") + ").");
                } catch (Exception ignored) {}
                return res.toString();
            }
        }

        @JavascriptInterface
        public String getStorageStats() {
            try {
                JSONObject root = new JSONObject();

                // Real Internal Storage metrics via Android StatFs
                File internalDir = Environment.getExternalStorageDirectory();
                if (internalDir != null && internalDir.exists()) {
                    StatFs stat = new StatFs(internalDir.getAbsolutePath());
                    long total = stat.getTotalBytes();
                    long free = stat.getAvailableBytes();
                    long used = Math.max(0L, total - free);
                    JSONObject internal = new JSONObject();
                    internal.put("path", internalDir.getAbsolutePath());
                    internal.put("totalBytes", total);
                    internal.put("freeBytes", free);
                    internal.put("usedBytes", used);
                    root.put("internal", internal);
                }

                // Detect real mounted removable SD Card / USB OTG volumes
                File[] externalDirs = getExternalFilesDirs(null);
                if (externalDirs != null && externalDirs.length > 1) {
                    for (int i = 1; i < externalDirs.length; i++) {
                        File ext = externalDirs[i];
                        if (ext == null || !ext.exists()) continue;
                        String absPath = ext.getAbsolutePath();
                        int androidIdx = absPath.indexOf("/Android/data/");
                        String volumeRoot = androidIdx > 0 ? absPath.substring(0, androidIdx) : absPath;
                        File volFile = new File(volumeRoot);
                        if (!volFile.exists()) continue;

                        StatFs volStat = new StatFs(volFile.getAbsolutePath());
                        long total = volStat.getTotalBytes();
                        long free = volStat.getAvailableBytes();
                        long used = Math.max(0L, total - free);
                        JSONObject volJson = new JSONObject();
                        volJson.put("path", volFile.getAbsolutePath());
                        volJson.put("totalBytes", total);
                        volJson.put("freeBytes", free);
                        volJson.put("usedBytes", used);

                        String lower = volumeRoot.toLowerCase();
                        if (lower.contains("usb") || lower.contains("otg")) {
                            if (!root.has("usbOtg")) root.put("usbOtg", volJson);
                        } else {
                            if (!root.has("sdCard")) root.put("sdCard", volJson);
                        }
                    }
                }

                root.put("hasAllFilesAccess", hasAllFilesAccess());
                return root.toString();
            } catch (Exception e) {
                return "{}";
            }
        }
    }
}
