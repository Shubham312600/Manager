package com.nexus.filemanager;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.junit.Test;

/**
 * Unit tests for LanShareServer interface filtering, private IPv4 checks,
 * path confinement, bounded security constants, and 3-mode HTTP behavior.
 */
public class LanShareServerSecurityTest {

    @Test
    public void excludesLoopbackCellularVpnAndBridgeInterfaces() {
        String[] excluded = {
            null,
            "",
            "lo",
            "tun0",
            "tap0",
            "ppp0",
            "wg0",
            "utun2",
            "ipsec0",
            "rmnet_data0",
            "v4-rmnet_data0",
            "ccmni0",
            "pdp0",
            "wwan0",
            "seth_lte0",
            "docker0",
            "veth1234",
            "br-abcdef",
            "dummy0"
        };
        for (String iface : excluded) {
            assertTrue("Expected interface to be excluded: " + iface, LanShareServer.isExcludedInterfaceName(iface));
        }

        assertFalse(LanShareServer.isExcludedInterfaceName("wlan0"));
        assertFalse(LanShareServer.isExcludedInterfaceName("swlan0"));
        assertFalse(LanShareServer.isExcludedInterfaceName("eth0"));
        assertFalse(LanShareServer.isExcludedInterfaceName("ap0"));
    }

    @Test
    public void acceptsOnlyPrivateRfc1918Ipv4Addresses() throws Exception {
        assertTrue(LanShareServer.isPrivateLanIpv4((Inet4Address) InetAddress.getByName("192.168.1.42")));
        assertTrue(LanShareServer.isPrivateLanIpv4((Inet4Address) InetAddress.getByName("10.0.0.15")));
        assertTrue(LanShareServer.isPrivateLanIpv4((Inet4Address) InetAddress.getByName("172.16.0.5")));
        assertTrue(LanShareServer.isPrivateLanIpv4((Inet4Address) InetAddress.getByName("172.31.255.254")));

        // Loopback, link-local, CGNAT, and public IPs must be rejected
        assertFalse(LanShareServer.isPrivateLanIpv4((Inet4Address) InetAddress.getByName("127.0.0.1")));
        assertFalse(LanShareServer.isPrivateLanIpv4((Inet4Address) InetAddress.getByName("169.254.1.2")));
        assertFalse(LanShareServer.isPrivateLanIpv4((Inet4Address) InetAddress.getByName("100.64.0.1")));
        assertFalse(LanShareServer.isPrivateLanIpv4((Inet4Address) InetAddress.getByName("172.15.0.1")));
        assertFalse(LanShareServer.isPrivateLanIpv4((Inet4Address) InetAddress.getByName("172.32.0.1")));
        assertFalse(LanShareServer.isPrivateLanIpv4((Inet4Address) InetAddress.getByName("8.8.8.8")));
    }

    @Test
    public void enforcesStrictCanonicalPathConfinement() throws Exception {
        File tmpBase = new File(System.getProperty("java.io.tmpdir"), "zmanager_lan_test_" + System.nanoTime());
        File root = new File(tmpBase, "shared_folder");
        File sibling = new File(tmpBase, "shared_folder_evil");
        File nested = new File(root, "docs/report.txt");
        try {
            assertTrue(new File(root, "docs").mkdirs());
            assertTrue(sibling.mkdirs());
            assertTrue(nested.createNewFile());

            assertTrue(LanShareServer.isFileStrictlyWithinRoot(root, root));
            assertTrue(LanShareServer.isFileStrictlyWithinRoot(root, nested));
            assertFalse("Prefix sibling must not bypass confinement", LanShareServer.isFileStrictlyWithinRoot(root, sibling));
            assertFalse("Parent traversal must not bypass confinement", LanShareServer.isFileStrictlyWithinRoot(root, tmpBase));
        } finally {
            nested.delete();
            new File(root, "docs").delete();
            root.delete();
            sibling.delete();
            tmpBase.delete();
        }
    }

    @Test
    public void enforcesBoundedResourceAndRateLimitConstants() {
        assertEquals(6, LanShareServer.MAX_CONCURRENT_CONNECTIONS);
        assertEquals(8, LanShareServer.MAX_QUEUED_CONNECTIONS);
        assertEquals(3, LanShareServer.MAX_CONCURRENT_UPLOADS);
        assertEquals(2048, LanShareServer.MAX_REQUEST_LINE_BYTES);
        assertEquals(32, LanShareServer.MAX_HEADER_COUNT);
        assertEquals(8192, LanShareServer.MAX_TOTAL_HEADER_BYTES);
        assertEquals(5_000, LanShareServer.HEADER_READ_TIMEOUT_MS);
        assertEquals(30_000, LanShareServer.TRANSFER_IDLE_TIMEOUT_MS);
        assertEquals(15L * 60L * 1000L, LanShareServer.IDLE_SESSION_TIMEOUT_MS);
        assertEquals(512L * 1024L * 1024L, LanShareServer.MAX_DOWNLOAD_FILE_BYTES);
        assertEquals(256L * 1024L * 1024L, LanShareServer.MAX_UPLOAD_FILE_BYTES);
        assertEquals(100, LanShareServer.PAGE_SIZE);
        assertEquals(2000, LanShareServer.MAX_DIRECTORY_SCAN);
        assertEquals(8, LanShareServer.MAX_AUTH_FAILURES_PER_MINUTE);
    }

    @Test
    public void normalizesModesAndCapabilityHelpers() {
        assertEquals(LanShareServer.MODE_SEND_ONLY, LanShareServer.normalizeMode(null));
        assertEquals(LanShareServer.MODE_SEND_ONLY, LanShareServer.normalizeMode("read_only"));
        assertEquals(LanShareServer.MODE_RECEIVE_ONLY, LanShareServer.normalizeMode("receive_only"));
        assertEquals(LanShareServer.MODE_TWO_WAY, LanShareServer.normalizeMode("TWO_WAY"));

        assertFalse(LanShareServer.isUploadAllowedForMode(LanShareServer.MODE_SEND_ONLY));
        assertTrue(LanShareServer.isDownloadAllowedForMode(LanShareServer.MODE_SEND_ONLY));

        assertTrue(LanShareServer.isUploadAllowedForMode(LanShareServer.MODE_RECEIVE_ONLY));
        assertFalse(LanShareServer.isDownloadAllowedForMode(LanShareServer.MODE_RECEIVE_ONLY));

        assertTrue(LanShareServer.isUploadAllowedForMode(LanShareServer.MODE_TWO_WAY));
        assertTrue(LanShareServer.isDownloadAllowedForMode(LanShareServer.MODE_TWO_WAY));
    }

    @Test
    public void enforcesSendOnlyReceiveOnlyAndTwoWayModesOverLoopbackHttp() throws Exception {
        File root = new File(System.getProperty("java.io.tmpdir"), "zmanager_lan_http_" + System.nanoTime());
        assertTrue(root.mkdirs());
        File seedFile = new File(root, "hello.txt");
        try (FileOutputStream fos = new FileOutputStream(seedFile)) {
            fos.write("hello-from-android".getBytes(StandardCharsets.UTF_8));
        }

        LanShareServer server = new LanShareServer();
        try {
            // 1. send_only mode: download succeeds, POST /upload returns 405
            server.startForLoopbackTest(root, "TestShare", 0, 5, LanShareServer.MODE_SEND_ONLY);
            int sendPort = server.getBoundPortForTest();
            String sendToken = server.getSessionTokenForTest();
            assertEquals(LanShareServer.MODE_SEND_ONLY, server.getShareModeForTest());

            HttpURLConnection dlConn = (HttpURLConnection) new URL(
                "http://127.0.0.1:" + sendPort + "/download?file=hello.txt&token=" + sendToken
            ).openConnection();
            assertEquals(200, dlConn.getResponseCode());
            assertEquals("hello-from-android", readAll(dlConn.getInputStream()));
            dlConn.disconnect();

            int sendUploadCode = postBytes(
                sendPort,
                "/upload",
                "nope".getBytes(StandardCharsets.UTF_8),
                sendToken,
                "blocked.txt",
                null
            );
            assertEquals(405, sendUploadCode);

            // 2. receive_only mode: download & browse return 403, valid upload returns 201, bad SHA-256 returns 422
            server.startForLoopbackTest(root, "DropBox", 0, 5, LanShareServer.MODE_RECEIVE_ONLY);
            int recvPort = server.getBoundPortForTest();
            String recvToken = server.getSessionTokenForTest();
            assertEquals(LanShareServer.MODE_RECEIVE_ONLY, server.getShareModeForTest());

            HttpURLConnection blockedDl = (HttpURLConnection) new URL(
                "http://127.0.0.1:" + recvPort + "/download?file=hello.txt&token=" + recvToken
            ).openConnection();
            assertEquals(403, blockedDl.getResponseCode());
            blockedDl.disconnect();

            byte[] uploadBytes = "verified-android-upload".getBytes(StandardCharsets.UTF_8);
            String validSha = sha256Hex(uploadBytes);
            int okCode = postBytes(recvPort, "/upload", uploadBytes, recvToken, "incoming.txt", validSha);
            assertEquals(201, okCode);
            assertEquals("verified-android-upload", readFile(new File(root, "incoming.txt")));

            int badShaCode = postBytes(
                recvPort,
                "/upload",
                "corrupted".getBytes(StandardCharsets.UTF_8),
                recvToken,
                "bad_hash.txt",
                "0000000000000000000000000000000000000000000000000000000000000000"
            );
            assertEquals(422, badShaCode);
            assertFalse(new File(root, "bad_hash.txt").exists());

            // 3. two_way mode: both download and non-overwriting collision upload work
            server.startForLoopbackTest(root, "TwoWay", 0, 5, LanShareServer.MODE_TWO_WAY);
            int twoWayPort = server.getBoundPortForTest();
            String twoWayToken = server.getSessionTokenForTest();
            assertEquals(LanShareServer.MODE_TWO_WAY, server.getShareModeForTest());

            HttpURLConnection twoWayDl = (HttpURLConnection) new URL(
                "http://127.0.0.1:" + twoWayPort + "/download?file=incoming.txt&token=" + twoWayToken
            ).openConnection();
            assertEquals(200, twoWayDl.getResponseCode());
            assertEquals("verified-android-upload", readAll(twoWayDl.getInputStream()));
            twoWayDl.disconnect();

            int collisionCode = postBytes(
                twoWayPort,
                "/upload",
                "second-copy".getBytes(StandardCharsets.UTF_8),
                twoWayToken,
                "incoming.txt",
                null
            );
            assertEquals(201, collisionCode);
            // Original incoming.txt must remain untouched and a renamed copy created
            assertEquals("verified-android-upload", readFile(new File(root, "incoming.txt")));
            assertTrue(new File(root, "incoming (1).txt").exists());
            assertEquals("second-copy", readFile(new File(root, "incoming (1).txt")));
        } finally {
            server.stop();
            deleteRecursive(root);
        }
    }

    private static int postBytes(
        int port,
        String path,
        byte[] payload,
        String token,
        String fileName,
        String expectedSha256
    ) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL("http://127.0.0.1:" + port + path).openConnection();
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/octet-stream");
        conn.setRequestProperty("Content-Length", String.valueOf(payload.length));
        if (token != null) {
            conn.setRequestProperty("X-Share-Token", token);
        }
        if (fileName != null) {
            conn.setRequestProperty("X-File-Name", fileName);
        }
        if (expectedSha256 != null) {
            conn.setRequestProperty("X-Content-SHA256", expectedSha256);
        }
        try (OutputStream os = conn.getOutputStream()) {
            os.write(payload);
        }
        int code = conn.getResponseCode();
        conn.disconnect();
        return code;
    }

    private static String readAll(InputStream is) throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = is.read(buf)) != -1) {
            baos.write(buf, 0, n);
        }
        is.close();
        return baos.toString("UTF-8");
    }

    private static String readFile(File f) throws Exception {
        try (FileInputStream fis = new FileInputStream(f)) {
            return readAll(fis);
        }
    }

    private static String sha256Hex(byte[] data) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] digest = md.digest(data);
        StringBuilder sb = new StringBuilder(digest.length * 2);
        for (byte b : digest) {
            sb.append(String.format("%02x", b & 0xff));
        }
        return sb.toString();
    }

    private static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        File[] children = f.listFiles();
        if (children != null) {
            for (File c : children) {
                deleteRecursive(c);
            }
        }
        f.delete();
    }
}

