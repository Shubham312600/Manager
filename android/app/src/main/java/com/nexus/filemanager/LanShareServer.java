package com.nexus.filemanager;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Hardened embedded read-only LAN HTTP file sharing server for ZManager Android.
 *
 * Security & reliability invariants:
 * - Binds directly to the active Wi-Fi/LAN IPv4 interface; rejects cellular, VPN,
 *   loopback, and link-local interfaces.
 * - Strictly read-only (GET and HEAD only). Rejects all mutating or unknown methods.
 * - Bounded ThreadPoolExecutor with bounded queue (returns 503 Service Unavailable on saturation).
 * - Strict request-line (2 KB), header count (32), and total header bytes (8 KB) limits.
 * - Distinct header-read timeout (5 s) and transfer idle timeout (30 s).
 * - Rotated 192-bit random session token compared in constant time; revoked on stop.
 * - Idle session expiry (15 min) + configurable total TTL + per-IP failed-token throttling.
 * - Paginated directory listings (100 entries/page, max 2000 scanned) with symlink-escape filtering.
 * - Streaming downloads with 512 MB transfer cap and immediate cancellation on stop/expiry.
 * - Secret-free: never logs tokens, query strings, credentials, or private paths.
 * - Lifecycle: stops cleanly when MainActivity is destroyed (no invisible background server).
 */
public final class LanShareServer {

    public static final int DEFAULT_PORT = 8095;
    public static final int MAX_CONCURRENT_CONNECTIONS = 6;
    public static final int MAX_QUEUED_CONNECTIONS = 8;
    public static final int MAX_REQUEST_LINE_BYTES = 2048;
    public static final int MAX_HEADER_COUNT = 32;
    public static final int MAX_TOTAL_HEADER_BYTES = 8192;
    public static final int HEADER_READ_TIMEOUT_MS = 5_000;
    public static final int TRANSFER_IDLE_TIMEOUT_MS = 30_000;
    public static final long IDLE_SESSION_TIMEOUT_MS = 15L * 60L * 1000L;
    public static final long MAX_DOWNLOAD_FILE_BYTES = 512L * 1024L * 1024L;
    public static final int PAGE_SIZE = 100;
    public static final int MAX_DIRECTORY_SCAN = 2000;
    public static final int MAX_AUTH_FAILURES_PER_MINUTE = 8;
    public static final long AUTH_WINDOW_MS = 60_000L;

    public static final class LanInterfaceInfo {
        public final String name;
        public final Inet4Address address;
        public final int priority;

        public LanInterfaceInfo(String name, Inet4Address address, int priority) {
            this.name = name;
            this.address = address;
            this.priority = priority;
        }
    }

    private static final class AuthFailWindow {
        long windowStartMs;
        int failures;
    }

    private final AtomicBoolean running = new AtomicBoolean(false);
    private final AtomicInteger requestsCount = new AtomicInteger(0);
    private final AtomicInteger downloadsCount = new AtomicInteger(0);
    private final AtomicInteger activeConnections = new AtomicInteger(0);
    private final Set<Socket> activeSockets = ConcurrentHashMap.newKeySet();
    private final ConcurrentHashMap<String, AuthFailWindow> failedAuthByIp = new ConcurrentHashMap<>();

    private volatile ServerSocket serverSocket;
    private volatile Thread acceptThread;
    private volatile ThreadPoolExecutor workerPool;
    private volatile File shareRoot;
    private volatile String shareLabel;
    private volatile String sessionToken;
    private volatile int boundPort;
    private volatile String activeInterfaceName;
    private volatile String boundAddress;
    private volatile long startedAt;
    private volatile long expiresAt;
    private volatile long lastActivityAt;

    public synchronized JSONObject start(File rootDir, String label, int preferredPort, int ttlMinutes) throws Exception {
        stop();

        if (rootDir == null || !rootDir.exists() || !rootDir.isDirectory() || !rootDir.canRead()) {
            throw new IllegalArgumentException("Selected share folder does not exist or is not readable.");
        }

        List<LanInterfaceInfo> lanInterfaces = discoverEligibleLanInterfaces();
        if (lanInterfaces.isEmpty()) {
            throw new IllegalStateException(
                "No active Wi-Fi or local LAN interface found. Connect to a trusted Wi-Fi network before starting LAN Share."
            );
        }

        LanInterfaceInfo primaryIface = lanInterfaces.get(0);
        File canonicalRoot = rootDir.getCanonicalFile();
        int clampedTtl = Math.max(1, Math.min(120, ttlMinutes <= 0 ? 15 : ttlMinutes));
        int candidatePort = (preferredPort >= 1024 && preferredPort <= 65535) ? preferredPort : DEFAULT_PORT;

        ServerSocket ss = null;
        for (int attempt = 0; attempt < 15; attempt++) {
            try {
                ss = new ServerSocket(candidatePort, 16, primaryIface.address);
                break;
            } catch (IOException busy) {
                candidatePort = (candidatePort >= 65530) ? DEFAULT_PORT + attempt + 1 : candidatePort + 1;
            }
        }
        if (ss == null) {
            ss = new ServerSocket(0, 16, primaryIface.address);
        }

        this.serverSocket = ss;
        this.boundPort = ss.getLocalPort();
        this.activeInterfaceName = primaryIface.name;
        this.boundAddress = primaryIface.address.getHostAddress();
        this.shareRoot = canonicalRoot;
        this.shareLabel = (label == null || label.trim().isEmpty()) ? canonicalRoot.getName() : label.trim();
        this.sessionToken = generateToken();
        this.startedAt = System.currentTimeMillis();
        this.lastActivityAt = this.startedAt;
        this.expiresAt = this.startedAt + (clampedTtl * 60_000L);
        this.requestsCount.set(0);
        this.downloadsCount.set(0);
        this.activeConnections.set(0);
        this.failedAuthByIp.clear();

        this.workerPool = new ThreadPoolExecutor(
            2,
            MAX_CONCURRENT_CONNECTIONS,
            30L,
            TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(MAX_QUEUED_CONNECTIONS),
            new ThreadPoolExecutor.AbortPolicy()
        );
        this.running.set(true);

        Thread t = new Thread(this::acceptLoop, "zmanager-lan-share-accept");
        t.setDaemon(true);
        this.acceptThread = t;
        t.start();

        return getStatus();
    }

    public synchronized JSONObject stop() {
        running.set(false);
        // Revoke token immediately
        sessionToken = null;

        ServerSocket ss = this.serverSocket;
        this.serverSocket = null;
        if (ss != null) {
            try {
                ss.close();
            } catch (IOException ignored) {}
        }

        for (Socket client : activeSockets) {
            try {
                client.close();
            } catch (IOException ignored) {}
        }
        activeSockets.clear();

        ThreadPoolExecutor pool = this.workerPool;
        this.workerPool = null;
        if (pool != null) {
            pool.shutdownNow();
        }

        this.acceptThread = null;
        this.shareRoot = null;
        this.shareLabel = null;
        this.boundPort = 0;
        this.activeInterfaceName = null;
        this.boundAddress = null;
        this.startedAt = 0L;
        this.expiresAt = 0L;
        this.lastActivityAt = 0L;
        this.activeConnections.set(0);
        this.failedAuthByIp.clear();

        return getStatus();
    }

    public boolean isRunning() {
        if (!running.get()) return false;
        long now = System.currentTimeMillis();
        if (expiresAt > 0 && now > expiresAt) {
            stop();
            return false;
        }
        if (lastActivityAt > 0 && (now - lastActivityAt) > IDLE_SESSION_TIMEOUT_MS) {
            stop();
            return false;
        }
        return true;
    }

    public JSONObject getStatus() {
        boolean active = isRunning();
        boolean networkChanged = false;
        if (active && boundAddress != null) {
            if (!isAddressStillActive(boundAddress)) {
                // Bound Wi-Fi/LAN interface dropped or IP changed — stop cleanly rather than staying stale
                stop();
                active = false;
                networkChanged = true;
            }
        }

        JSONObject obj = new JSONObject();
        try {
            obj.put("active", active);
            obj.put("readOnly", true);
            obj.put("unencryptedWarning", "HTTP LAN Share is unencrypted. Use only on a trusted local Wi-Fi network.");
            obj.put("lifecyclePolicy", "Stops automatically when ZManager closes or after 15 minutes of inactivity.");
            obj.put("networkChanged", networkChanged);

            if (!active) {
                obj.put("folderPath", JSONObject.NULL);
                obj.put("port", JSONObject.NULL);
                obj.put("token", JSONObject.NULL);
                obj.put("urls", new JSONArray());
                obj.put("primaryUrl", JSONObject.NULL);
                obj.put("activeInterface", JSONObject.NULL);
                obj.put("bindAddress", JSONObject.NULL);
                obj.put("bindMode", "interface_bound");
                obj.put("startedAt", JSONObject.NULL);
                obj.put("expiresAt", JSONObject.NULL);
                obj.put("idleTimeoutMinutes", IDLE_SESSION_TIMEOUT_MS / 60_000L);
                obj.put("downloadsCount", downloadsCount.get());
                obj.put("requestsCount", requestsCount.get());
                obj.put("activeConnections", 0);
                return obj;
            }

            String primaryUrl = "http://" + boundAddress + ":" + boundPort + "/?token=" + sessionToken;
            JSONArray urlArr = new JSONArray();
            urlArr.put(primaryUrl);

            obj.put("folderPath", shareLabel != null ? shareLabel : "");
            obj.put("port", boundPort);
            obj.put("token", sessionToken);
            obj.put("urls", urlArr);
            obj.put("primaryUrl", primaryUrl);
            obj.put("activeInterface", activeInterfaceName);
            obj.put("bindAddress", boundAddress);
            obj.put("bindMode", "interface_bound");
            obj.put("startedAt", startedAt);
            obj.put("expiresAt", expiresAt);
            obj.put("idleTimeoutMinutes", IDLE_SESSION_TIMEOUT_MS / 60_000L);
            obj.put("downloadsCount", downloadsCount.get());
            obj.put("requestsCount", requestsCount.get());
            obj.put("activeConnections", activeConnections.get());
        } catch (Exception ignored) {}
        return obj;
    }

    private void acceptLoop() {
        while (running.get()) {
            ServerSocket ss = this.serverSocket;
            if (ss == null || ss.isClosed()) break;
            try {
                Socket client = ss.accept();
                if (!isRunning()) {
                    closeQuietly(client);
                    break;
                }
                ThreadPoolExecutor pool = this.workerPool;
                if (pool == null || pool.isShutdown()) {
                    closeQuietly(client);
                    break;
                }
                try {
                    pool.execute(() -> handleClient(client));
                } catch (RejectedExecutionException saturated) {
                    sendQuickErrorAndClose(client, 503, "Service Unavailable", "Server is busy. Try again shortly.");
                }
            } catch (IOException e) {
                if (!running.get()) break;
            }
        }
    }

    private void handleClient(Socket client) {
        activeSockets.add(client);
        activeConnections.incrementAndGet();
        try {
            client.setSoTimeout(HEADER_READ_TIMEOUT_MS);
            BufferedInputStream in = new BufferedInputStream(client.getInputStream(), 8192);
            OutputStream out = client.getOutputStream();

            if (!isRunning()) {
                writeTextResponse(out, 410, "Gone", "Share session has expired.");
                return;
            }

            String clientIp = client.getInetAddress() != null ? client.getInetAddress().getHostAddress() : "unknown";
            if (isIpRateLimited(clientIp)) {
                writeTextResponse(
                    out,
                    429,
                    "Too Many Requests",
                    "Too many invalid token attempts. Try again in 60 seconds.",
                    Collections.singletonMap("Retry-After", "60")
                );
                return;
            }

            // 1. Read bounded request line
            LineReadResult reqLineRes = readBoundedLine(in, MAX_REQUEST_LINE_BYTES);
            if (reqLineRes.tooLong) {
                writeTextResponse(out, 414, "URI Too Long", "Request line exceeds maximum length.");
                return;
            }
            if (reqLineRes.eof || reqLineRes.line.isEmpty()) {
                return;
            }

            String[] parts = reqLineRes.line.split(" ");
            if (parts.length != 3) {
                writeTextResponse(out, 400, "Bad Request", "Malformed HTTP request line.");
                return;
            }
            String method = parts[0];
            String rawTarget = parts[1];
            String httpVersion = parts[2];

            if (!"HTTP/1.1".equals(httpVersion) && !"HTTP/1.0".equals(httpVersion)) {
                writeTextResponse(out, 505, "HTTP Version Not Supported", "Only HTTP/1.0 and HTTP/1.1 are supported.");
                return;
            }

            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                writeTextResponse(
                    out,
                    405,
                    "Method Not Allowed",
                    "LAN Share is strictly read-only. Only GET and HEAD requests are permitted.",
                    Collections.singletonMap("Allow", "GET, HEAD")
                );
                return;
            }

            // 2. Read bounded headers and reject oversized/ambiguous requests
            Map<String, String> headers = new HashMap<>();
            int headerCount = 0;
            int totalHeaderBytes = 0;
            boolean sawTransferEncoding = false;
            boolean sawContentLength = false;

            while (true) {
                LineReadResult hdrRes = readBoundedLine(in, MAX_TOTAL_HEADER_BYTES);
                if (hdrRes.tooLong) {
                    writeTextResponse(out, 431, "Request Header Fields Too Large", "Header line exceeds limit.");
                    return;
                }
                if (hdrRes.eof) {
                    writeTextResponse(out, 400, "Bad Request", "Incomplete HTTP headers.");
                    return;
                }
                if (hdrRes.line.isEmpty()) {
                    break;
                }
                headerCount++;
                totalHeaderBytes += hdrRes.byteLength;
                if (headerCount > MAX_HEADER_COUNT || totalHeaderBytes > MAX_TOTAL_HEADER_BYTES) {
                    writeTextResponse(out, 431, "Request Header Fields Too Large", "Too many or oversized request headers.");
                    return;
                }
                int colon = hdrRes.line.indexOf(':');
                if (colon <= 0) {
                    writeTextResponse(out, 400, "Bad Request", "Malformed HTTP header.");
                    return;
                }
                String hName = hdrRes.line.substring(0, colon).trim().toLowerCase(Locale.US);
                String hVal = hdrRes.line.substring(colon + 1).trim();
                if ("transfer-encoding".equals(hName)) sawTransferEncoding = true;
                if ("content-length".equals(hName)) sawContentLength = true;
                headers.put(hName, hVal);
            }

            if (sawTransferEncoding && sawContentLength) {
                writeTextResponse(out, 400, "Bad Request", "Ambiguous request headers rejected.");
                return;
            }

            // 3. Parse URL path & query parameters
            String pathPart = rawTarget;
            String queryPart = "";
            int qIdx = rawTarget.indexOf('?');
            if (qIdx >= 0) {
                pathPart = rawTarget.substring(0, qIdx);
                queryPart = rawTarget.substring(qIdx + 1);
            }
            Map<String, String> queryParams = parseQueryParams(queryPart);

            // 4. Constant-time session token verification (Bearer header preferred, query fallback)
            String presentedToken = extractBearerToken(headers.get("authorization"));
            if (presentedToken == null || presentedToken.isEmpty()) {
                presentedToken = queryParams.get("token");
            }
            String activeToken = this.sessionToken;
            if (!isTokenMatch(activeToken, presentedToken)) {
                recordAuthFailure(clientIp);
                writeTextResponse(out, 401, "Unauthorized", "Valid session token is required.");
                return;
            }

            // Authenticated request refreshes idle window
            this.lastActivityAt = System.currentTimeMillis();
            requestsCount.incrementAndGet();

            File root = this.shareRoot;
            if (root == null) {
                writeTextResponse(out, 503, "Service Unavailable", "Share root unavailable.");
                return;
            }

            // 5. Switch to transfer timeout
            client.setSoTimeout(TRANSFER_IDLE_TIMEOUT_MS);
            boolean headOnly = "HEAD".equals(method);

            if ("/download".equals(pathPart)) {
                String rel = queryParams.get("path");
                File target = resolveConfinedTarget(root, rel);
                if (target == null || !target.exists() || !target.isFile()) {
                    writeTextResponse(out, 404, "Not Found", "Requested file not found.");
                    return;
                }
                if (target.length() > MAX_DOWNLOAD_FILE_BYTES) {
                    writeTextResponse(
                        out,
                        413,
                        "Payload Too Large",
                        "File exceeds the 512 MB single-file LAN Share transfer limit."
                    );
                    return;
                }
                streamFile(out, target, headOnly);
                if (!headOnly) {
                    downloadsCount.incrementAndGet();
                }
                return;
            }

            if ("/".equals(pathPart) || "/browse".equals(pathPart)) {
                String rel = queryParams.get("path");
                int page = parsePositiveInt(queryParams.get("page"), 1);
                File dir = (rel == null || rel.isEmpty()) ? root : resolveConfinedTarget(root, rel);
                if (dir == null || !dir.exists() || !dir.isDirectory()) {
                    writeTextResponse(out, 404, "Not Found", "Requested folder not found.");
                    return;
                }
                String normalizedRel = normalizeRelPath(rel);
                String html = renderDirectoryHtml(root, dir, normalizedRel, activeToken, page);
                byte[] body = html.getBytes(StandardCharsets.UTF_8);
                String headerBlock = "HTTP/1.1 200 OK\r\n"
                    + "Content-Type: text/html; charset=utf-8\r\n"
                    + "Content-Length: " + body.length + "\r\n"
                    + "X-Content-Type-Options: nosniff\r\n"
                    + "Referrer-Policy: no-referrer\r\n"
                    + "Cache-Control: no-store\r\n"
                    + "Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\n"
                    + "Connection: close\r\n\r\n";
                out.write(headerBlock.getBytes(StandardCharsets.US_ASCII));
                if (!headOnly) {
                    out.write(body);
                }
                out.flush();
                return;
            }

            writeTextResponse(out, 404, "Not Found", "Endpoint not found.");
        } catch (SocketTimeoutException timeout) {
            try {
                writeTextResponse(client.getOutputStream(), 408, "Request Timeout", "Connection timed out.");
            } catch (IOException ignored) {}
        } catch (IOException ignored) {
            // Client closed or stopped cleanly — never log sensitive request data
        } finally {
            activeConnections.decrementAndGet();
            activeSockets.remove(client);
            closeQuietly(client);
        }
    }

    private void streamFile(OutputStream out, File file, boolean headOnly) throws IOException {
        long size = file.length();
        String safeName = sanitizeDispositionName(file.getName());
        String encodedName = URLEncoder.encode(safeName, "UTF-8").replace("+", "%20");
        String headerBlock = "HTTP/1.1 200 OK\r\n"
            + "Content-Type: application/octet-stream\r\n"
            + "Content-Length: " + size + "\r\n"
            + "Content-Disposition: attachment; filename=\"" + safeName + "\"; filename*=UTF-8''" + encodedName + "\r\n"
            + "X-Content-Type-Options: nosniff\r\n"
            + "Referrer-Policy: no-referrer\r\n"
            + "Cache-Control: no-store\r\n"
            + "Content-Security-Policy: sandbox\r\n"
            + "Connection: close\r\n\r\n";
        out.write(headerBlock.getBytes(StandardCharsets.US_ASCII));
        if (headOnly) {
            out.flush();
            return;
        }
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] buf = new byte[32768];
            long transferred = 0L;
            int read;
            while ((read = fis.read(buf)) != -1) {
                if (!isRunning()) {
                    throw new IOException("Share stopped during transfer.");
                }
                transferred += read;
                if (transferred > MAX_DOWNLOAD_FILE_BYTES) {
                    throw new IOException("Transfer exceeded file size limit.");
                }
                out.write(buf, 0, read);
                this.lastActivityAt = System.currentTimeMillis();
            }
        }
        out.flush();
    }

    private String renderDirectoryHtml(File root, File dir, String relPath, String token, int requestedPage) {
        File[] rawChildren = dir.listFiles();
        List<File> safeChildren = new ArrayList<>();
        boolean truncatedScan = false;
        if (rawChildren != null) {
            for (File child : rawChildren) {
                if (safeChildren.size() >= MAX_DIRECTORY_SCAN) {
                    truncatedScan = true;
                    break;
                }
                // Filter out symlink escapes outside shareRoot directly during listing
                if (isFileStrictlyWithinRoot(root, child)) {
                    safeChildren.add(child);
                }
            }
        }

        safeChildren.sort(
            Comparator.comparing((File f) -> !f.isDirectory())
                .thenComparing(f -> f.getName().toLowerCase(Locale.US))
        );

        int totalItems = safeChildren.size();
        int totalPages = Math.max(1, (totalItems + PAGE_SIZE - 1) / PAGE_SIZE);
        int page = Math.max(1, Math.min(requestedPage, totalPages));
        int startIdx = (page - 1) * PAGE_SIZE;
        int endIdx = Math.min(totalItems, startIdx + PAGE_SIZE);

        StringBuilder sb = new StringBuilder(2048);
        sb.append("<!doctype html><html><head><meta charset='utf-8'>")
            .append("<meta name='viewport' content='width=device-width,initial-scale=1'>")
            .append("<title>ZManager LAN Share — /").append(escapeHtml(relPath)).append("</title>")
            .append("<style>body{font-family:system-ui,sans-serif;background:#0b1120;color:#e2e8f0;margin:0;padding:20px;}")
            .append(".wrap{max-width:860px;margin:0 auto;}h1{font-size:18px;margin:0 0 6px;}")
            .append(".meta{color:#94a3b8;font-size:12px;margin-bottom:14px;}")
            .append(".warn{background:#451a03;border:1px solid #b45309;color:#fde68a;padding:8px 12px;border-radius:8px;font-size:12px;margin-bottom:14px;}")
            .append("table{width:100%;border-collapse:collapse;background:#111827;border-radius:10px;overflow:hidden;}")
            .append("th,td{padding:10px 12px;border-bottom:1px solid #1f2937;text-align:left;font-size:13px;}")
            .append("a{color:#38bdf8;text-decoration:none;}a:hover{text-decoration:underline;}")
            .append(".pager{margin-top:14px;display:flex;gap:12px;align-items:center;font-size:12px;color:#94a3b8;}</style></head><body><div class='wrap'>");
        sb.append("<h1>ZManager Read-Only LAN Share</h1>");
        sb.append("<div class='warn'>Unencrypted HTTP session on local network — read-only mode.</div>");
        sb.append("<div class='meta'>Scope: /").append(escapeHtml(shareLabel != null ? shareLabel : ""))
            .append(relPath.isEmpty() ? "" : "/" + escapeHtml(relPath))
            .append(" &middot; Showing ").append(totalItems == 0 ? 0 : startIdx + 1).append("–").append(endIdx)
            .append(" of ").append(totalItems).append(truncatedScan ? "+" : "").append(" items")
            .append(" &middot; Page ").append(page).append(" of ").append(totalPages).append("</div>");
        sb.append("<table><thead><tr><th>Name</th><th>Type</th><th>Size</th></tr></thead><tbody>");

        if (!relPath.isEmpty()) {
            int slash = relPath.lastIndexOf('/');
            String parentRel = slash >= 0 ? relPath.substring(0, slash) : "";
            sb.append("<tr><td><a href='/browse?token=").append(urlEncode(token))
                .append("&path=").append(urlEncode(parentRel))
                .append("'>.. (Parent Folder)</a></td><td>Folder</td><td>—</td></tr>");
        }

        for (int i = startIdx; i < endIdx; i++) {
            File child = safeChildren.get(i);
            String childRel = relPath.isEmpty() ? child.getName() : relPath + "/" + child.getName();
            if (child.isDirectory()) {
                sb.append("<tr><td><a href='/browse?token=").append(urlEncode(token))
                    .append("&path=").append(urlEncode(childRel)).append("'>")
                    .append(escapeHtml(child.getName())).append("/</a></td><td>Folder</td><td>—</td></tr>");
            } else {
                sb.append("<tr><td><a href='/download?token=").append(urlEncode(token))
                    .append("&path=").append(urlEncode(childRel)).append("'>")
                    .append(escapeHtml(child.getName())).append("</a></td><td>File</td><td>")
                    .append(formatSize(child.length())).append("</td></tr>");
            }
        }

        if (totalItems == 0) {
            sb.append("<tr><td colspan='3'>Empty folder</td></tr>");
        }

        sb.append("</tbody></table>");
        if (totalPages > 1) {
            sb.append("<div class='pager'>");
            if (page > 1) {
                sb.append("<a href='/browse?token=").append(urlEncode(token))
                    .append("&path=").append(urlEncode(relPath))
                    .append("&page=").append(page - 1).append("'>&larr; Previous</a>");
            }
            sb.append("<span>Page ").append(page).append(" / ").append(totalPages).append("</span>");
            if (page < totalPages) {
                sb.append("<a href='/browse?token=").append(urlEncode(token))
                    .append("&path=").append(urlEncode(relPath))
                    .append("&page=").append(page + 1).append("'>Next &rarr;</a>");
            }
            sb.append("</div>");
        }
        sb.append("</div></body></html>");
        return sb.toString();
    }

    /**
     * Discovers eligible Wi-Fi / Ethernet LAN IPv4 interfaces, explicitly excluding
     * cellular, VPN, loopback, link-local, and virtual interfaces.
     */
    public static List<LanInterfaceInfo> discoverEligibleLanInterfaces() {
        List<LanInterfaceInfo> candidates = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface nif = ifaces.nextElement();
                if (!nif.isUp() || nif.isLoopback() || nif.isVirtual() || nif.isPointToPoint()) {
                    continue;
                }
                String name = nif.getName() != null ? nif.getName().toLowerCase(Locale.US) : "";
                if (isExcludedInterfaceName(name)) {
                    continue;
                }
                int priority = interfacePriority(name);
                if (priority < 0) {
                    continue;
                }
                Enumeration<InetAddress> addrs = nif.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (!(addr instanceof Inet4Address)) continue;
                    if (addr.isLoopbackAddress() || addr.isLinkLocalAddress() || addr.isAnyLocalAddress() || addr.isMulticastAddress()) {
                        continue;
                    }
                    if (!isPrivateLanIpv4((Inet4Address) addr)) {
                        continue;
                    }
                    candidates.add(new LanInterfaceInfo(nif.getName(), (Inet4Address) addr, priority));
                }
            }
        } catch (Exception ignored) {}

        candidates.sort(Comparator.comparingInt((LanInterfaceInfo info) -> info.priority));
        return candidates;
    }

    public static boolean isExcludedInterfaceName(String lowerName) {
        if (lowerName == null || lowerName.isEmpty()) return true;
        return lowerName.startsWith("lo")
            || lowerName.startsWith("tun")
            || lowerName.startsWith("tap")
            || lowerName.startsWith("ppp")
            || lowerName.startsWith("wg")
            || lowerName.startsWith("utun")
            || lowerName.startsWith("ipsec")
            || lowerName.startsWith("rmnet")
            || lowerName.startsWith("v4-rmnet")
            || lowerName.startsWith("ccmni")
            || lowerName.startsWith("pdp")
            || lowerName.startsWith("wwan")
            || lowerName.startsWith("seth_lte")
            || lowerName.startsWith("docker")
            || lowerName.startsWith("veth")
            || lowerName.startsWith("br-")
            || lowerName.startsWith("dummy");
    }

    private static int interfacePriority(String lowerName) {
        if (lowerName.startsWith("wlan") || lowerName.startsWith("wifi") || lowerName.startsWith("swlan")) {
            return 0;
        }
        if (lowerName.startsWith("ap") || lowerName.startsWith("softap")) {
            return 1;
        }
        if (lowerName.startsWith("eth") || lowerName.startsWith("en")) {
            return 2;
        }
        return -1;
    }

    public static boolean isPrivateLanIpv4(Inet4Address addr) {
        byte[] b = addr.getAddress();
        if (b == null || b.length != 4) return false;
        int b0 = b[0] & 0xFF;
        int b1 = b[1] & 0xFF;
        if (b0 == 192 && b1 == 168) return true;
        if (b0 == 10) return true;
        return b0 == 172 && b1 >= 16 && b1 <= 31;
    }

    private static boolean isAddressStillActive(String ip) {
        for (LanInterfaceInfo info : discoverEligibleLanInterfaces()) {
            if (ip.equals(info.address.getHostAddress())) {
                return true;
            }
        }
        return false;
    }

    private boolean isIpRateLimited(String clientIp) {
        AuthFailWindow window = failedAuthByIp.get(clientIp);
        if (window == null) return false;
        long now = System.currentTimeMillis();
        synchronized (window) {
            if (now - window.windowStartMs > AUTH_WINDOW_MS) {
                window.failures = 0;
                window.windowStartMs = now;
                return false;
            }
            return window.failures >= MAX_AUTH_FAILURES_PER_MINUTE;
        }
    }

    private void recordAuthFailure(String clientIp) {
        long now = System.currentTimeMillis();
        if (failedAuthByIp.size() > 256) {
            failedAuthByIp.clear();
        }
        AuthFailWindow window = failedAuthByIp.computeIfAbsent(clientIp, k -> {
            AuthFailWindow w = new AuthFailWindow();
            w.windowStartMs = now;
            w.failures = 0;
            return w;
        });
        synchronized (window) {
            if (now - window.windowStartMs > AUTH_WINDOW_MS) {
                window.windowStartMs = now;
                window.failures = 1;
            } else {
                window.failures++;
            }
        }
    }

    private static final class LineReadResult {
        final String line;
        final int byteLength;
        final boolean tooLong;
        final boolean eof;

        LineReadResult(String line, int byteLength, boolean tooLong, boolean eof) {
            this.line = line;
            this.byteLength = byteLength;
            this.tooLong = tooLong;
            this.eof = eof;
        }
    }

    private static LineReadResult readBoundedLine(InputStream in, int maxBytes) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream(128);
        int count = 0;
        int b;
        while ((b = in.read()) != -1) {
            count++;
            if (b == '\n') {
                byte[] raw = baos.toByteArray();
                int len = raw.length;
                if (len > 0 && raw[len - 1] == '\r') {
                    len--;
                }
                return new LineReadResult(new String(raw, 0, len, StandardCharsets.ISO_8859_1), count, false, false);
            }
            if (count > maxBytes) {
                return new LineReadResult("", count, true, false);
            }
            baos.write(b);
        }
        if (count == 0) {
            return new LineReadResult("", 0, false, true);
        }
        byte[] raw = baos.toByteArray();
        int len = raw.length;
        if (len > 0 && raw[len - 1] == '\r') {
            len--;
        }
        return new LineReadResult(new String(raw, 0, len, StandardCharsets.ISO_8859_1), count, false, false);
    }

    private static void sendQuickErrorAndClose(Socket client, int status, String reason, String body) {
        try {
            client.setSoTimeout(2000);
            writeTextResponse(client.getOutputStream(), status, reason, body);
        } catch (IOException ignored) {
        } finally {
            closeQuietly(client);
        }
    }

    private static void writeTextResponse(OutputStream out, int status, String reason, String message) throws IOException {
        writeTextResponse(out, status, reason, message, Collections.emptyMap());
    }

    private static void writeTextResponse(
        OutputStream out,
        int status,
        String reason,
        String message,
        Map<String, String> extraHeaders
    ) throws IOException {
        byte[] body = (message + "\n").getBytes(StandardCharsets.UTF_8);
        StringBuilder sb = new StringBuilder(256);
        sb.append("HTTP/1.1 ").append(status).append(" ").append(reason).append("\r\n");
        sb.append("Content-Type: text/plain; charset=utf-8\r\n");
        sb.append("Content-Length: ").append(body.length).append("\r\n");
        sb.append("X-Content-Type-Options: nosniff\r\n");
        sb.append("Referrer-Policy: no-referrer\r\n");
        sb.append("Cache-Control: no-store\r\n");
        for (Map.Entry<String, String> e : extraHeaders.entrySet()) {
            sb.append(e.getKey()).append(": ").append(e.getValue()).append("\r\n");
        }
        sb.append("Connection: close\r\n\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));
        out.write(body);
        out.flush();
    }

    private static File resolveConfinedTarget(File root, String rawRel) {
        try {
            String normalized = normalizeRelPath(rawRel);
            File candidate = normalized.isEmpty() ? root : new File(root, normalized);
            File canonicalCandidate = candidate.getCanonicalFile();
            if (!isFileStrictlyWithinRoot(root, canonicalCandidate)) {
                return null;
            }
            return canonicalCandidate;
        } catch (Exception e) {
            return null;
        }
    }

    public static boolean isFileStrictlyWithinRoot(File canonicalRoot, File candidate) {
        try {
            File canonRoot = canonicalRoot.getCanonicalFile();
            File canonTarget = candidate.getCanonicalFile();
            String rootPath = canonRoot.getPath();
            String targetPath = canonTarget.getPath();
            return targetPath.equals(rootPath) || targetPath.startsWith(rootPath + File.separator);
        } catch (Exception e) {
            return false;
        }
    }

    private static String normalizeRelPath(String raw) {
        if (raw == null || raw.trim().isEmpty()) return "";
        String cleaned = raw.replace('\\', '/').trim();
        while (cleaned.startsWith("/")) cleaned = cleaned.substring(1);
        String[] parts = cleaned.split("/");
        List<String> safe = new ArrayList<>();
        for (String p : parts) {
            if (p.isEmpty() || ".".equals(p)) continue;
            if ("..".equals(p) || p.indexOf('\0') >= 0) {
                throw new SecurityException("Path traversal rejected.");
            }
            safe.add(p);
        }
        return String.join("/", safe);
    }

    private static Map<String, String> parseQueryParams(String query) {
        Map<String, String> map = new HashMap<>();
        if (query == null || query.isEmpty()) return map;
        String[] pairs = query.split("&");
        for (String pair : pairs) {
            if (pair.isEmpty()) continue;
            int eq = pair.indexOf('=');
            try {
                if (eq >= 0) {
                    String k = URLDecoder.decode(pair.substring(0, eq), "UTF-8");
                    String v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                    map.put(k, v);
                } else {
                    map.put(URLDecoder.decode(pair, "UTF-8"), "");
                }
            } catch (Exception ignored) {}
        }
        return map;
    }

    private static String extractBearerToken(String authHeader) {
        if (authHeader == null) return null;
        if (authHeader.regionMatches(true, 0, "Bearer ", 0, 7)) {
            return authHeader.substring(7).trim();
        }
        return null;
    }

    private static boolean isTokenMatch(String expected, String provided) {
        if (expected == null || provided == null || expected.isEmpty() || provided.isEmpty()) {
            return false;
        }
        byte[] a = expected.getBytes(StandardCharsets.UTF_8);
        byte[] b = provided.getBytes(StandardCharsets.UTF_8);
        return MessageDigest.isEqual(a, b);
    }

    private static String generateToken() {
        byte[] bytes = new byte[24];
        new SecureRandom().nextBytes(bytes);
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b & 0xFF));
        }
        return sb.toString();
    }

    private static int parsePositiveInt(String val, int fallback) {
        if (val == null || val.isEmpty()) return fallback;
        try {
            int parsed = Integer.parseInt(val.trim());
            return parsed > 0 ? parsed : fallback;
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private static String sanitizeDispositionName(String name) {
        if (name == null || name.isEmpty()) return "download.bin";
        return name.replaceAll("[\\r\\n\"\\\\/]", "_");
    }

    private static String urlEncode(String val) {
        try {
            return URLEncoder.encode(val == null ? "" : val, "UTF-8").replace("+", "%20");
        } catch (Exception e) {
            return "";
        }
    }

    private static String escapeHtml(String s) {
        if (s == null) return "";
        return s.replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace("\"", "&quot;")
            .replace("'", "&#39;");
    }

    private static String formatSize(long bytes) {
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024 * 1024) return String.format(Locale.US, "%.1f KB", bytes / 1024.0);
        if (bytes < 1024L * 1024L * 1024L) return String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0));
        return String.format(Locale.US, "%.2f GB", bytes / (1024.0 * 1024.0 * 1024.0));
    }

    private static void closeQuietly(Socket socket) {
        if (socket != null) {
            try {
                socket.close();
            } catch (IOException ignored) {}
        }
    }
}
