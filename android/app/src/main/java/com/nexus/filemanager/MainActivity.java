package com.nexus.filemanager;

import android.Manifest;
import android.app.Activity;
import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.UriPermission;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.StatFs;
import android.provider.DocumentsContract;
import android.provider.Settings;
import android.system.Os;
import android.system.StructStat;
import android.util.Base64;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.SslErrorHandler;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final long MAX_STAGED_BYTES = 50L * 1024L * 1024L;
    private static final int MAX_SAF_ITEMS = 5000;
    private static final Pattern VALID_PACKAGE_NAME =
        Pattern.compile("^[a-zA-Z][a-zA-Z0-9_]*(\\.[a-zA-Z][a-zA-Z0-9_]*)+$");
    private static final Pattern VALID_ACTIVITY_NAME =
        Pattern.compile("^[a-zA-Z0-9_.$]{2,256}$");

    private final LanShareServer lanShareServer = new LanShareServer();
    private SecureCredentialStore secureCredentialStore;
    private SafStorageManager safStorageManager;
    private BroadcastReceiver mediaVolumeReceiver;
    private final AtomicBoolean navigationOriginTrusted = new AtomicBoolean(false);
    private ActivityResultLauncher<Intent> safTreeLauncher;
    private ActivityResultLauncher<String[]> mediaPermissionLauncher;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        secureCredentialStore = new SecureCredentialStore(getApplicationContext());
        safStorageManager = new SafStorageManager(getApplicationContext());

        // Monitor removable SD card & USB OTG mount/unmount/removal events to refresh roots cleanly
        mediaVolumeReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                String action = intent != null ? intent.getAction() : "";
                dispatchWebEvent("nexus-storage-volumes-changed", action != null ? action : "");
            }
        };
        try {
            IntentFilter mediaFilter = new IntentFilter();
            mediaFilter.addAction(Intent.ACTION_MEDIA_MOUNTED);
            mediaFilter.addAction(Intent.ACTION_MEDIA_UNMOUNTED);
            mediaFilter.addAction(Intent.ACTION_MEDIA_REMOVED);
            mediaFilter.addAction(Intent.ACTION_MEDIA_BAD_REMOVAL);
            mediaFilter.addAction(Intent.ACTION_MEDIA_EJECT);
            mediaFilter.addDataScheme("file");
            ContextCompat.registerReceiver(this, mediaVolumeReceiver, mediaFilter, ContextCompat.RECEIVER_EXPORTED);
        } catch (Exception ignored) {}

        // Register Storage Access Framework (SAF) directory tree picker launcher
        safTreeLauncher = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
                if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
                    Uri treeUri = result.getData().getData();
                    if (treeUri != null) {
                        int takeFlags = result.getData().getFlags()
                            & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                        if (takeFlags == 0) {
                            takeFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
                        }
                        try {
                            getContentResolver().takePersistableUriPermission(treeUri, takeFlags);
                        } catch (SecurityException ignored) {
                            try {
                                getContentResolver().takePersistableUriPermission(
                                    treeUri,
                                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                                );
                            } catch (Exception ignored2) {}
                        }
                        dispatchWebEvent("nexus-saf-tree-granted", treeUri.toString());
                    }
                }
            }
        );

        // Register scoped runtime MediaStore permission launcher (Android 6-15+)
        mediaPermissionLauncher = registerForActivityResult(
            new ActivityResultContracts.RequestMultiplePermissions(),
            grants -> {
                JSONObject status = MediaStoreIndexer.getPermissionStatusJson(getApplicationContext());
                dispatchWebEvent("nexus-media-permissions-updated", status.toString());
            }
        );

        // Respect Android 15+ edge-to-edge system bars, display cutouts, and IME keyboard insets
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

        // Harden WebView configuration, install navigation/redirect trust guard, and bind native bridge
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            WebSettings settings = webView.getSettings();
            settings.setJavaScriptCanOpenWindowsAutomatically(false);
            settings.setSupportMultipleWindows(false);
            settings.setDomStorageEnabled(true);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setAllowFileAccessFromFileURLs(false);
            settings.setAllowUniversalAccessFromFileURLs(false);
            settings.setGeolocationEnabled(false);
            settings.setSaveFormData(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                settings.setSafeBrowsingEnabled(true);
            }

            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            cookieManager.setAcceptThirdPartyCookies(webView, false);

            // Re-verify origin trust on every navigation, redirect, and history update
            this.bridge.setWebViewClient(new OriginGuardingWebViewClient(this.bridge));
            webView.addJavascriptInterface(new NexusNativeBridge(), "NexusNative");
        }
    }

    /**
     * Wraps Capacitor's BridgeWebViewClient so every navigation and redirect immediately
     * updates navigationOriginTrusted, blocks unsafe URL schemes, and cancels SSL errors.
     * External HTTPS pages (such as Google OAuth sign-in) can navigate while native bridge
     * access stays strictly denied until returning to a trusted first-party origin.
     */
    private class OriginGuardingWebViewClient extends BridgeWebViewClient {
        OriginGuardingWebViewClient(Bridge bridge) {
            super(bridge);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request != null ? request.getUrl() : null;
            String rawUrl = url != null ? url.toString() : null;
            if (!OriginValidator.isAllowedNavigationUrl(rawUrl, BuildConfig.DEBUG)) {
                navigationOriginTrusted.set(false);
                return true;
            }
            navigationOriginTrusted.set(isOriginStringTrusted(rawUrl));
            return super.shouldOverrideUrlLoading(view, request);
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            navigationOriginTrusted.set(isOriginStringTrusted(url));
            super.onPageStarted(view, url, favicon);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            navigationOriginTrusted.set(isOriginStringTrusted(url));
            super.onPageFinished(view, url);
        }

        @Override
        public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
            navigationOriginTrusted.set(isOriginStringTrusted(url));
            super.doUpdateVisitedHistory(view, url, isReload);
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            navigationOriginTrusted.set(false);
            if (handler != null) {
                handler.cancel();
            }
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
        dispatchWebEvent("nexus-native-resume", null);
    }

    @Override
    public void onDestroy() {
        // Explicit lifecycle guarantee: LAN HTTP share server stops with Activity destruction
        // so no invisible background HTTP server ever remains active.
        lanShareServer.stop();
        if (mediaVolumeReceiver != null) {
            try {
                unregisterReceiver(mediaVolumeReceiver);
            } catch (Exception ignored) {}
            mediaVolumeReceiver = null;
        }
        super.onDestroy();
    }

    private void dispatchWebEvent(String eventName, String detail) {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        WebView webView = this.bridge.getWebView();
        webView.post(() -> {
            String currentUrl = webView.getUrl();
            boolean trusted = isOriginStringTrusted(currentUrl);
            navigationOriginTrusted.set(trusted);
            if (!trusted) return;
            String js;
            if (detail != null) {
                js = "window.dispatchEvent(new CustomEvent("
                    + JSONObject.quote(eventName)
                    + ", { detail: "
                    + JSONObject.quote(detail)
                    + " }));";
            } else {
                js = "window.dispatchEvent(new Event(" + JSONObject.quote(eventName) + "));";
            }
            webView.evaluateJavascript(js, null);
        });
    }

    private boolean isOriginStringTrusted(String urlStr) {
        return OriginValidator.isTrustedOrigin(urlStr, BuildConfig.DEBUG);
    }

    /**
     * Strictly verifies BOTH the navigation trust guard AND the live WebView URL on the UI
     * thread before allowing any @JavascriptInterface call to proceed.
     */
    private boolean isTrustedWebViewOrigin() {
        if (isFinishing() || isDestroyed()) return false;
        if (this.bridge == null || this.bridge.getWebView() == null) return false;
        boolean navGuardTrusted = navigationOriginTrusted.get();
        if (!navGuardTrusted) {
            return false;
        }
        WebView webView = this.bridge.getWebView();
        AtomicReference<String> urlRef = new AtomicReference<>(null);
        CountDownLatch latch = new CountDownLatch(1);
        runOnUiThread(() -> {
            try {
                urlRef.set(webView.getUrl());
            } finally {
                latch.countDown();
            }
        });
        try {
            if (!latch.await(1500, TimeUnit.MILLISECONDS)) {
                return false;
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
        boolean trusted = OriginValidator.evaluateBridgeOriginTrust(
            navGuardTrusted,
            urlRef.get(),
            BuildConfig.DEBUG
        );
        if (!trusted) {
            navigationOriginTrusted.set(false);
        }
        return trusted;
    }

    private boolean hasAllFilesAccessInternal() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return Environment.isExternalStorageManager();
        }
        return ContextCompat.checkSelfPermission(
            MainActivity.this,
            Manifest.permission.READ_EXTERNAL_STORAGE
        ) == PackageManager.PERMISSION_GRANTED;
    }

    /**
     * Returns canonical list of storage roots that the bridge is permitted to access.
     * Never includes private app internal directories such as databases or shared_prefs.
     */
    private List<File> getApprovedStorageRoots() {
        List<File> roots = new ArrayList<>();
        try {
            File sharedCache = new File(getCacheDir(), "shared");
            if (!sharedCache.exists()) sharedCache.mkdirs();
            roots.add(sharedCache.getCanonicalFile());

            File sharedFiles = new File(getFilesDir(), "shared");
            if (!sharedFiles.exists()) sharedFiles.mkdirs();
            roots.add(sharedFiles.getCanonicalFile());

            File extAppFiles = getExternalFilesDir(null);
            if (extAppFiles != null) roots.add(extAppFiles.getCanonicalFile());

            File extAppCache = getExternalCacheDir();
            if (extAppCache != null) {
                File extSharedCache = new File(extAppCache, "shared");
                if (!extSharedCache.exists()) extSharedCache.mkdirs();
                roots.add(extSharedCache.getCanonicalFile());
            }

            if (hasAllFilesAccessInternal()) {
                File extRoot = Environment.getExternalStorageDirectory();
                if (extRoot != null && extRoot.exists()) {
                    roots.add(extRoot.getCanonicalFile());
                }
                File[] extDirs = getExternalFilesDirs(null);
                if (extDirs != null) {
                    for (int i = 1; i < extDirs.length; i++) {
                        File d = extDirs[i];
                        if (d == null) continue;
                        String abs = d.getAbsolutePath();
                        int idx = abs.indexOf("/Android/data/");
                        File volRoot = idx > 0 ? new File(abs.substring(0, idx)) : d;
                        if (volRoot.exists()) {
                            roots.add(volRoot.getCanonicalFile());
                        }
                    }
                }
            }
        } catch (IOException ignored) {}
        return roots;
    }

    private boolean isWithinApprovedRoots(File candidate) {
        if (candidate == null) return false;
        try {
            String canonicalTarget = candidate.getCanonicalPath();
            String privateDataRoot = getApplicationInfo().dataDir;
            if (privateDataRoot != null) {
                String canonicalData = new File(privateDataRoot).getCanonicalPath();
                if (canonicalTarget.startsWith(canonicalData + File.separator)) {
                    String allowedSharedFiles = new File(getFilesDir(), "shared").getCanonicalPath();
                    String allowedSharedCache = new File(getCacheDir(), "shared").getCanonicalPath();
                    boolean inSharedFiles = canonicalTarget.equals(allowedSharedFiles)
                        || canonicalTarget.startsWith(allowedSharedFiles + File.separator);
                    boolean inSharedCache = canonicalTarget.equals(allowedSharedCache)
                        || canonicalTarget.startsWith(allowedSharedCache + File.separator);
                    if (!inSharedFiles && !inSharedCache) {
                        return false;
                    }
                }
            }

            for (File root : getApprovedStorageRoots()) {
                String rootPath = root.getCanonicalPath();
                if (canonicalTarget.equals(rootPath) || canonicalTarget.startsWith(rootPath + File.separator)) {
                    return true;
                }
            }
        } catch (IOException e) {
            return false;
        }
        return false;
    }

    private boolean isExternalStorageRoot(File candidate) {
        if (candidate == null) return true;
        try {
            File extRoot = Environment.getExternalStorageDirectory();
            if (extRoot != null && candidate.getCanonicalPath().equals(extRoot.getCanonicalPath())) {
                return true;
            }
            if ("/".equals(candidate.getCanonicalPath())) {
                return true;
            }
        } catch (IOException e) {
            return true;
        }
        return false;
    }

    /**
     * Resolves a validated relative path or scoped app FileProvider content URI strictly
     * within approved storage roots. Rejects arbitrary absolute paths outside approved roots,
     * null bytes, path traversal (".."), and symlink escapes.
     */
    private File resolveApprovedLocalFile(String pathOrUri) {
        if (pathOrUri == null || pathOrUri.trim().isEmpty()) return null;
        String clean = pathOrUri.trim();
        if (clean.indexOf('\0') >= 0 || clean.length() > 2048) return null;

        if (clean.startsWith("content://")) {
            return resolveOwnFileProviderUri(Uri.parse(clean));
        }

        if (clean.startsWith("file://")) {
            try {
                Uri parsed = Uri.parse(clean);
                if (parsed.getPath() == null) return null;
                clean = parsed.getPath();
            } catch (Exception e) {
                return null;
            }
        }

        String normalizedSlashes = clean.replace('\\', '/');
        for (String seg : normalizedSlashes.split("/")) {
            if ("..".equals(seg)) return null;
        }

        String rel = normalizedSlashes.replaceFirst("^/+", "");
        if (!rel.isEmpty()) {
            for (File root : getApprovedStorageRoots()) {
                File test = new File(root, rel);
                if (isWithinApprovedRoots(test) && test.exists()) {
                    return test;
                }
            }
        }

        // Only allow absolute path resolution if it resolves strictly inside approved user roots
        if (normalizedSlashes.startsWith("/")) {
            File candidate = new File(normalizedSlashes);
            if (isWithinApprovedRoots(candidate) && candidate.exists()) {
                return candidate;
            }
        }

        return null;
    }

    private File resolveOwnFileProviderUri(Uri uri) {
        if (uri == null) return null;
        String expectedAuthority = getPackageName() + ".fileprovider";
        if (!expectedAuthority.equals(uri.getAuthority())) {
            return null;
        }
        List<String> segments = uri.getPathSegments();
        if (segments == null || segments.size() < 2) {
            return null;
        }
        String rootAlias = segments.get(0);
        StringBuilder relBuilder = new StringBuilder();
        for (int i = 1; i < segments.size(); i++) {
            String seg = segments.get(i);
            if ("..".equals(seg) || seg.indexOf('\0') >= 0 || seg.contains("/") || seg.contains("\\")) {
                return null;
            }
            if (relBuilder.length() > 0) relBuilder.append(File.separator);
            relBuilder.append(seg);
        }
        File base = null;
        if ("shared_cache".equals(rootAlias)) {
            base = new File(getCacheDir(), "shared");
        } else if ("shared_files".equals(rootAlias)) {
            base = new File(getFilesDir(), "shared");
        } else if ("external_app_files".equals(rootAlias)) {
            base = getExternalFilesDir(null);
        }
        if (base == null) return null;
        File candidate = new File(base, relBuilder.toString());
        return (isWithinApprovedRoots(candidate) && candidate.exists()) ? candidate : null;
    }

    private File createUniqueFileInDir(File dir, String safeName) {
        File candidate = new File(dir, safeName);
        if (!candidate.exists()) {
            return candidate;
        }
        int dot = safeName.lastIndexOf('.');
        String stem = dot > 0 ? safeName.substring(0, dot) : safeName;
        String ext = dot > 0 ? safeName.substring(dot) : "";
        String unique = stem + "_" + UUID.randomUUID().toString().substring(0, 8) + ext;
        return new File(dir, unique);
    }

    private Uri resolveShareableContentUri(String pathOrUri) throws IOException {
        if (pathOrUri != null && pathOrUri.trim().startsWith("content://")) {
            Uri uri = Uri.parse(pathOrUri.trim());
            String ownAuthority = getPackageName() + ".fileprovider";
            if (ownAuthority.equals(uri.getAuthority())) {
                File verified = resolveOwnFileProviderUri(uri);
                if (verified == null || verified.isDirectory()) {
                    throw new SecurityException("Scoped FileProvider URI is invalid or inaccessible.");
                }
                return uri;
            }
            if (!isPersistedSafContentUri(uri, false)) {
                throw new SecurityException("Content URI is not within user-granted SAF permissions.");
            }
            return uri;
        }

        File target = resolveApprovedLocalFile(pathOrUri);
        if (target == null || !target.exists() || target.isDirectory()) {
            throw new IOException("File not found or outside approved storage roots.");
        }

        String authority = getPackageName() + ".fileprovider";
        try {
            return FileProvider.getUriForFile(MainActivity.this, authority, target);
        } catch (IllegalArgumentException notCoveredByNarrowProvider) {
            if (target.length() > MAX_STAGED_BYTES) {
                throw new IOException("File exceeds temporary export size limit (50 MB).");
            }
            File sharedCache = new File(getCacheDir(), "shared");
            if (!sharedCache.exists()) sharedCache.mkdirs();
            String safeName = target.getName().replaceAll("[^a-zA-Z0-9._-]", "_");
            if (safeName.isEmpty() || ".".equals(safeName) || "..".equals(safeName)) {
                safeName = "export.bin";
            }
            File staged = createUniqueFileInDir(sharedCache, safeName);
            copyFileStream(target, staged);
            return FileProvider.getUriForFile(MainActivity.this, authority, staged);
        }
    }

    private void copyFileStream(File src, File dst) throws IOException {
        try (FileInputStream in = new FileInputStream(src);
             FileOutputStream out = new FileOutputStream(dst)) {
            byte[] buf = new byte[32768];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
            }
        }
    }

    private boolean isPersistedSafContentUri(Uri uri, boolean requireWrite) {
        if (uri == null || !"content".equalsIgnoreCase(uri.getScheme())) return false;
        String targetStr = uri.toString();
        String targetAuthority = uri.getAuthority();
        if (targetAuthority == null || targetAuthority.isEmpty()) return false;
        String targetTreeId = null;
        try {
            targetTreeId = DocumentsContract.getTreeDocumentId(uri);
        } catch (Exception ignored) {}
        List<UriPermission> perms = getContentResolver().getPersistedUriPermissions();
        for (UriPermission p : perms) {
            if (!p.isReadPermission()) continue;
            if (requireWrite && !p.isWritePermission()) continue;
            Uri granted = p.getUri();
            if (granted == null) continue;
            if (targetStr.equals(granted.toString())) return true;
            if (targetAuthority.equals(granted.getAuthority()) && targetTreeId != null) {
                try {
                    String grantedTreeId = DocumentsContract.getTreeDocumentId(granted);
                    if (grantedTreeId != null && grantedTreeId.equals(targetTreeId)) {
                        return true;
                    }
                } catch (Exception ignored) {}
            }
        }
        return false;
    }

    private static boolean isValidSafDocumentId(String docId) {
        if (docId == null) return false;
        String trimmed = docId.trim();
        if (trimmed.isEmpty() || trimmed.length() > 1024) return false;
        if (trimmed.indexOf('\0') >= 0) return false;
        String normalized = trimmed.replace('\\', '/');
        for (String seg : normalized.split("/")) {
            if ("..".equals(seg)) return false;
        }
        return true;
    }

    private static boolean isValidEntryName(String name) {
        if (name == null) return false;
        String trimmed = name.trim();
        if (trimmed.isEmpty() || trimmed.length() > 255) return false;
        if (".".equals(trimmed) || "..".equals(trimmed)) return false;
        return trimmed.indexOf('/') < 0 && trimmed.indexOf('\\') < 0 && trimmed.indexOf('\0') < 0;
    }

    private static boolean isValidPackageName(String packageName) {
        return packageName != null && VALID_PACKAGE_NAME.matcher(packageName.trim()).matches();
    }

    private static boolean isValidActivityName(String activityName) {
        return activityName != null && VALID_ACTIVITY_NAME.matcher(activityName.trim()).matches();
    }

    private String sanitizeDisplayParentPath(File target) {
        try {
            File extRoot = Environment.getExternalStorageDirectory();
            String canon = target.getParentFile() != null ? target.getParentFile().getCanonicalPath() : "";
            if (extRoot != null) {
                String extCanon = extRoot.getCanonicalPath();
                if (canon.equals(extCanon)) return "/";
                if (canon.startsWith(extCanon + File.separator)) {
                    return "/" + canon.substring(extCanon.length() + 1) + "/";
                }
            }
            File appExt = getExternalFilesDir(null);
            if (appExt != null) {
                String appCanon = appExt.getCanonicalPath();
                if (canon.equals(appCanon)) return "/app-storage/";
                if (canon.startsWith(appCanon + File.separator)) {
                    return "/app-storage/" + canon.substring(appCanon.length() + 1) + "/";
                }
            }
        } catch (IOException ignored) {}
        return "/";
    }

    private String resolveMimeForTarget(String pathOrUri, String providedMime) {
        if (providedMime != null && !providedMime.trim().isEmpty() && !providedMime.equals("application/octet-stream")) {
            return providedMime.trim();
        }
        if (pathOrUri != null && pathOrUri.trim().startsWith("content://")) {
            try {
                String detected = getContentResolver().getType(Uri.parse(pathOrUri.trim()));
                if (detected != null && !detected.isEmpty()) return detected;
            } catch (Exception ignored) {}
        }
        if (pathOrUri != null) {
            int dot = pathOrUri.lastIndexOf('.');
            if (dot >= 0 && dot < pathOrUri.length() - 1) {
                String ext = pathOrUri.substring(dot + 1).toLowerCase();
                String detected = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                if (detected != null && !detected.isEmpty()) {
                    return detected;
                }
            }
        }
        return "*/*";
    }

    private String drawableToBase64Png(Drawable drawable) {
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
            bmp.compress(Bitmap.CompressFormat.PNG, 85, baos);
            return "data:image/png;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) {
            return null;
        } finally {
            if (bmp != null && bmp != sourceBmp && !bmp.isRecycled()) {
                bmp.recycle();
            }
        }
    }

    private String errorJson(String message) {
        return errorJson("BRIDGE_ERROR", message);
    }

    private String errorJson(String errorCode, String message) {
        JSONObject res = new JSONObject();
        try {
            res.put("ok", false);
            res.put("errorCode", errorCode);
            res.put("error", message);
        } catch (Exception ignored) {}
        return res.toString();
    }

    private class NexusNativeBridge {
        @JavascriptInterface
        public boolean hasAllFilesAccess() {
            if (!isTrustedWebViewOrigin()) return false;
            return hasAllFilesAccessInternal();
        }

        @JavascriptInterface
        public boolean requestAllFilesAccess() {
            if (!isTrustedWebViewOrigin()) return false;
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

        /* ==================== Android Keystore Cloud Credential Vault ==================== */

        @JavascriptInterface
        public String saveCloudCredential(
            String providerId,
            String accountId,
            String secretPayload,
            boolean requireDeviceAuth
        ) {
            if (!isTrustedWebViewOrigin()) {
                return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            }
            return secureCredentialStore
                .saveCredential(providerId, accountId, secretPayload, requireDeviceAuth)
                .toString();
        }

        @JavascriptInterface
        public String getCloudCredential(String providerId, String accountId) {
            if (!isTrustedWebViewOrigin()) {
                return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            }
            return secureCredentialStore.getCredential(providerId, accountId).toString();
        }

        @JavascriptInterface
        public String hasCloudCredential(String providerId, String accountId) {
            if (!isTrustedWebViewOrigin()) {
                return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            }
            return secureCredentialStore.hasCredential(providerId, accountId).toString();
        }

        @JavascriptInterface
        public String deleteCloudCredential(String providerId, String accountId) {
            if (!isTrustedWebViewOrigin()) {
                return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            }
            return secureCredentialStore.deleteCredential(providerId, accountId).toString();
        }

        @JavascriptInterface
        public String clearAllCloudCredentials() {
            if (!isTrustedWebViewOrigin()) {
                return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            }
            return secureCredentialStore.clearAllCredentials().toString();
        }

        @JavascriptInterface
        public String getVaultDeviceSecurityStatus() {
            if (!isTrustedWebViewOrigin()) {
                return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            }
            return BiometricVaultManager.getDeviceSecurityStatus(getApplicationContext()).toString();
        }

        /* ==================== Real Android App Associations ==================== */

        @JavascriptInterface
        public String queryCompatibleApps(String pathOrUri, String mimeType) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            JSONObject res = new JSONObject();
            try {
                String finalMime = resolveMimeForTarget(pathOrUri, mimeType);
                Intent queryIntent = new Intent(Intent.ACTION_VIEW);
                try {
                    Uri uri = resolveShareableContentUri(pathOrUri);
                    queryIntent.setDataAndType(uri, finalMime);
                } catch (Exception ignored) {
                    queryIntent.setType(finalMime);
                }

                PackageManager pm = getPackageManager();
                int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                    ? PackageManager.MATCH_ALL
                    : PackageManager.MATCH_DEFAULT_ONLY;
                List<ResolveInfo> resolved = pm.queryIntentActivities(queryIntent, flags);

                JSONArray apps = new JSONArray();
                Set<String> seen = new HashSet<>();
                String selfPkg = getPackageName();

                for (ResolveInfo info : resolved) {
                    if (info.activityInfo == null || !info.activityInfo.exported) continue;
                    String pkg = info.activityInfo.packageName;
                    String act = info.activityInfo.name;
                    if (selfPkg.equals(pkg)) continue;
                    String key = pkg + "/" + act;
                    if (seen.contains(key)) continue;
                    seen.add(key);

                    JSONObject item = new JSONObject();
                    item.put("packageName", pkg);
                    item.put("activityName", act);
                    CharSequence labelCs = info.loadLabel(pm);
                    item.put("label", labelCs != null ? labelCs.toString() : pkg);
                    String iconB64 = drawableToBase64Png(info.loadIcon(pm));
                    if (iconB64 != null) item.put("iconBase64", iconB64);
                    apps.put(item);
                    if (apps.length() >= 40) break;
                }

                res.put("ok", true);
                res.put("mimeType", finalMime);
                res.put("apps", apps);
                return res.toString();
            } catch (Exception e) {
                return errorJson("QUERY_FAILED", "Unable to query compatible installed apps.");
            }
        }

        @JavascriptInterface
        public String isAppAvailable(String packageName, String activityName) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            JSONObject res = new JSONObject();
            try {
                if (!isValidPackageName(packageName)) {
                    res.put("ok", true);
                    res.put("available", false);
                    return res.toString();
                }
                PackageManager pm = getPackageManager();
                boolean available;
                if (activityName != null && !activityName.trim().isEmpty()) {
                    if (!isValidActivityName(activityName)) {
                        res.put("ok", true);
                        res.put("available", false);
                        return res.toString();
                    }
                    ActivityInfo info = pm.getActivityInfo(new ComponentName(packageName.trim(), activityName.trim()), 0);
                    available = info != null && info.isEnabled() && info.exported;
                } else {
                    available = pm.getApplicationInfo(packageName.trim(), 0).enabled;
                }
                res.put("ok", true);
                res.put("available", available);
                return res.toString();
            } catch (Exception e) {
                try {
                    res.put("ok", true);
                    res.put("available", false);
                } catch (Exception ignored) {}
                return res.toString();
            }
        }

        @JavascriptInterface
        public String openFileWithSpecificApp(
            String pathOrUri,
            String mimeType,
            String packageName,
            String activityName,
            boolean grantWrite
        ) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            JSONObject res = new JSONObject();
            try {
                if (packageName == null || packageName.trim().isEmpty()) {
                    return openFileWithApp(pathOrUri, mimeType);
                }
                if (!isValidPackageName(packageName)) {
                    return errorJson("INVALID_ARGUMENT", "Invalid Android package identifier.");
                }
                if (activityName != null && !activityName.trim().isEmpty() && !isValidActivityName(activityName)) {
                    return errorJson("INVALID_ARGUMENT", "Invalid Android activity identifier.");
                }

                PackageManager pm = getPackageManager();
                ComponentName component = (activityName != null && !activityName.trim().isEmpty())
                    ? new ComponentName(packageName.trim(), activityName.trim())
                    : null;

                try {
                    if (component != null) {
                        ActivityInfo info = pm.getActivityInfo(component, 0);
                        if (!info.isEnabled() || !info.exported) {
                            return errorJson("APP_UNAVAILABLE", "Saved handler app is disabled or no longer exported.");
                        }
                    } else if (!pm.getApplicationInfo(packageName.trim(), 0).enabled) {
                        return errorJson("APP_UNAVAILABLE", "Saved handler app is disabled.");
                    }
                } catch (PackageManager.NameNotFoundException notFound) {
                    return errorJson("APP_UNAVAILABLE", "Saved default app has been uninstalled.");
                }

                Uri contentUri = resolveShareableContentUri(pathOrUri);
                String finalMime = resolveMimeForTarget(pathOrUri, mimeType);

                Intent viewIntent = new Intent(Intent.ACTION_VIEW);
                viewIntent.setDataAndType(contentUri, finalMime);
                int uriFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK;
                if (grantWrite) {
                    uriFlags |= Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
                }
                viewIntent.addFlags(uriFlags);
                if (component != null) {
                    viewIntent.setComponent(component);
                } else {
                    viewIntent.setPackage(packageName.trim());
                }

                grantUriPermission(
                    packageName.trim(),
                    contentUri,
                    grantWrite
                        ? (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                        : Intent.FLAG_GRANT_READ_URI_PERMISSION
                );
                startActivity(viewIntent);
                res.put("ok", true);
                return res.toString();
            } catch (SecurityException sec) {
                return errorJson("PERMISSION_DENIED", "Access to the requested file or URI was denied.");
            } catch (Exception e) {
                return errorJson("LAUNCH_FAILED", "Unable to launch the selected app for this file.");
            }
        }

        @JavascriptInterface
        public String stageBase64ForExternalOpen(String fileName, String base64Content) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            JSONObject res = new JSONObject();
            try {
                if (fileName == null || fileName.trim().isEmpty() || base64Content == null) {
                    return errorJson("INVALID_ARGUMENT", "File name and content are required.");
                }
                String safeName = fileName.trim().replaceAll("[^a-zA-Z0-9._-]", "_");
                if (safeName.isEmpty() || ".".equals(safeName) || "..".equals(safeName)) {
                    safeName = "staged_file.bin";
                }
                String cleaned = base64Content.contains(",")
                    ? base64Content.substring(base64Content.indexOf(',') + 1)
                    : base64Content;
                if (cleaned.length() > (MAX_STAGED_BYTES * 4L) / 3L + 64L) {
                    return errorJson("LIMIT_EXCEEDED", "Staged file exceeds the 50 MB size limit.");
                }
                byte[] decoded = Base64.decode(cleaned, Base64.DEFAULT);
                if (decoded.length > MAX_STAGED_BYTES) {
                    return errorJson("LIMIT_EXCEEDED", "Staged file exceeds the 50 MB size limit.");
                }
                File sharedCache = new File(getCacheDir(), "shared");
                if (!sharedCache.exists()) sharedCache.mkdirs();
                // Never silently overwrite existing staged files
                File outFile = createUniqueFileInDir(sharedCache, safeName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(decoded);
                }
                String authority = getPackageName() + ".fileprovider";
                Uri scopedUri = FileProvider.getUriForFile(MainActivity.this, authority, outFile);
                res.put("ok", true);
                // Return scoped FileProvider content:// URI instead of exposing internal filesystem path
                res.put("path", scopedUri.toString());
                res.put("contentUri", scopedUri.toString());
                return res.toString();
            } catch (Exception e) {
                return errorJson("STAGE_FAILED", "Failed to stage file for external app.");
            }
        }

        @JavascriptInterface
        public String openFileWithApp(String pathOrUri, String mimeType) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            JSONObject res = new JSONObject();
            try {
                Uri contentUri = resolveShareableContentUri(pathOrUri);
                String finalMime = resolveMimeForTarget(pathOrUri, mimeType);
                Intent viewIntent = new Intent(Intent.ACTION_VIEW);
                viewIntent.setDataAndType(contentUri, finalMime);
                viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                Intent chooser = Intent.createChooser(viewIntent, "Open with");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(chooser);
                res.put("ok", true);
                return res.toString();
            } catch (SecurityException sec) {
                return errorJson("PERMISSION_DENIED", "Access to the requested file or URI was denied.");
            } catch (Exception e) {
                return errorJson("OPEN_FAILED", "No installed app can open this file.");
            }
        }

        @JavascriptInterface
        public String shareFile(String pathOrUri, String mimeType) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            JSONObject res = new JSONObject();
            try {
                Uri contentUri = resolveShareableContentUri(pathOrUri);
                String finalMime = resolveMimeForTarget(pathOrUri, mimeType);
                Intent shareIntent = new Intent(Intent.ACTION_SEND);
                shareIntent.setType(finalMime);
                shareIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                Intent chooser = Intent.createChooser(shareIntent, "Share file");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(chooser);
                res.put("ok", true);
                return res.toString();
            } catch (SecurityException sec) {
                return errorJson("PERMISSION_DENIED", "Access to the requested file or URI was denied.");
            } catch (Exception e) {
                return errorJson("SHARE_FAILED", "Unable to share this file.");
            }
        }

        /* ==================== Storage Access Framework (SAF) ==================== */

        @JavascriptInterface
        public boolean requestSafDocumentTree() {
            if (!isTrustedWebViewOrigin()) return false;
            try {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                intent.addFlags(
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                        | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                        | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                        | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
                );
                runOnUiThread(() -> safTreeLauncher.launch(intent));
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public String getPersistedSafTrees() {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            JSONObject res = new JSONObject();
            try {
                JSONArray list = new JSONArray();
                for (UriPermission perm : getContentResolver().getPersistedUriPermissions()) {
                    JSONObject item = new JSONObject();
                    item.put("uri", perm.getUri().toString());
                    item.put("canRead", perm.isReadPermission());
                    item.put("canWrite", perm.isWritePermission());
                    item.put("persistedTime", perm.getPersistedTime());
                    String label = perm.getUri().getLastPathSegment();
                    item.put("label", label != null ? label : "Granted Folder");
                    list.put(item);
                }
                res.put("ok", true);
                res.put("trees", list);
                return res.toString();
            } catch (Exception e) {
                return errorJson("SAF_QUERY_FAILED", "Unable to query persisted SAF trees.");
            }
        }

        @JavascriptInterface
        public String releaseSafTree(String treeUriStr) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            try {
                if (treeUriStr == null || !treeUriStr.trim().startsWith("content://")) {
                    return errorJson("INVALID_ARGUMENT", "A valid content:// SAF tree URI is required.");
                }
                Uri uri = Uri.parse(treeUriStr.trim());
                getContentResolver().releasePersistableUriPermission(
                    uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                );
                JSONObject res = new JSONObject();
                res.put("ok", true);
                return res.toString();
            } catch (Exception e) {
                return errorJson("SAF_RELEASE_FAILED", "Unable to release SAF tree permission.");
            }
        }

        @JavascriptInterface
        public String listSafDirectory(String treeUriStr, String parentDocumentId) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            JSONObject res = new JSONObject();
            try {
                if (treeUriStr == null || !treeUriStr.trim().startsWith("content://")) {
                    return errorJson("INVALID_ARGUMENT", "A valid content:// SAF tree URI is required.");
                }
                Uri treeUri = Uri.parse(treeUriStr.trim());
                if (!isPersistedSafContentUri(treeUri, false)) {
                    return errorJson("PERMISSION_REVOKED", "SAF permission not granted or revoked for this folder.");
                }
                String docId;
                if (parentDocumentId != null && !parentDocumentId.trim().isEmpty()) {
                    if (!isValidSafDocumentId(parentDocumentId)) {
                        return errorJson("INVALID_ARGUMENT", "Invalid SAF document identifier.");
                    }
                    docId = parentDocumentId.trim();
                } else {
                    docId = DocumentsContract.getTreeDocumentId(treeUri);
                }

                Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId);
                String[] projection = new String[]{
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_MIME_TYPE,
                    DocumentsContract.Document.COLUMN_SIZE,
                    DocumentsContract.Document.COLUMN_LAST_MODIFIED,
                    DocumentsContract.Document.COLUMN_FLAGS
                };

                JSONArray items = new JSONArray();
                boolean truncated = false;
                try (Cursor cursor = getContentResolver().query(childrenUri, projection, null, null, null)) {
                    if (cursor != null) {
                        while (cursor.moveToNext()) {
                            if (items.length() >= MAX_SAF_ITEMS) {
                                truncated = true;
                                break;
                            }
                            String childDocId = cursor.getString(0);
                            String name = cursor.getString(1);
                            String mime = cursor.getString(2);
                            long size = cursor.isNull(3) ? 0L : cursor.getLong(3);
                            long mtime = cursor.isNull(4) ? System.currentTimeMillis() : cursor.getLong(4);
                            int flags = cursor.isNull(5) ? 0 : cursor.getInt(5);
                            boolean isDir = DocumentsContract.Document.MIME_TYPE_DIR.equals(mime);
                            Uri childUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, childDocId);

                            JSONObject obj = new JSONObject();
                            obj.put("documentId", childDocId);
                            obj.put("uri", childUri.toString());
                            obj.put("name", name != null ? name : childDocId);
                            obj.put("mimeType", mime != null ? mime : "application/octet-stream");
                            obj.put("isDirectory", isDir);
                            obj.put("size", isDir ? 0L : size);
                            obj.put("modifiedAt", mtime);
                            obj.put("canWrite", (flags & DocumentsContract.Document.FLAG_SUPPORTS_WRITE) != 0);
                            obj.put("canDelete", (flags & DocumentsContract.Document.FLAG_SUPPORTS_DELETE) != 0);
                            obj.put("canRename", (flags & DocumentsContract.Document.FLAG_SUPPORTS_RENAME) != 0);
                            items.put(obj);
                        }
                    }
                }
                res.put("ok", true);
                res.put("documentId", docId);
                res.put("truncated", truncated);
                res.put("items", items);
                return res.toString();
            } catch (SecurityException sec) {
                return errorJson("PERMISSION_REVOKED", "SAF folder permission was revoked. Re-grant folder access.");
            } catch (Exception e) {
                return errorJson("SAF_LIST_FAILED", "Unable to list SAF directory.");
            }
        }

        @JavascriptInterface
        public String createSafFolder(String treeUriStr, String parentDocumentId, String name) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            try {
                if (!isValidEntryName(name)) {
                    return errorJson("INVALID_ARGUMENT", "Invalid folder name.");
                }
                if (treeUriStr == null || !treeUriStr.trim().startsWith("content://")) {
                    return errorJson("INVALID_ARGUMENT", "A valid content:// SAF tree URI is required.");
                }
                Uri treeUri = Uri.parse(treeUriStr.trim());
                if (!isPersistedSafContentUri(treeUri, true)) {
                    return errorJson("PERMISSION_DENIED", "Write SAF permission is not granted for this folder.");
                }
                String docId;
                if (parentDocumentId != null && !parentDocumentId.trim().isEmpty()) {
                    if (!isValidSafDocumentId(parentDocumentId)) {
                        return errorJson("INVALID_ARGUMENT", "Invalid SAF parent document identifier.");
                    }
                    docId = parentDocumentId.trim();
                } else {
                    docId = DocumentsContract.getTreeDocumentId(treeUri);
                }
                Uri parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                Uri created = DocumentsContract.createDocument(
                    getContentResolver(),
                    parentUri,
                    DocumentsContract.Document.MIME_TYPE_DIR,
                    name.trim()
                );
                if (created == null) return errorJson("SAF_WRITE_FAILED", "Failed to create SAF folder.");
                JSONObject res = new JSONObject();
                res.put("ok", true);
                res.put("uri", created.toString());
                return res.toString();
            } catch (SecurityException sec) {
                return errorJson("PERMISSION_REVOKED", "SAF write permission was revoked.");
            } catch (Exception e) {
                return errorJson("SAF_WRITE_FAILED", "Failed to create SAF folder.");
            }
        }

        @JavascriptInterface
        public String renameSafItem(String treeUriStr, String documentId, String newName) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            try {
                if (!isValidEntryName(newName)) {
                    return errorJson("INVALID_ARGUMENT", "Invalid target name.");
                }
                if (treeUriStr == null || !treeUriStr.trim().startsWith("content://") || !isValidSafDocumentId(documentId)) {
                    return errorJson("INVALID_ARGUMENT", "Valid SAF tree URI and document ID are required.");
                }
                Uri treeUri = Uri.parse(treeUriStr.trim());
                if (!isPersistedSafContentUri(treeUri, true)) {
                    return errorJson("PERMISSION_DENIED", "Write SAF permission is not granted for this folder.");
                }
                Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, documentId.trim());
                Uri renamed = DocumentsContract.renameDocument(getContentResolver(), docUri, newName.trim());
                if (renamed == null) return errorJson("SAF_WRITE_FAILED", "Failed to rename SAF item.");
                JSONObject res = new JSONObject();
                res.put("ok", true);
                res.put("uri", renamed.toString());
                return res.toString();
            } catch (SecurityException sec) {
                return errorJson("PERMISSION_REVOKED", "SAF write permission was revoked.");
            } catch (Exception e) {
                return errorJson("SAF_WRITE_FAILED", "Failed to rename SAF item.");
            }
        }

        @JavascriptInterface
        public String deleteSafItem(String treeUriStr, String documentId) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            try {
                if (treeUriStr == null || !treeUriStr.trim().startsWith("content://") || !isValidSafDocumentId(documentId)) {
                    return errorJson("INVALID_ARGUMENT", "Valid SAF tree URI and document ID are required.");
                }
                Uri treeUri = Uri.parse(treeUriStr.trim());
                if (!isPersistedSafContentUri(treeUri, true)) {
                    return errorJson("PERMISSION_DENIED", "Write SAF permission is not granted for this folder.");
                }
                Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, documentId.trim());
                boolean deleted = DocumentsContract.deleteDocument(getContentResolver(), docUri);
                JSONObject res = new JSONObject();
                res.put("ok", deleted);
                if (!deleted) {
                    res.put("errorCode", "SAF_DELETE_DECLINED");
                    res.put("error", "SAF document provider declined deletion.");
                }
                return res.toString();
            } catch (SecurityException sec) {
                return errorJson("PERMISSION_REVOKED", "SAF write permission was revoked.");
            } catch (Exception e) {
                return errorJson("SAF_DELETE_FAILED", "Failed to delete SAF item.");
            }
        }

        @JavascriptInterface
        public String getStorageVolumeDetails() {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            return safStorageManager.getStorageVolumeDetails().toString();
        }

        @JavascriptInterface
        public String getSafMetadata(String treeUriStr, String documentId) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            return safStorageManager.getSafMetadata(treeUriStr, documentId).toString();
        }

        @JavascriptInterface
        public String listSafDirectoryPaged(String treeUriStr, String parentDocumentId, int limit, int offset) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            return safStorageManager.listSafDirectoryPaged(treeUriStr, parentDocumentId, limit, offset).toString();
        }

        @JavascriptInterface
        public String readSafFileChunk(String treeUriStr, String documentId, long offsetBytes, int maxBytes) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            return safStorageManager.readSafFileChunk(treeUriStr, documentId, offsetBytes, maxBytes).toString();
        }

        @JavascriptInterface
        public String writeSafFileChunk(
            String treeUriStr,
            String parentDocumentId,
            String fileName,
            String mimeType,
            String base64Chunk,
            boolean append,
            String existingDocumentId
        ) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            return safStorageManager
                .writeSafFileChunk(treeUriStr, parentDocumentId, fileName, mimeType, base64Chunk, append, existingDocumentId)
                .toString();
        }

        @JavascriptInterface
        public String copySafToInternal(
            String transferId,
            String srcTreeUriStr,
            String srcDocumentId,
            String destLocalPath,
            boolean verifyChecksum
        ) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            try {
                File destFile = resolveApprovedLocalFile(destLocalPath);
                if (destFile == null) {
                    return errorJson("PERMISSION_DENIED", "Destination local path is outside approved storage roots.");
                }
                return safStorageManager
                    .copySafToInternal(transferId, srcTreeUriStr, srcDocumentId, destFile, verifyChecksum)
                    .toString();
            } catch (Exception e) {
                return errorJson("COPY_FAILED", "Failed to copy SAF item to internal storage.");
            }
        }

        @JavascriptInterface
        public String copyInternalToSaf(
            String transferId,
            String sourceLocalPath,
            String destTreeUriStr,
            String destParentDocId,
            String destFileName,
            String mimeType,
            boolean verifyChecksum
        ) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            try {
                File srcFile = resolveApprovedLocalFile(sourceLocalPath);
                if (srcFile == null || !srcFile.exists() || !srcFile.isFile()) {
                    return errorJson("NOT_FOUND", "Source local file is missing or outside approved storage roots.");
                }
                return safStorageManager
                    .copyInternalToSaf(transferId, srcFile, destTreeUriStr, destParentDocId, destFileName, mimeType, verifyChecksum)
                    .toString();
            } catch (Exception e) {
                return errorJson("COPY_FAILED", "Failed to copy local file to SAF storage.");
            }
        }

        @JavascriptInterface
        public String copyBetweenSaf(
            String transferId,
            String srcTreeUriStr,
            String srcDocumentId,
            String dstTreeUriStr,
            String dstParentDocId,
            String dstFileName,
            boolean verifyChecksum
        ) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            return safStorageManager
                .copyBetweenSaf(transferId, srcTreeUriStr, srcDocumentId, dstTreeUriStr, dstParentDocId, dstFileName, verifyChecksum)
                .toString();
        }

        @JavascriptInterface
        public String moveSafItem(
            String transferId,
            String srcTreeUriStr,
            String srcParentDocId,
            String srcDocumentId,
            String dstTreeUriStr,
            String dstParentDocId,
            String dstFileName,
            boolean verifyChecksum
        ) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            return safStorageManager
                .moveSafItem(
                    transferId,
                    srcTreeUriStr,
                    srcParentDocId,
                    srcDocumentId,
                    dstTreeUriStr,
                    dstParentDocId,
                    dstFileName,
                    verifyChecksum
                )
                .toString();
        }

        @JavascriptInterface
        public String cancelSafTransfer(String transferId) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            safStorageManager.cancelTransfer(transferId);
            JSONObject res = new JSONObject();
            try {
                res.put("ok", true);
                res.put("cancelled", true);
            } catch (Exception ignored) {}
            return res.toString();
        }

        /* ==================== Root Availability (Non-Prompting) ==================== */

        @JavascriptInterface
        public String checkRootAvailability() {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            JSONObject res = new JSONObject();
            try {
                String[] suPaths = new String[]{
                    "/system/bin/su",
                    "/system/xbin/su",
                    "/sbin/su",
                    "/su/bin/su",
                    "/data/local/xbin/su",
                    "/data/local/bin/su"
                };
                boolean found = false;
                for (String p : suPaths) {
                    File f = new File(p);
                    if (f.exists() && f.canExecute()) {
                        found = true;
                        break;
                    }
                }
                res.put("ok", true);
                res.put("available", found);
                res.put(
                    "reason",
                    found
                        ? "Root binary detected on device. Root operations remain disabled until explicitly enabled."
                        : "Device is not rooted (no executable su binary found). Standard scoped storage mode is active."
                );
                return res.toString();
            } catch (Exception e) {
                return errorJson("ROOT_CHECK_FAILED", "Unable to determine root availability.");
            }
        }

        /* ==================== Scoped Properties, Time, Permissions & Ownership ==================== */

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
            if (depth > 20 || stats[3] > 20000) return;
            File[] children = dir.listFiles();
            if (children == null) return;
            for (File child : children) {
                if (stats[3] > 20000) break;
                if (!isWithinApprovedRoots(child)) continue;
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
                if (!isWithinApprovedRoots(child)) continue;
                if (child.isDirectory()) {
                    if (subFolders && child.setLastModified(timeMs)) updated[0]++;
                    if (subFiles || subFolders) {
                        applyTimeRecursive(child, timeMs, subFiles, subFolders, depth + 1, updated);
                    }
                } else if (subFiles && child.setLastModified(timeMs)) {
                    updated[0]++;
                }
            }
        }

        private boolean chmodSingle(File file, int mode) {
            try {
                Os.chmod(file.getCanonicalPath(), mode);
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
                if (!isWithinApprovedRoots(child)) continue;
                if (child.isDirectory()) {
                    if (subFolders && chmodSingle(child, mode)) updated[0]++;
                    if (subFiles || subFolders) {
                        applyChmodRecursive(child, mode, subFiles, subFolders, depth + 1, updated);
                    }
                } else if (subFiles && chmodSingle(child, mode)) {
                    updated[0]++;
                }
            }
        }

        private void applyChownRecursive(File target, int uid, int gid, boolean subFiles, boolean subFolders, int depth, int[] updated) throws Exception {
            if (depth > 20 || updated[0] > 20000) return;
            File[] children = target.listFiles();
            if (children == null) return;
            for (File child : children) {
                if (updated[0] > 20000) break;
                if (!isWithinApprovedRoots(child)) continue;
                if (child.isDirectory()) {
                    if (subFolders) {
                        Os.chown(child.getCanonicalPath(), uid, gid);
                        updated[0]++;
                    }
                    if (subFiles || subFolders) {
                        applyChownRecursive(child, uid, gid, subFiles, subFolders, depth + 1, updated);
                    }
                } else if (subFiles) {
                    Os.chown(child.getCanonicalPath(), uid, gid);
                    updated[0]++;
                }
            }
        }

        @JavascriptInterface
        public String getDetailedProperties(String pathOrUri) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            JSONObject res = new JSONObject();
            try {
                File target = resolveApprovedLocalFile(pathOrUri);
                if (target == null || !target.exists()) {
                    return errorJson("NOT_FOUND", "Item not found within approved storage directories.");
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
                    StructStat st = Os.lstat(target.getCanonicalPath());
                    modeBits = st.st_mode & 07777;
                    uid = st.st_uid;
                    gid = st.st_gid;
                    if (st.st_mtime > 0) mtime = st.st_mtime * 1000L;
                    if (st.st_ctime > 0) ctime = st.st_ctime * 1000L;
                } catch (Exception ignored) {}

                String octal = String.format("%04o", modeBits);
                res.put("ok", true);
                res.put("name", target.getName());
                res.put("parentPath", sanitizeDisplayParentPath(target));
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
                return errorJson("PROPERTIES_FAILED", "Unable to read item properties.");
            }
        }

        @JavascriptInterface
        public String modifyFileTime(String pathOrUri, long timeMs, boolean applySubFiles, boolean applySubFolders) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            JSONObject res = new JSONObject();
            try {
                if (timeMs <= 0) return errorJson("INVALID_ARGUMENT", "Invalid modification timestamp.");
                File target = resolveApprovedLocalFile(pathOrUri);
                if (target == null || !target.exists()) {
                    return errorJson("NOT_FOUND", "Item not found within approved storage directories.");
                }
                boolean rootUpdated = target.setLastModified(timeMs);
                int[] updated = new int[]{ rootUpdated ? 1 : 0 };
                if (target.isDirectory() && (applySubFiles || applySubFolders)) {
                    applyTimeRecursive(target, timeMs, applySubFiles, applySubFolders, 0, updated);
                }
                res.put("ok", rootUpdated || updated[0] > 0);
                res.put("updatedCount", updated[0]);
                if (!rootUpdated && updated[0] == 0) {
                    res.put("errorCode", "FILESYSTEM_RESTRICTED");
                    res.put("error", "Android filesystem prevented changing this file timestamp.");
                }
                return res.toString();
            } catch (Exception e) {
                return errorJson("TIME_UPDATE_FAILED", "Unable to modify file timestamp.");
            }
        }

        @JavascriptInterface
        public String changeFilePermissions(String pathOrUri, String octalMode, boolean applySubFiles, boolean applySubFolders) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            JSONObject res = new JSONObject();
            try {
                if (octalMode == null || !octalMode.trim().matches("^[0-7]{3,4}$")) {
                    return errorJson("INVALID_ARGUMENT", "Invalid octal permission mode.");
                }
                File target = resolveApprovedLocalFile(pathOrUri);
                if (target == null || !target.exists()) {
                    return errorJson("NOT_FOUND", "Item not found within approved storage directories.");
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
                    res.put("errorCode", "FILESYSTEM_RESTRICTED");
                    res.put("error", "Android shared storage (FUSE/sdcardfs) restricts POSIX chmod without root.");
                }
                return res.toString();
            } catch (Exception e) {
                return errorJson("CHMOD_FAILED", "Unable to update file permissions.");
            }
        }

        @JavascriptInterface
        public String changeFileOwner(String pathOrUri, int uid, int gid, boolean applySubFiles, boolean applySubFolders) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            JSONObject res = new JSONObject();
            try {
                if (uid < 0 || gid < 0) return errorJson("INVALID_ARGUMENT", "Invalid UID or GID.");
                File target = resolveApprovedLocalFile(pathOrUri);
                if (target == null || !target.exists()) {
                    return errorJson("NOT_FOUND", "Item not found within approved storage directories.");
                }
                Os.chown(target.getCanonicalPath(), uid, gid);
                int[] updated = new int[]{ 1 };
                if (target.isDirectory() && (applySubFiles || applySubFolders)) {
                    applyChownRecursive(target, uid, gid, applySubFiles, applySubFolders, 0, updated);
                }
                res.put("ok", true);
                res.put("updatedCount", updated[0]);
                return res.toString();
            } catch (Exception e) {
                return errorJson("ROOT_REQUIRED", "Changing file owner/group requires root privileges on Android.");
            }
        }

        @JavascriptInterface
        public String getStorageStats() {
            if (!isTrustedWebViewOrigin()) return "{}";
            try {
                JSONObject root = new JSONObject();
                File internalDir = Environment.getExternalStorageDirectory();
                if (internalDir != null && internalDir.exists()) {
                    StatFs stat = new StatFs(internalDir.getAbsolutePath());
                    long total = stat.getTotalBytes();
                    long free = stat.getAvailableBytes();
                    long used = Math.max(0L, total - free);
                    JSONObject internal = new JSONObject();
                    internal.put("label", "Shared Internal Storage");
                    internal.put("totalBytes", total);
                    internal.put("freeBytes", free);
                    internal.put("usedBytes", used);
                    root.put("internal", internal);
                }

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
                        volJson.put("totalBytes", total);
                        volJson.put("freeBytes", free);
                        volJson.put("usedBytes", used);

                        String lower = volumeRoot.toLowerCase();
                        if (lower.contains("usb") || lower.contains("otg")) {
                            volJson.put("label", "USB OTG Storage");
                            if (!root.has("usbOtg")) root.put("usbOtg", volJson);
                        } else {
                            volJson.put("label", "Removable SD Card");
                            if (!root.has("sdCard")) root.put("sdCard", volJson);
                        }
                    }
                }

                root.put("hasAllFilesAccess", hasAllFilesAccessInternal());
                root.put("sdkInt", Build.VERSION.SDK_INT);
                return root.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        /* ==================== AndroidX WorkManager Background Sync ==================== */

        @JavascriptInterface
        public String scheduleBackgroundSync(String configJson) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            try {
                JSONObject config = new JSONObject(configJson != null ? configJson : "{}");
                return SyncWorkScheduler.schedulePeriodicSync(getApplicationContext(), config).toString();
            } catch (Exception e) {
                return errorJson("INVALID_ARGUMENT", "Invalid sync schedule payload.");
            }
        }

        @JavascriptInterface
        public String runBackgroundSyncNow(String configJson) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            try {
                JSONObject config = new JSONObject(configJson != null ? configJson : "{}");
                return SyncWorkScheduler.enqueueImmediateSync(getApplicationContext(), config).toString();
            } catch (Exception e) {
                return errorJson("INVALID_ARGUMENT", "Invalid immediate sync payload.");
            }
        }

        @JavascriptInterface
        public String cancelBackgroundSync(String jobId) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            return SyncWorkScheduler.cancelJob(getApplicationContext(), jobId).toString();
        }

        @JavascriptInterface
        public String cancelAllBackgroundSyncJobs() {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            return SyncWorkScheduler.cancelAllSyncJobs(getApplicationContext()).toString();
        }

        @JavascriptInterface
        public String getBackgroundSyncJobs() {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            return SyncWorkScheduler.listWorkStatuses(getApplicationContext()).toString();
        }

        /* ==================== Scoped Android MediaStore Indexing ==================== */

        @JavascriptInterface
        public String getMediaStorePermissionStatus() {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            return MediaStoreIndexer.getPermissionStatusJson(getApplicationContext()).toString();
        }

        @JavascriptInterface
        public boolean requestMediaStorePermissions(String category) {
            if (!isTrustedWebViewOrigin()) return false;
            try {
                String[] perms = MediaStoreIndexer.getRequiredPermissionsForCategory(category, Build.VERSION.SDK_INT);
                if (perms == null || perms.length == 0 || mediaPermissionLauncher == null) {
                    return false;
                }
                runOnUiThread(() -> mediaPermissionLauncher.launch(perms));
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public String queryMediaStoreCategory(String category, int limit, int offset, String searchQuery) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            return MediaStoreIndexer.queryCategory(
                getApplicationContext(),
                category,
                limit,
                offset,
                searchQuery
            ).toString();
        }

        @JavascriptInterface
        public String getMediaStoreCategoryCounts() {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            return MediaStoreIndexer.getCategoryCounts(getApplicationContext()).toString();
        }

        /* ==================== Native APK Inspector & Installed Apps Manager ==================== */

        @JavascriptInterface
        public String inspectLocalApk(String pathOrUri) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            File target = resolveApprovedLocalFile(pathOrUri);
            if (target == null || !target.exists() || target.isDirectory()) {
                return errorJson("NOT_FOUND", "APK file not found or outside approved storage roots.");
            }
            return ApkInspector.inspectApkFile(getApplicationContext(), target).toString();
        }

        @JavascriptInterface
        public String listInstalledApps(boolean includeSystem) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            return InstalledAppsManager.listLaunchableApps(getApplicationContext(), includeSystem).toString();
        }

        @JavascriptInterface
        public String launchInstalledApp(String packageName) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            return InstalledAppsManager.launchApp(getApplicationContext(), packageName).toString();
        }

        @JavascriptInterface
        public String openAppSystemSettings(String packageName) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            return InstalledAppsManager.openAppSettings(getApplicationContext(), packageName).toString();
        }

        @JavascriptInterface
        public String shareInstalledAppApk(String packageName) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            return InstalledAppsManager.shareInstalledApk(getApplicationContext(), packageName).toString();
        }

        /* ==================== Native Local Wi-Fi LAN HTTP Share Server ==================== */

        @JavascriptInterface
        public String startLanShare(String folderPath, int port, int ttlMinutes) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            return startLanShareWithMode(folderPath, port, ttlMinutes, LanShareServer.MODE_SEND_ONLY);
        }

        @JavascriptInterface
        public String startLanShareWithMode(String folderPath, int port, int ttlMinutes, String mode) {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            String clean = folderPath != null ? folderPath.trim() : "";
            // Security requirement: NEVER expose the entire storage root by default
            if (clean.isEmpty() || "/".equals(clean) || ".".equals(clean)) {
                return errorJson(
                    "SCOPE_REQUIRED",
                    "Select a specific subfolder to share. Sharing the entire device storage root is blocked."
                );
            }
            File target = resolveApprovedLocalFile(clean);
            if (target == null || !target.exists() || !target.isDirectory()) {
                return errorJson("NOT_FOUND", "Selected folder not found or outside approved storage roots.");
            }
            if (isExternalStorageRoot(target)) {
                return errorJson(
                    "SCOPE_RESTRICTED",
                    "Sharing the entire external storage root is not permitted. Choose a specific subfolder."
                );
            }
            try {
                JSONObject status = lanShareServer.start(target, clean, port, ttlMinutes, mode);
                JSONObject wrapper = new JSONObject();
                wrapper.put("ok", true);
                wrapper.put("status", status);
                return wrapper.toString();
            } catch (IllegalStateException noLan) {
                return errorJson("NO_LAN_INTERFACE", noLan.getMessage());
            } catch (IllegalArgumentException invalidArg) {
                return errorJson("INVALID_ARGUMENT", invalidArg.getMessage());
            } catch (Exception e) {
                return errorJson("LAN_START_FAILED", "Unable to start local Wi-Fi LAN Share server.");
            }
        }

        @JavascriptInterface
        public String stopLanShare() {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            try {
                JSONObject wrapper = new JSONObject();
                wrapper.put("ok", true);
                wrapper.put("status", lanShareServer.stop());
                return wrapper.toString();
            } catch (Exception e) {
                return errorJson("LAN_STOP_FAILED", "Unable to stop LAN Share server.");
            }
        }

        @JavascriptInterface
        public String getLanShareStatus() {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            try {
                JSONObject wrapper = new JSONObject();
                wrapper.put("ok", true);
                wrapper.put("status", lanShareServer.getStatus());
                return wrapper.toString();
            } catch (Exception e) {
                return errorJson("LAN_STATUS_FAILED", "Unable to query LAN Share status.");
            }
        }

        @JavascriptInterface
        public String getVaultDeviceSecurityStatus() {
            if (!isTrustedWebViewOrigin()) return errorJson("ORIGIN_DENIED", "Untrusted WebView origin denied.");
            try {
                KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
                boolean deviceSecure = km != null && km.isDeviceSecure();
                PackageManager pm = getPackageManager();
                boolean biometricHardware = pm != null && (
                    pm.hasSystemFeature(PackageManager.FEATURE_FINGERPRINT)
                        || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                            && (pm.hasSystemFeature(PackageManager.FEATURE_FACE)
                                || pm.hasSystemFeature(PackageManager.FEATURE_IRIS)))
                );
                boolean keystoreAvailable = false;
                try {
                    java.security.KeyStore ks = java.security.KeyStore.getInstance("AndroidKeyStore");
                    ks.load(null);
                    keystoreAvailable = true;
                } catch (Exception ignored) {}

                JSONObject out = new JSONObject();
                out.put("ok", true);
                out.put("deviceScreenLockEnabled", deviceSecure);
                out.put("biometricHardwarePresent", biometricHardware);
                out.put("androidKeystoreAvailable", keystoreAvailable);
                out.put(
                    "summary",
                    keystoreAvailable && deviceSecure
                        ? "AndroidKeyStore and device lock screen are active. Vault files remain independently encrypted with AES-256-GCM + passphrase (zero bypasses)."
                        : "Vault files are encrypted with AES-256-GCM + per-file passphrase. Enable Android screen lock for hardware-backed device credential protection."
                );
                return out.toString();
            } catch (Exception e) {
                return errorJson("VAULT_STATUS_FAILED", "Unable to inspect Android device security status.");
            }
        }
    }
}
