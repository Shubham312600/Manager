package com.nexus.filemanager;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.net.Inet4Address;
import java.net.InetAddress;
import org.junit.Test;

/**
 * Unit tests for LanShareServer interface filtering, private IPv4 checks,
 * path confinement, and bounded security constants.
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
        assertEquals(2048, LanShareServer.MAX_REQUEST_LINE_BYTES);
        assertEquals(32, LanShareServer.MAX_HEADER_COUNT);
        assertEquals(8192, LanShareServer.MAX_TOTAL_HEADER_BYTES);
        assertEquals(5_000, LanShareServer.HEADER_READ_TIMEOUT_MS);
        assertEquals(30_000, LanShareServer.TRANSFER_IDLE_TIMEOUT_MS);
        assertEquals(15L * 60L * 1000L, LanShareServer.IDLE_SESSION_TIMEOUT_MS);
        assertEquals(512L * 1024L * 1024L, LanShareServer.MAX_DOWNLOAD_FILE_BYTES);
        assertEquals(100, LanShareServer.PAGE_SIZE);
        assertEquals(2000, LanShareServer.MAX_DIRECTORY_SCAN);
        assertEquals(8, LanShareServer.MAX_AUTH_FAILURES_PER_MINUTE);
    }
}
