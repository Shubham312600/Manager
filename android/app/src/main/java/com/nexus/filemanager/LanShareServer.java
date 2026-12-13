package com.nexus.filemanager;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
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
import java.util.List;
import java.util.Timer;
import java.util.TimerTask;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Lightweight, zero-dependency, read-only local Wi-Fi HTTP file share server for Android.
 * Enforces:
 * - 192-bit random session token validated with constant-time MessageDigest.isEqual
 * - Strict canonical directory confinement under the user-selected shared folder
 * - Read-only GET/HEAD access only
 * - Safe HTML escaping, Content-Disposition: attachment on downloads, CSP sandbox
 * - Automatic TTL shutdown and explicit stop() on Activity destruction
 */
public final class LanShareServer {
    private static final int MIN_PORT = 1024;
    private static final int MAX_PORT = 65535;
    private static final int MIN_TTL_MINUTES = 1;
    private static final int MAX_TTL_MINUTES = 240;

    private final Object lock = new Object();
    private ServerSocket serverSocket;
    private ExecutorService workerPool;
    private Thread acceptThread;
    private Timer expiryTimer;

    private volatile boolean active = false;
    private File rootDir = null;
    private String rootCanonicalPath = null;
    private String displayFolderPath = null;
    private int boundPort = 0;
    private String sessionToken = null;
    private long startedAt = 0L;
    private long expiresAt = 0L;
    private final AtomicInteger requestsCount = new AtomicInteger(0);
    private final AtomicInteger downloadsCount = new AtomicInteger(0);

    public JSONObject start(File folder, String displayPath, int requestedPort, int ttlMinutes) {
        synchronized (lock) {
            stopLocked();

            if (folder == null || !folder.exists() || !folder.isDirectory()) {
                return errorJson("Selected folder does not exist or is not a directory.");
            }

            int safePort = (requestedPort >= MIN_PORT && requestedPort <= MAX_PORT) ? requestedPort : 8095;
            int safeTtl = Math.max(MIN_TTL_MINUTES, Math.min(MAX_TTL_MINUTES, ttlMinutes > 0 ? ttlMinutes : 30));

            try {
                File canonicalRoot = folder.getCanonicalFile();
                ServerSocket sock = null;
                for (int attempt = 0; attempt < 20; attempt++) {
                    int candidatePort = safePort + attempt;
                    if (candidatePort > MAX_PORT) break;
                    try {
                        sock = new ServerSocket(candidatePort);
                        break;
                    } catch (IOException ignored) {
                        sock = null;
                    }
                }
                if (sock == null) {
                    sock = new ServerSocket(0);
                }

                this.serverSocket = sock;
                this.rootDir = canonicalRoot;
                this.rootCanonicalPath = canonicalRoot.getCanonicalPath();
                this.displayFolderPath = (displayPath == null || displayPath.isEmpty()) ? "/" : displayPath;
                this.boundPort = sock.getLocalPort();
                this.sessionToken = generateSecureTokenHex(24); // 192-bit token
                this.startedAt = System.currentTimeMillis();
                this.expiresAt = this.startedAt + (safeTtl * 60_000L);
                this.requestsCount.set(0);
                this.downloadsCount.set(0);
                this.active = true;
                this.workerPool = Executors.newFixedThreadPool(4);

                this.acceptThread = new Thread(this::acceptLoop, "ZManager-LanShare-Accept");
                this.acceptThread.setDaemon(true);
                this.acceptThread.start();

                this.expiryTimer = new Timer("ZManager-LanShare-TTL", true);
                this.expiryTimer.schedule(new TimerTask() {
                    @Override
                    public void run() {
                        stop();
                    }
                }, safeTtl * 60_000L);

                return statusJson();
            } catch (Exception e) {
                stopLocked();
                return errorJson(e.getMessage() != null ? e.getMessage() : "Unable to start LAN HTTP share server.");
            }
        }
    }

    public JSONObject stop() {
        synchronized (lock) {
            stopLocked();
            return statusJson();
        }
    }

    public JSONObject getStatus() {
        synchronized (lock) {
            if (active && expiresAt > 0 && System.currentTimeMillis() >= expiresAt) {
                stopLocked();
            }
            return statusJson();
        }
    }

    private void stopLocked() {
        active = false;
        if (expiryTimer != null) {
            try {
                expiryTimer.cancel();
            } catch (Exception ignored) {}
            expiryTimer = null;
        }
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (IOException ignored) {}
            serverSocket = null;
        }
        if (workerPool != null) {
            workerPool.shutdownNow();
            workerPool = null;
        }
        acceptThread = null;
        rootDir = null;
        rootCanonicalPath = null;
        displayFolderPath = null;
        boundPort = 0;
        sessionToken = null;
        startedAt = 0L;
        expiresAt = 0L;
    }

    private void acceptLoop() {
        while (active) {
            ServerSocket sock = this.serverSocket;
            if (sock == null || sock.isClosed()) break;
            try {
                Socket client = sock.accept();
                client.setSoTimeout(15000);
                ExecutorService pool = this.workerPool;
                if (pool != null && !pool.isShutdown()) {
                    pool.execute(() -> handleClient(client));
                } else {
                    client.close();
                }
            } catch (IOException ignored) {
                if (!active) break;
            }
        }
    }

    private void handleClient(Socket client) {
        try (Socket sock = client;
             BufferedReader reader = new BufferedReader(new InputStreamReader(sock.getInputStream(), StandardCharsets.UTF_8));
             OutputStream out = sock.getOutputStream()) {

            String requestLine = reader.readLine();
            if (requestLine == null || requestLine.trim().isEmpty()) return;

            String[] parts = requestLine.split(" ");
            if (parts.length < 2) {
                sendText(out, 400, "Bad Request", "Malformed HTTP request.");
                return;
            }
            String method = parts[0].toUpperCase();
            String rawTarget = parts[1];

            // Drain headers (bounded)
            String headerToken = null;
            String line;
            int headerCount = 0;
            while ((line = reader.readLine()) != null && !line.isEmpty() && headerCount < 64) {
                headerCount++;
                int colon = line.indexOf(':');
                if (colon > 0) {
                    String name = line.substring(0, colon).trim().toLowerCase();
                    if ("x-zmanager-token".equals(name)) {
                        headerToken = line.substring(colon + 1).trim();
                    }
                }
            }

            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                sendText(out, 405, "Method Not Allowed", "LAN Share is read-only (GET/HEAD only).");
                return;
            }

            if (!active || (expiresAt > 0 && System.currentTimeMillis() >= expiresAt)) {
                sendText(out, 410, "Gone", "LAN Share session has expired.");
                return;
            }

            requestsCount.incrementAndGet();

            String pathPart = rawTarget;
            String queryPart = "";
            int qIdx = rawTarget.indexOf('?');
            if (qIdx >= 0) {
                pathPart = rawTarget.substring(0, qIdx);
                queryPart = rawTarget.substring(qIdx + 1);
            }

            String token = headerToken != null ? headerToken : getQueryParam(queryPart, "token");
            if (!isTokenValid(token)) {
                sendText(out, 403, "Forbidden", "Valid session token is required.");
                return;
            }

            String relPath = decodeRelativePath(pathPart);
            if (relPath == null) {
                sendText(out, 400, "Bad Request", "Invalid path.");
                return;
            }

            File target = resolveConfinedTarget(relPath);
            if (target == null || !target.exists()) {
                sendText(out, 404, "Not Found", "Item not found.");
                return;
            }

            if (target.isDirectory()) {
                String html = renderDirectoryHtml(target, relPath, sessionToken);
                byte[] body = html.getBytes(StandardCharsets.UTF_8);
                sendResponse(out, 200, "OK", "text/html; charset=utf-8", body, "HEAD".equals(method), null);
            } else {
                downloadsCount.incrementAndGet();
                streamFile(out, target, "HEAD".equals(method));
            }
        } catch (Exception ignored) {
            // Connection closed by peer or timed out
        }
    }

    private boolean isTokenValid(String provided) {
        String expected = this.sessionToken;
        if (provided == null || expected == null) return false;
        byte[] a = provided.getBytes(StandardCharsets.UTF_8);
        byte[] b = expected.getBytes(StandardCharsets.UTF_8);
        return MessageDigest.isEqual(a, b);
    }

    private String getQueryParam(String query, String key) {
        if (query == null || query.isEmpty()) return null;
        for (String pair : query.split("&")) {
            int eq = pair.indexOf('=');
            if (eq <= 0) continue;
            String k = pair.substring(0, eq);
            if (key.equals(k)) {
                try {
                    return URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                } catch (Exception e) {
                    return pair.substring(eq + 1);
                }
            }
        }
        return null;
    }

    private String decodeRelativePath(String pathPart) {
        if (pathPart == null || pathPart.isEmpty() || "/".equals(pathPart)) return "";
        try {
            String decoded = URLDecoder.decode(pathPart, "UTF-8").replace('\\', '/');
            if (decoded.indexOf('\0') >= 0) return null;
            List<String> cleanSegments = new ArrayList<>();
            for (String seg : decoded.split("/")) {
                if (seg.isEmpty() || ".".equals(seg)) continue;
                if ("..".equals(seg)) return null;
                cleanSegments.add(seg);
            }
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < cleanSegments.size(); i++) {
                if (i > 0) sb.append('/');
                sb.append(cleanSegments.get(i));
            }
            return sb.toString();
        } catch (Exception e) {
            return null;
        }
    }

    private File resolveConfinedTarget(String relPath) {
        File root = this.rootDir;
        String canonicalRoot = this.rootCanonicalPath;
        if (root == null || canonicalRoot == null) return null;
        try {
            File candidate = relPath.isEmpty() ? root : new File(root, relPath);
            String canonicalTarget = candidate.getCanonicalPath();
            if (!canonicalTarget.equals(canonicalRoot)
                && !canonicalTarget.startsWith(canonicalRoot + File.separator)) {
                return null;
            }
            return candidate;
        } catch (IOException e) {
            return null;
        }
    }

    private void streamFile(OutputStream out, File file, boolean headOnly) throws IOException {
        String safeFileName = file.getName().replaceAll("[\"\\\\\\r\\n]", "_");
        String headers =
            "HTTP/1.1 200 OK\r\n" +
            "Content-Type: application/octet-stream\r\n" +
            "Content-Length: " + file.length() + "\r\n" +
            "Content-Disposition: attachment; filename=\"" + safeFileName + "\"\r\n" +
            "X-Content-Type-Options: nosniff\r\n" +
            "Cache-Control: no-store\r\n" +
            "Connection: close\r\n\r\n";
        out.write(headers.getBytes(StandardCharsets.UTF_8));
        if (!headOnly) {
            try (BufferedInputStream in = new BufferedInputStream(new FileInputStream(file), 32768)) {
                byte[] buf = new byte[32768];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                }
            }
        }
        out.flush();
    }

    private void sendText(OutputStream out, int code, String reason, String message) throws IOException {
        byte[] body = message.getBytes(StandardCharsets.UTF_8);
        sendResponse(out, code, reason, "text/plain; charset=utf-8", body, false, null);
    }

    private void sendResponse(
        OutputStream out,
        int code,
        String reason,
        String contentType,
        byte[] body,
        boolean headOnly,
        String extraHeaders
    ) throws IOException {
        StringBuilder sb = new StringBuilder();
        sb.append("HTTP/1.1 ").append(code).append(' ').append(reason).append("\r\n");
        sb.append("Content-Type: ").append(contentType).append("\r\n");
        sb.append("Content-Length: ").append(body.length).append("\r\n");
        sb.append("X-Content-Type-Options: nosniff\r\n");
        sb.append("Content-Security-Policy: sandbox; default-src 'none'; style-src 'unsafe-inline'\r\n");
        sb.append("Cache-Control: no-store\r\n");
        if (extraHeaders != null) sb.append(extraHeaders);
        sb.append("Connection: close\r\n\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.UTF_8));
        if (!headOnly && body.length > 0) {
            out.write(body);
        }
        out.flush();
    }

    private String renderDirectoryHtml(File dir, String relPath, String token) {
        File[] children = dir.listFiles();
        List<File> list = children != null ? new ArrayList<>(Arrays.asList(children)) : Collections.emptyList();
        list.sort(Comparator.comparing((File f) -> !f.isDirectory()).thenComparing(f -> f.getName().toLowerCase()));

        StringBuilder sb = new StringBuilder();
        sb.append("<!doctype html><html><head><meta charset=\"utf-8\">");
        sb.append("<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">");
        sb.append("<title>ZManager LAN Share</title>");
        sb.append("<style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:20px;}");
        sb.append("a{color:#38bdf8;text-decoration:none;}a:hover{text-decoration:underline;}");
        sb.append("table{width:100%;max-width:860px;border-collapse:collapse;margin-top:16px;}");
        sb.append("th,td{text-align:left;padding:10px;border-bottom:1px solid #1e293b;}</style></head><body>");
        sb.append("<h2>ZManager LAN Share &mdash; /").append(escapeHtml(relPath)).append("</h2>");

        if (!relPath.isEmpty()) {
            int slash = relPath.lastIndexOf('/');
            String parentRel = slash >= 0 ? relPath.substring(0, slash) : "";
            sb.append("<p><a href=\"/").append(encodePathForUrl(parentRel))
              .append("?token=").append(escapeHtml(token)).append("\">&larr; Parent Folder</a></p>");
        }

        sb.append("<table><thead><tr><th>Name</th><th>Size</th></tr></thead><tbody>");
        for (File child : list) {
            if (child.getName().startsWith(".")) continue;
            String childRel = relPath.isEmpty() ? child.getName() : (relPath + "/" + child.getName());
            String href = "/" + encodePathForUrl(childRel) + "?token=" + escapeHtml(token);
            sb.append("<tr><td><a href=\"").append(href).append("\">")
              .append(escapeHtml(child.getName())).append(child.isDirectory() ? "/" : "")
              .append("</a></td><td>")
              .append(child.isDirectory() ? "Folder" : formatBytes(child.length()))
              .append("</td></tr>");
        }
        sb.append("</tbody></table></body></html>");
        return sb.toString();
    }

    private String encodePathForUrl(String relPath) {
        if (relPath == null || relPath.isEmpty()) return "";
        StringBuilder sb = new StringBuilder();
        String[] segs = relPath.split("/");
        for (int i = 0; i < segs.length; i++) {
            if (i > 0) sb.append('/');
            try {
                sb.append(URLEncoder.encode(segs[i], "UTF-8").replace("+", "%20"));
            } catch (Exception e) {
                sb.append(segs[i]);
            }
        }
        return sb.toString();
    }

    private String escapeHtml(String text) {
        if (text == null) return "";
        return text
            .replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace("\"", "&quot;")
            .replace("'", "&#39;");
    }

    private String formatBytes(long bytes) {
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024 * 1024) return String.format("%.1f KB", bytes / 1024.0);
        if (bytes < 1024L * 1024L * 1024L) return String.format("%.1f MB", bytes / (1024.0 * 1024.0));
        return String.format("%.2f GB", bytes / (1024.0 * 1024.0 * 1024.0));
    }

    private List<String> discoverLanUrls(int port, String token) {
        List<String> urls = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface iface = ifaces.nextElement();
                if (!iface.isUp() || iface.isLoopback() || iface.isVirtual()) continue;
                Enumeration<InetAddress> addrs = iface.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) {
                        urls.add("http://" + addr.getHostAddress() + ":" + port + "/?token=" + token);
                    }
                }
            }
        } catch (Exception ignored) {}
        if (urls.isEmpty()) {
            urls.add("http://127.0.0.1:" + port + "/?token=" + token);
        }
        return urls;
    }

    private String generateSecureTokenHex(int numBytes) {
        byte[] buf = new byte[numBytes];
        new SecureRandom().nextBytes(buf);
        StringBuilder sb = new StringBuilder(numBytes * 2);
        for (byte b : buf) {
            sb.append(String.format("%02x", b & 0xff));
        }
        return sb.toString();
    }

    private JSONObject statusJson() {
        JSONObject root = new JSONObject();
        JSONObject st = new JSONObject();
        try {
            st.put("active", active);
            st.put("folderPath", active ? displayFolderPath : JSONObject.NULL);
            st.put("port", active ? boundPort : JSONObject.NULL);
            st.put("token", active ? sessionToken : JSONObject.NULL);
            JSONArray urlArr = new JSONArray();
            String primary = null;
            if (active && sessionToken != null && boundPort > 0) {
                List<String> urls = discoverLanUrls(boundPort, sessionToken);
                for (String u : urls) urlArr.put(u);
                if (!urls.isEmpty()) primary = urls.get(0);
            }
            st.put("urls", urlArr);
            st.put("primaryUrl", primary != null ? primary : JSONObject.NULL);
            st.put("startedAt", active ? startedAt : JSONObject.NULL);
            st.put("expiresAt", active ? expiresAt : JSONObject.NULL);
            st.put("downloadsCount", downloadsCount.get());
            st.put("requestsCount", requestsCount.get());
            root.put("ok", true);
            root.put("status", st);
        } catch (Exception ignored) {}
        return root;
    }

    private JSONObject errorJson(String message) {
        JSONObject res = new JSONObject();
        try {
            res.put("ok", false);
            res.put("error", message);
        } catch (Exception ignored) {}
        return res;
    }
}
