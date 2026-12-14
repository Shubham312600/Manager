package com.nexus.filemanager;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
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
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Hardened embedded LAN HTTP file sharing server for ZManager Android.
 *
 * Explicit sharing modes:
 * - send_only:    Read-only browsing & downloading (GET/HEAD only; POST /upload returns 405).
 * - receive_only: Authenticated uploads only (POST /upload + upload page on /; GET /download and /browse return 403).
 * - two_way:      Authenticated browsing, downloading, AND streaming uploads.
 *
 * Security & reliability invariants:
 * - Binds directly to the active Wi-Fi/LAN IPv4 interface; rejects cellular, VPN,
 *   loopback, and link-local interfaces in production mode.
 * - Bounded ThreadPoolExecutor with bounded queue (returns 503 Service Unavailable on saturation).
 * - Strict request-line (2 KB), header count (32), and total header bytes (8 KB) limits.
 * - Distinct header-read timeout (5 s) and transfer idle timeout (30 s).
 * - Rotated 192-bit random session token compared in constant time; revoked on stop.
 * - Idle session expiry (15 min) + configurable total TTL + per-IP failed-token throttling.
 * - Streaming uploads with 256 MB cap, concurrency cap (3), temp-file staging, fsync,
 *   SHA-256 verification (optional X-Content-SHA256 header), non-overwriting atomic commit,
 *   and temp-file cleanup on any error/abort.
 * - Paginated directory listings (100 entries/page, max 2000 scanned) with symlink-escape filtering.
 * - Streaming downloads with 512 MB transfer cap and immediate cancellation on stop/expiry.
 * - Secret-free: never logs tokens, query strings, credentials, or private paths.
 * - Lifecycle: stops cleanly when MainActivity is destroyed (no invisible background server).
 */
public final class LanShareServer {

    public static final String MODE_SEND_ONLY = "send_only";
    public static final String MODE_RECEIVE_ONLY = "receive_only";
    public static final String MODE_TWO_WAY = "two_way";

    public static final int DEFAULT_PORT = 8095;
    public static final int MAX_CONCURRENT_CONNECTIONS = 6;
    public static final int MAX_QUEUED_CONNECTIONS = 8;
    public static final int MAX_CONCURRENT_UPLOADS = 3;
    public static final int MAX_REQUEST_LINE_BYTES = 2048;
    public static final int MAX_HEADER_COUNT = 32;
    public static final int MAX_TOTAL_HEADER_BYTES = 8192;
    public static final int HEADER_READ_TIMEOUT_MS = 5_000;
    public static final int TRANSFER_IDLE_TIMEOUT_MS = 30_000;
    public static final long IDLE_SESSION_TIMEOUT_MS = 15L * 60L * 1000L;
    public static final long MAX_DOWNLOAD_FILE_BYTES = 512L * 1024L * 1024L;
    public static final long MAX_UPLOAD_FILE_BYTES = 256L * 1024L * 1024L;
    public static final int PAGE_SIZE = 100;
    public static final int MAX_DIRECTORY_SCAN = 2000;
    public static final int MAX_AUTH_FAILURES_PER_MINUTE = 8;
    public static final long AUTH_WINDOW_MS = 60_000L;
    public static final int MAX_TRACKED_PEERS = 32;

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

    private static final class PeerRecord {
        final String ip;
        final String userAgent;
        volatile long lastSeenAt;

        PeerRecord(String ip, String userAgent, long lastSeenAt) {
            this.ip = ip;
            this.userAgent = userAgent;
            this.lastSeenAt = lastSeenAt;
        }
    }

    private final AtomicBoolean running = new AtomicBoolean(false);
    private final AtomicInteger requestsCount = new AtomicInteger(0);
    private final AtomicInteger downloadsCount = new AtomicInteger(0);
    private final AtomicInteger uploadsCount = new AtomicInteger(0);
    private final AtomicLong uploadedBytesTotal = new AtomicLong(0L);
    private final AtomicInteger activeConnections = new AtomicInteger(0);
    private final AtomicInteger activeUploads = new AtomicInteger(0);
    private final Set<Socket> activeSockets = Collections.newSetFromMap(new ConcurrentHashMap<Socket, Boolean>());
    private final ConcurrentHashMap<String, AuthFailWindow> failedAuthByIp = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, PeerRecord> connectedPeers = new ConcurrentHashMap<>();

    private volatile ServerSocket serverSocket;
    private volatile Thread acceptThread;
    private volatile ThreadPoolExecutor workerPool;
    private volatile File shareRoot;
    private volatile String shareLabel;
    private volatile String shareMode = MODE_SEND_ONLY;
    private volatile String sessionToken;
    private volatile int boundPort;
    private volatile String activeInterfaceName;
    private volatile String boundAddress;
    private volatile boolean loopbackOnlyTestBind;
    private volatile long startedAt;
    private volatile long expiresAt;
    private volatile long lastActivityAt;

    public static String normalizeMode(String rawMode) {
        if (rawMode == null || rawMode.trim().isEmpty()) {
            return MODE_SEND_ONLY;
        }
        String lower = rawMode.trim().toLowerCase(Locale.US);
        if (MODE_SEND_ONLY.equals(lower) || "read_only".equals(lower)) {
            return MODE_SEND_ONLY;
        }
        if (MODE_RECEIVE_ONLY.equals(lower)) {
            return MODE_RECEIVE_ONLY;
        }
        if (MODE_TWO_WAY.equals(lower)) {
            return MODE_TWO_WAY;
        }
        throw new IllegalArgumentException(
            "Invalid LAN Share mode. Expected send_only, receive_only, or two_way."
        );
    }

    public static boolean isUploadAllowedForMode(String mode) {
        return MODE_RECEIVE_ONLY.equals(mode) || MODE_TWO_WAY.equals(mode);
    }

    public static boolean isDownloadAllowedForMode(String mode) {
        return MODE_SEND_ONLY.equals(mode) || MODE_TWO_WAY.equals(mode);
    }

    public synchronized JSONObject start(File rootDir, String label, int preferredPort, int ttlMinutes) throws Exception {
        return start(rootDir, label, preferredPort, ttlMinutes, MODE_SEND_ONLY);
    }

    public synchronized JSONObject start(
        File rootDir,
        String label,
        int preferredPort,
        int ttlMinutes,
        String mode
    ) throws Exception {
        List<LanInterfaceInfo> lanInterfaces = discoverEligibleLanInterfaces();
        if (lanInterfaces.isEmpty()) {
            throw new IllegalStateException(
                "No active Wi-Fi or local LAN interface found. Connect to a trusted Wi-Fi network before starting LAN Share."
            );
        }
        LanInterfaceInfo primaryIface = lanInterfaces.get(0);
        return startInternal(rootDir, label, preferredPort, ttlMinutes, mode, primaryIface.address, primaryIface.name, false);
    }

    /**
     * Loopback-bound startup exclusively for deterministic JVM unit tests.
     * Not exposed over the WebView JavaScript bridge.
     */
    public synchronized JSONObject startForLoopbackTest(
        File rootDir,
        String label,
        int preferredPort,
        int ttlMinutes,
        String mode
    ) throws Exception {
        InetAddress loopback = InetAddress.getByName("127.0.0.1");
        return startInternal(rootDir, label, preferredPort, ttlMinutes, mode, loopback, "lo", true);
    }

    int getBoundPortForTest() {
        return this.boundPort;
    }

    String getSessionTokenForTest() {
        return this.sessionToken;
    }

    String getShareModeForTest() {
        return this.shareMode;
    }

    private synchronized JSONObject startInternal(
        File rootDir,
        String label,
        int preferredPort,
        int ttlMinutes,
        String rawMode,
        InetAddress bindInet,
        String ifaceName,
        boolean isLoopbackTest
    ) throws Exception {
        stop();

        String normalizedMode = normalizeMode(rawMode);
        if (rootDir == null || !rootDir.exists() || !rootDir.isDirectory() || !rootDir.canRead()) {
            throw new IllegalArgumentException("Selected share folder does not exist or is not readable.");
        }
        if (isUploadAllowedForMode(normalizedMode) && !rootDir.canWrite()) {
            throw new IllegalArgumentException(
                "Selected share folder is not writable. Choose a writable folder for receive or two-way LAN sharing."
            );
        }

        File canonicalRoot = rootDir.getCanonicalFile();
        int clampedTtl = Math.max(1, Math.min(120, ttlMinutes <= 0 ? 15 : ttlMinutes));
        int candidatePort = (preferredPort >= 1024 && preferredPort <= 65535)
            ? preferredPort
            : (preferredPort == 0 ? 0 : DEFAULT_PORT);

        ServerSocket ss = null;
        if (candidatePort == 0) {
            ss = new ServerSocket(0, 16, bindInet);
        } else {
            for (int attempt = 0; attempt < 15; attempt++) {
                try {
                    ss = new ServerSocket(candidatePort, 16, bindInet);
                    break;
                } catch (IOException busy) {
                    candidatePort = (candidatePort >= 65530) ? DEFAULT_PORT + attempt + 1 : candidatePort + 1;
                }
            }
            if (ss == null) {
                ss = new ServerSocket(0, 16, bindInet);
            }
        }

        this.serverSocket = ss;
        this.boundPort = ss.getLocalPort();
        this.activeInterfaceName = ifaceName;
        this.boundAddress = bindInet.getHostAddress();
        this.loopbackOnlyTestBind = isLoopbackTest;
        this.shareRoot = canonicalRoot;
        this.shareLabel = (label == null || label.trim().isEmpty()) ? canonicalRoot.getName() : label.trim();
        this.shareMode = normalizedMode;
        this.sessionToken = generateToken();
        this.startedAt = System.currentTimeMillis();
        this.lastActivityAt = this.startedAt;
        this.expiresAt = this.startedAt + (clampedTtl * 60_000L);
        this.requestsCount.set(0);
        this.downloadsCount.set(0);
        this.uploadsCount.set(0);
        this.uploadedBytesTotal.set(0L);
        this.activeConnections.set(0);
        this.activeUploads.set(0);
        this.failedAuthByIp.clear();
        this.connectedPeers.clear();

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
        this.shareMode = MODE_SEND_ONLY;
        this.boundPort = 0;
        this.activeInterfaceName = null;
        this.boundAddress = null;
        this.loopbackOnlyTestBind = false;
        this.startedAt = 0L;
        this.expiresAt = 0L;
        this.lastActivityAt = 0L;
        this.activeConnections.set(0);
        this.activeUploads.set(0);
        this.failedAuthByIp.clear();
        this.connectedPeers.clear();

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
        if (active && boundAddress != null && !loopbackOnlyTestBind) {
            if (!isAddressStillActive(boundAddress)) {
                stop();
                active = false;
                networkChanged = true;
            }
        }

        String currentMode = active ? this.shareMode : MODE_SEND_ONLY;
        boolean uploadAllowed = active && isUploadAllowedForMode(currentMode);

        JSONObject obj = new JSONObject();
        try {
            obj.put("active", active);
            obj.put("mode", currentMode);
            obj.put("readOnly", !uploadAllowed);
            obj.put("allowUpload", uploadAllowed);
            obj.put(
                "unencryptedWarning",
                uploadAllowed
                    ? "HTTP LAN Share is unencrypted with authenticated uploads enabled (" + currentMode + "). Use only on a trusted local Wi-Fi network."
                    : "HTTP LAN Share is unencrypted. Use only on a trusted local Wi-Fi network."
            );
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
                obj.put("bindMode", "stopped");
                obj.put("startedAt", JSONObject.NULL);
                obj.put("expiresAt", JSONObject.NULL);
                obj.put("idleTimeoutMinutes", IDLE_SESSION_TIMEOUT_MS / 60_000L);
                obj.put("downloadsCount", downloadsCount.get());
                obj.put("uploadsCount", uploadsCount.get());
                obj.put("requestsCount", requestsCount.get());
                obj.put("connectedPeers", new JSONArray());
                obj.put("activeConnections", 0);
                return obj;
            }

            String primaryUrl = "http://" + boundAddress + ":" + boundPort + "/?token=" + sessionToken;
            JSONArray urlArr = new JSONArray();
            urlArr.put(primaryUrl);

            JSONArray peersArr = new JSONArray();
            List<PeerRecord> peerList = new ArrayList<>(connectedPeers.values());
            Collections.sort(peerList, (a, b) -> Long.compare(b.lastSeenAt, a.lastSeenAt));
            for (PeerRecord peer : peerList) {
                JSONObject pObj = new JSONObject();
                pObj.put("ip", peer.ip);
                pObj.put("userAgent", peer.userAgent);
                pObj.put("lastSeenAt", peer.lastSeenAt);
                peersArr.put(pObj);
            }

            obj.put("folderPath", shareLabel != null ? shareLabel : "");
            obj.put("port", boundPort);
            obj.put("token", sessionToken);
            obj.put("urls", urlArr);
            obj.put("primaryUrl", primaryUrl);
            obj.put("activeInterface", activeInterfaceName);
            obj.put("bindAddress", boundAddress);
            obj.put("bindMode", loopbackOnlyTestBind ? "loopback_only" : "interface_bound");
            obj.put("startedAt", startedAt);
            obj.put("expiresAt", expiresAt);
            obj.put("idleTimeoutMinutes", IDLE_SESSION_TIMEOUT_MS / 60_000L);
            obj.put("downloadsCount", downloadsCount.get());
            obj.put("uploadsCount", uploadsCount.get());
            obj.put("requestsCount", requestsCount.get());
            obj.put("connectedPeers", peersArr);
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

            String mode = this.shareMode;
            boolean uploadAllowed = isUploadAllowedForMode(mode);
            boolean downloadAllowed = isDownloadAllowedForMode(mode);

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

            if (!"GET".equals(method) && !"HEAD".equals(method) && !(uploadAllowed && "POST".equals(method))) {
                // Drain small unread request bodies before closing so HTTP clients receive 405 cleanly without TCP RST
                String rawLen = headers.get("content-length");
                if (rawLen != null && !rawLen.isEmpty()) {
                    try {
                        long bodyLen = Long.parseLong(rawLen.trim());
                        if (bodyLen > 0 && bodyLen <= 65536) {
                            byte[] drainBuf = new byte[4096];
                            long left = bodyLen;
                            while (left > 0) {
                                int n = in.read(drainBuf, 0, (int) Math.min(drainBuf.length, left));
                                if (n == -1) break;
                                left -= n;
                            }
                        }
                    } catch (Exception ignored) {}
                }
                String allowHeader = uploadAllowed ? "GET, HEAD, POST" : "GET, HEAD";
                writeTextResponse(
                    out,
                    405,
                    "Method Not Allowed",
                    uploadAllowed
                        ? "Only GET, HEAD, and POST requests are permitted."
                        : "LAN Share is currently in send-only (read-only) mode. Uploads are disabled.",
                    Collections.singletonMap("Allow", allowHeader)
                );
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

            // 4. Constant-time session token verification (Bearer / X-Share-Token / query fallback)
            String presentedToken = extractBearerToken(headers.get("authorization"));
            if (presentedToken == null || presentedToken.isEmpty()) {
                presentedToken = headers.get("x-share-token");
            }
            if (presentedToken == null || presentedToken.isEmpty()) {
                presentedToken = queryParams.get("token");
            }
            String activeToken = this.sessionToken;
            if (!isTokenMatch(activeToken, presentedToken)) {
                recordAuthFailure(clientIp);
                writeTextResponse(out, 401, "Unauthorized", "Valid session token is required.");
                return;
            }

            // Authenticated request refreshes idle window & records peer
            this.lastActivityAt = System.currentTimeMillis();
            requestsCount.incrementAndGet();
            recordPeer(clientIp, headers.get("user-agent"));

            File root = this.shareRoot;
            if (root == null) {
                writeTextResponse(out, 503, "Service Unavailable", "Share root unavailable.");
                return;
            }

            // 5. Switch to transfer timeout
            client.setSoTimeout(TRANSFER_IDLE_TIMEOUT_MS);

            if ("POST".equals(method)) {
                if (!uploadAllowed || !"/upload".equals(pathPart)) {
                    writeTextResponse(
                        out,
                        405,
                        "Method Not Allowed",
                        "Uploads are only accepted at POST /upload when receive or two-way mode is enabled.",
                        Collections.singletonMap("Allow", uploadAllowed ? "GET, HEAD, POST" : "GET, HEAD")
                    );
                    return;
                }
                handleStreamingUpload(in, out, root, headers, queryParams, sawTransferEncoding);
                return;
            }

            boolean headOnly = "HEAD".equals(method);

            if ("/download".equals(pathPart)) {
                if (!downloadAllowed) {
                    writeTextResponse(out, 403, "Forbidden", "Downloads are disabled in receive-only mode.");
                    return;
                }
                String rel = queryParams.get("path");
                if (rel == null || rel.isEmpty()) {
                    rel = queryParams.get("file");
                }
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

            if ("/browse".equals(pathPart) && !downloadAllowed) {
                writeTextResponse(out, 403, "Forbidden", "Directory browsing is disabled in receive-only mode.");
                return;
            }

            if ("/".equals(pathPart) || "/browse".equals(pathPart)) {
                if (!downloadAllowed) {
                    String html = renderReceiveOnlyHtml(activeToken);
                    writeHtmlResponse(out, html, headOnly, true);
                    return;
                }
                String rel = queryParams.get("path");
                if (rel == null || rel.isEmpty()) {
                    rel = queryParams.get("dir");
                }
                int page = parsePositiveInt(queryParams.get("page"), 1);
                File dir = (rel == null || rel.isEmpty()) ? root : resolveConfinedTarget(root, rel);
                if (dir == null || !dir.exists() || !dir.isDirectory()) {
                    writeTextResponse(out, 404, "Not Found", "Requested folder not found.");
                    return;
                }
                String normalizedRel = normalizeRelPath(rel);
                String html = renderDirectoryHtml(root, dir, normalizedRel, activeToken, page, uploadAllowed);
                writeHtmlResponse(out, html, headOnly, uploadAllowed);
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

    /**
     * Streams an authenticated upload directly to a temporary staging file inside shareRoot,
     * validates size and optional X-Content-SHA256 digest, and atomically commits to a unique
     * non-overwriting destination filename. Always cleans up temporary staging files on error.
     */
    private void handleStreamingUpload(
        BufferedInputStream in,
        OutputStream out,
        File root,
        Map<String, String> headers,
        Map<String, String> queryParams,
        boolean sawTransferEncoding
    ) throws IOException {
        if (sawTransferEncoding) {
            writeJsonResponse(out, 411, "Length Required", "{\"error\":\"Chunked uploads are not accepted; specify Content-Length.\"}");
            return;
        }
        String rawLength = headers.get("content-length");
        if (rawLength == null || rawLength.isEmpty()) {
            writeJsonResponse(out, 411, "Length Required", "{\"error\":\"Content-Length header is required for uploads.\"}");
            return;
        }
        long contentLength;
        try {
            contentLength = Long.parseLong(rawLength.trim());
        } catch (NumberFormatException e) {
            writeJsonResponse(out, 400, "Bad Request", "{\"error\":\"Invalid Content-Length header.\"}");
            return;
        }
        if (contentLength < 0) {
            writeJsonResponse(out, 400, "Bad Request", "{\"error\":\"Negative Content-Length rejected.\"}");
            return;
        }
        if (contentLength > MAX_UPLOAD_FILE_BYTES) {
            writeJsonResponse(
                out,
                413,
                "Payload Too Large",
                "{\"error\":\"Uploaded file exceeds the 256 MB LAN Share upload limit.\"}"
            );
            return;
        }

        String rawName = queryParams.get("name");
        if (rawName == null || rawName.isEmpty()) {
            rawName = headers.get("x-file-name");
            if (rawName != null && !rawName.isEmpty()) {
                try {
                    rawName = URLDecoder.decode(rawName, "UTF-8");
                } catch (Exception ignored) {}
            }
        }
        String safeName = sanitizeUploadFileName(rawName);
        if (safeName == null) {
            writeJsonResponse(
                out,
                400,
                "Bad Request",
                "{\"error\":\"Invalid or unsafe file name. Path separators and traversal segments are rejected.\"}"
            );
            return;
        }

        if (!root.exists() || !root.isDirectory() || !root.canWrite()) {
            writeJsonResponse(
                out,
                503,
                "Service Unavailable",
                "{\"error\":\"Share destination folder is no longer accessible or writable.\"}"
            );
            return;
        }

        if (activeUploads.incrementAndGet() > MAX_CONCURRENT_UPLOADS) {
            activeUploads.decrementAndGet();
            writeJsonResponse(
                out,
                503,
                "Service Unavailable",
                "{\"error\":\"Too many concurrent uploads in progress. Retry shortly.\"}"
            );
            return;
        }

        File tmpFile = new File(root, ".zm_upload_" + UUID.randomUUID().toString() + ".tmp");
        boolean committed = false;
        try {
            if (!isFileStrictlyWithinRoot(root, tmpFile)) {
                writeJsonResponse(out, 403, "Forbidden", "{\"error\":\"Upload target outside shared root.\"}");
                return;
            }
            MessageDigest sha256 = MessageDigest.getInstance("SHA-256");
            long remaining = contentLength;
            long received = 0L;
            byte[] buf = new byte[32768];
            try (FileOutputStream fos = new FileOutputStream(tmpFile)) {
                while (remaining > 0) {
                    if (!isRunning()) {
                        writeJsonResponse(out, 410, "Gone", "{\"error\":\"Share session stopped during upload.\"}");
                        return;
                    }
                    int toRead = (int) Math.min(buf.length, remaining);
                    int read = in.read(buf, 0, toRead);
                    if (read == -1) {
                        writeJsonResponse(out, 400, "Bad Request", "{\"error\":\"Upload stream truncated before Content-Length completed.\"}");
                        return;
                    }
                    received += read;
                    if (received > MAX_UPLOAD_FILE_BYTES) {
                        writeJsonResponse(out, 413, "Payload Too Large", "{\"error\":\"Uploaded payload exceeded 256 MB cap.\"}");
                        return;
                    }
                    fos.write(buf, 0, read);
                    sha256.update(buf, 0, read);
                    remaining -= read;
                    this.lastActivityAt = System.currentTimeMillis();
                }
                fos.flush();
                try {
                    fos.getFD().sync();
                } catch (IOException ignored) {}
            }

            String actualSha256 = toHex(sha256.digest());
            String expectedSha256 = headers.get("x-content-sha256");
            if (expectedSha256 != null && !expectedSha256.trim().isEmpty()) {
                if (!actualSha256.equalsIgnoreCase(expectedSha256.trim())) {
                    writeJsonResponse(
                        out,
                        422,
                        "Unprocessable Entity",
                        "{\"error\":\"Uploaded file SHA-256 integrity verification failed.\"}"
                    );
                    return;
                }
            }

            File destFile = resolveNonOverwritingDest(root, safeName);
            if (destFile == null || !isFileStrictlyWithinRoot(root, destFile)) {
                writeJsonResponse(out, 403, "Forbidden", "{\"error\":\"Destination path escaped share folder.\"}");
                return;
            }
            if (!tmpFile.renameTo(destFile)) {
                writeJsonResponse(out, 500, "Internal Server Error", "{\"error\":\"Failed to commit uploaded file atomically.\"}");
                return;
            }
            committed = true;
            uploadsCount.incrementAndGet();
            uploadedBytesTotal.addAndGet(received);

            String escapedSavedName = destFile.getName()
                .replace("\\", "\\\\")
                .replace("\"", "\\\"");
            String jsonBody = "{\"ok\":true,\"savedName\":\"" + escapedSavedName
                + "\",\"bytes\":" + received
                + ",\"sha256\":\"" + actualSha256 + "\"}";
            writeJsonResponse(out, 201, "Created", jsonBody);
        } catch (Exception e) {
            writeJsonResponse(out, 500, "Internal Server Error", "{\"error\":\"Upload failed before completion.\"}");
        } finally {
            activeUploads.decrementAndGet();
            if (!committed && tmpFile.exists()) {
                // Always clean up partial/failed staging file
                //noinspection ResultOfMethodCallIgnored
                tmpFile.delete();
            }
        }
    }

    public static String sanitizeUploadFileName(String rawName) {
        if (rawName == null) return null;
        String trimmed = rawName.trim();
        if (trimmed.isEmpty() || trimmed.length() > 200) return null;
        if (trimmed.contains("/") || trimmed.contains("\\") || trimmed.indexOf('\0') >= 0
            || ".".equals(trimmed) || "..".equals(trimmed) || trimmed.contains("..")) {
            return null;
        }
        StringBuilder clean = new StringBuilder(trimmed.length());
        for (int i = 0; i < trimmed.length(); i++) {
            char c = trimmed.charAt(i);
            if (c <= 0x1F || c == 0x7F) return null;
            if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
                || c == '.' || c == '_' || c == '-' || c == ' ') {
                clean.append(c);
            } else {
                clean.append('_');
            }
        }
        String result = clean.toString().replaceAll("^\\.+", "").trim();
        if (result.isEmpty() || ".".equals(result) || "..".equals(result)) return null;
        return result;
    }

    private static synchronized File resolveNonOverwritingDest(File root, String fileName) {
        int dot = fileName.lastIndexOf('.');
        String stem = dot > 0 ? fileName.substring(0, dot) : fileName;
        String ext = dot > 0 ? fileName.substring(dot) : "";
        for (int i = 0; i < 1000; i++) {
            String candidateName = (i == 0) ? fileName : (stem + " (" + i + ")" + ext);
            File candidate = new File(root, candidateName);
            if (!candidate.exists()) {
                return candidate;
            }
        }
        return new File(root, stem + "_" + UUID.randomUUID().toString().substring(0, 8) + ext);
    }

    private void recordPeer(String ip, String userAgent) {
        if (ip == null || ip.isEmpty()) return;
        String ua = (userAgent == null || userAgent.isEmpty())
            ? "Browser"
            : userAgent.substring(0, Math.min(100, userAgent.length()));
        if (connectedPeers.size() >= MAX_TRACKED_PEERS && !connectedPeers.containsKey(ip)) {
            String oldestIp = null;
            long oldestTs = Long.MAX_VALUE;
            for (Map.Entry<String, PeerRecord> e : connectedPeers.entrySet()) {
                if (e.getValue().lastSeenAt < oldestTs) {
                    oldestTs = e.getValue().lastSeenAt;
                    oldestIp = e.getKey();
                }
            }
            if (oldestIp != null) connectedPeers.remove(oldestIp);
        }
        connectedPeers.put(ip, new PeerRecord(ip, ua, System.currentTimeMillis()));
    }

    private void writeHtmlResponse(OutputStream out, String html, boolean headOnly, boolean allowInlineScript) throws IOException {
        byte[] body = html.getBytes(StandardCharsets.UTF_8);
        String csp = allowInlineScript
            ? "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'"
            : "default-src 'none'; style-src 'unsafe-inline'";
        String headerBlock = "HTTP/1.1 200 OK\r\n"
            + "Content-Type: text/html; charset=utf-8\r\n"
            + "Content-Length: " + body.length + "\r\n"
            + "X-Content-Type-Options: nosniff\r\n"
            + "Referrer-Policy: no-referrer\r\n"
            + "Cache-Control: no-store\r\n"
            + "X-Frame-Options: DENY\r\n"
            + "Content-Security-Policy: " + csp + "\r\n"
            + "Connection: close\r\n\r\n";
        out.write(headerBlock.getBytes(StandardCharsets.US_ASCII));
        if (!headOnly) {
            out.write(body);
        }
        out.flush();
    }

    private void writeJsonResponse(OutputStream out, int status, String reason, String jsonBody) throws IOException {
        byte[] body = jsonBody.getBytes(StandardCharsets.UTF_8);
        String headerBlock = "HTTP/1.1 " + status + " " + reason + "\r\n"
            + "Content-Type: application/json; charset=utf-8\r\n"
            + "Content-Length: " + body.length + "\r\n"
            + "X-Content-Type-Options: nosniff\r\n"
            + "Referrer-Policy: no-referrer\r\n"
            + "Cache-Control: no-store\r\n"
            + "Connection: close\r\n\r\n";
        out.write(headerBlock.getBytes(StandardCharsets.US_ASCII));
        out.write(body);
        out.flush();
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

    private String renderUploadWidgetHtml(String token, boolean reloadOnComplete) {
        return "<section class='upload'>"
            + "<div class='utitle'>Send File to Device (Max 256 MB &middot; Non-Overwriting)</div>"
            + "<div class='urow'><input id='f' type='file'><button id='b' type='button'>Upload File</button></div>"
            + "<div id='st' class='ustatus'></div>"
            + "<script>(function(){"
            + "var btn=document.getElementById('b'),fi=document.getElementById('f'),st=document.getElementById('st');"
            + "btn.onclick=async function(){"
            + "if(!fi.files||!fi.files[0]){st.textContent='Choose a file first.';return;}"
            + "var file=fi.files[0];"
            + "if(file.size>" + MAX_UPLOAD_FILE_BYTES + "){st.textContent='File exceeds 256 MB upload limit.';return;}"
            + "btn.disabled=true;st.textContent='Uploading '+file.name+' ('+file.size+' bytes)...';"
            + "try{"
            + "var res=await fetch('/upload?name='+encodeURIComponent(file.name),{"
            + "method:'POST',headers:{'Authorization':'Bearer " + escapeHtml(token) + "'},body:file});"
            + "var data=await res.json();"
            + "if(!res.ok){st.textContent='Upload failed: '+(data.error||res.status);btn.disabled=false;return;}"
            + "st.textContent='Saved as '+data.savedName+' ('+data.bytes+' bytes, SHA-256 '+data.sha256.slice(0,12)+'...).';"
            + (reloadOnComplete ? "setTimeout(function(){location.reload();},700);" : "fi.value='';btn.disabled=false;")
            + "}catch(e){st.textContent='Upload interrupted or connection lost.';btn.disabled=false;}"
            + "};})();</script></section>";
    }

    private String renderReceiveOnlyHtml(String token) {
        StringBuilder sb = new StringBuilder(2048);
        sb.append("<!doctype html><html><head><meta charset='utf-8'>")
            .append("<meta name='viewport' content='width=device-width,initial-scale=1'>")
            .append("<title>ZManager LAN Receive — /").append(escapeHtml(shareLabel != null ? shareLabel : "")).append("</title>")
            .append("<style>body{font-family:system-ui,sans-serif;background:#0b1120;color:#e2e8f0;margin:0;padding:20px;}")
            .append(".wrap{max-width:720px;margin:0 auto;}h1{font-size:18px;margin:0 0 6px;}")
            .append(".meta{color:#94a3b8;font-size:12px;margin-bottom:14px;}")
            .append(".warn{background:#451a03;border:1px solid #b45309;color:#fde68a;padding:8px 12px;border-radius:8px;font-size:12px;margin-bottom:14px;}")
            .append(".upload{background:#111827;border:1px solid #1f2937;border-radius:10px;padding:16px;}")
            .append(".utitle{font-weight:700;font-size:14px;margin-bottom:10px;}.urow{display:flex;gap:10px;flex-wrap:wrap;align-items:center;}")
            .append("button{background:#0284c7;color:#fff;border:none;border-radius:8px;padding:8px 14px;font-weight:600;cursor:pointer;}")
            .append("button:disabled{opacity:.5;}.ustatus{margin-top:10px;font-size:12px;color:#38bdf8;}</style></head><body><div class='wrap'>")
            .append("<h1>ZManager LAN Receive-Only Drop Box</h1>")
            .append("<div class='warn'>Unencrypted HTTP session on local network — receive-only mode (downloads and folder listing are disabled).</div>")
            .append("<div class='meta'>Destination folder: /").append(escapeHtml(shareLabel != null ? shareLabel : "")).append("</div>")
            .append(renderUploadWidgetHtml(token, false))
            .append("</div></body></html>");
        return sb.toString();
    }

    private String renderDirectoryHtml(
        File root,
        File dir,
        String relPath,
        String token,
        int requestedPage,
        boolean uploadAllowed
    ) {
        File[] rawChildren = dir.listFiles();
        List<File> safeChildren = new ArrayList<>();
        boolean truncatedScan = false;
        if (rawChildren != null) {
            for (File child : rawChildren) {
                if (child.getName().startsWith(".zm_upload_")) continue;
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

        Collections.sort(safeChildren, (a, b) -> {
            int dirCmp = Boolean.compare(!a.isDirectory(), !b.isDirectory());
            if (dirCmp != 0) return dirCmp;
            return a.getName().toLowerCase(Locale.US).compareTo(b.getName().toLowerCase(Locale.US));
        });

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
            .append(".upload{background:#111827;border:1px solid #1f2937;border-radius:10px;padding:14px;margin-bottom:14px;}")
            .append(".utitle{font-weight:700;font-size:13px;margin-bottom:8px;}.urow{display:flex;gap:10px;flex-wrap:wrap;align-items:center;}")
            .append("button{background:#0284c7;color:#fff;border:none;border-radius:8px;padding:7px 14px;font-weight:600;cursor:pointer;}")
            .append(".ustatus{margin-top:8px;font-size:12px;color:#38bdf8;}")
            .append("table{width:100%;border-collapse:collapse;background:#111827;border-radius:10px;overflow:hidden;}")
            .append("th,td{padding:10px 12px;border-bottom:1px solid #1f2937;text-align:left;font-size:13px;}")
            .append("a{color:#38bdf8;text-decoration:none;}a:hover{text-decoration:underline;}")
            .append(".pager{margin-top:14px;display:flex;gap:12px;align-items:center;font-size:12px;color:#94a3b8;}</style></head><body><div class='wrap'>");
        sb.append("<h1>ZManager ").append(uploadAllowed ? "Two-Way" : "Send-Only").append(" LAN Share</h1>");
        sb.append("<div class='warn'>Unencrypted HTTP session on local network — ")
            .append(uploadAllowed ? "two-way mode (download + authenticated upload)." : "send-only (read-only) mode.")
            .append("</div>");
        if (uploadAllowed) {
            sb.append(renderUploadWidgetHtml(token, true));
        }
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

        Collections.sort(candidates, (a, b) -> Integer.compare(a.priority, b.priority));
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
        AuthFailWindow window = failedAuthByIp.get(clientIp);
        if (window == null) {
            AuthFailWindow created = new AuthFailWindow();
            created.windowStartMs = now;
            created.failures = 0;
            AuthFailWindow existing = failedAuthByIp.putIfAbsent(clientIp, created);
            window = existing != null ? existing : created;
        }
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
        StringBuilder joined = new StringBuilder();
        for (int i = 0; i < safe.size(); i++) {
            if (i > 0) joined.append('/');
            joined.append(safe.get(i));
        }
        return joined.toString();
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
        return toHex(bytes);
    }

    private static String toHex(byte[] bytes) {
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
