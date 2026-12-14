package com.nexus.filemanager;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * Unit tests for OriginValidator strict origin tuple parsing and allowlist enforcement.
 */
public class OriginValidatorTest {

    @Test
    public void acceptsExactProductionOriginsInReleaseMode() {
        assertTrue(OriginValidator.isTrustedOrigin("https://arched-axle-n6t0w.web.app/", false));
        assertTrue(OriginValidator.isTrustedOrigin("https://arched-axle-n6t0w.web.app:443/app?tab=files", false));
        assertTrue(OriginValidator.isTrustedOrigin("HTTPS://ARCHED-AXLE-N6T0W.WEB.APP/path", false));
        assertTrue(OriginValidator.isTrustedOrigin("https://localhost/", false));
        assertTrue(OriginValidator.isTrustedOrigin("https://localhost:443/index.html", false));
        assertTrue(OriginValidator.isTrustedOrigin("capacitor://localhost/", false));
    }

    @Test
    public void rejectsDevOriginsInReleaseModeAndAllowsThemOnlyInDebugMode() {
        String[] devOrigins = {
            "http://localhost/",
            "http://localhost:80/",
            "http://localhost:3000/",
            "http://localhost:5173/",
            "http://127.0.0.1:3000/home",
            "http://127.0.0.1:5173/",
            "http://10.0.2.2:3000/",
            "http://10.0.2.2:5173/"
        };
        for (String origin : devOrigins) {
            assertFalse("Release mode must reject dev origin: " + origin, OriginValidator.isTrustedOrigin(origin, false));
            assertTrue("Debug mode should accept dev origin: " + origin, OriginValidator.isTrustedOrigin(origin, true));
        }
    }

    @Test
    public void rejectsWrongPortsAndHttpProductionOrigin() {
        assertFalse(OriginValidator.isTrustedOrigin("http://arched-axle-n6t0w.web.app/", false));
        assertFalse(OriginValidator.isTrustedOrigin("http://arched-axle-n6t0w.web.app/", true));
        assertFalse(OriginValidator.isTrustedOrigin("https://arched-axle-n6t0w.web.app:8443/", false));
        assertFalse(OriginValidator.isTrustedOrigin("https://arched-axle-n6t0w.web.app:8443/", true));
        assertFalse(OriginValidator.isTrustedOrigin("https://localhost:3000/", false));
        assertFalse(OriginValidator.isTrustedOrigin("http://localhost:8080/", true));
        assertFalse(OriginValidator.isTrustedOrigin("capacitor://localhost:8080/", true));
    }

    @Test
    public void rejectsLookalikeHostsCredentialsAndDangerousSchemes() {
        String[] hostile = {
            null,
            "",
            "   ",
            "null",
            "https://arched-axle-n6t0w.web.app.evil.com/",
            "https://evil-arched-axle-n6t0w.web.app/",
            "https://arched-axle-n6t0w.web.app@evil.com/",
            "https://user:pass@arched-axle-n6t0w.web.app/",
            "https://arched-axle-n6t0w.web.app\\@evil.com/",
            "https://arched-axle-n6t0w.web.app:/",
            "https://localhost.evil.com/",
            "file:///android_asset/public/index.html",
            "content://com.nexus.filemanager.fileprovider/shared/index.html",
            "javascript:alert(1)",
            "data:text/html,<h1>x</h1>",
            "about:blank",
            "blob:https://arched-axle-n6t0w.web.app/1234",
            "intent://arched-axle-n6t0w.web.app/#Intent;end",
            "https://arched-axle-n6t0w.web.app\n/evil",
            "https://arched-axle-n6t0w.web.app\r\nHost: evil.com"
        };
        for (String url : hostile) {
            assertFalse("Release mode must reject: " + url, OriginValidator.isTrustedOrigin(url, false));
            assertFalse("Debug mode must reject: " + url, OriginValidator.isTrustedOrigin(url, true));
        }
    }

    @Test
    public void normalizesOriginTuplesConsistently() {
        OriginValidator.OriginTuple t1 = OriginValidator.parseOrigin("HTTPS://Arched-Axle-N6T0W.Web.App/foo");
        OriginValidator.OriginTuple t2 = OriginValidator.parseOrigin("https://arched-axle-n6t0w.web.app:443/bar");
        assertNotNull(t1);
        assertEquals(t1, t2);
        assertEquals("https://arched-axle-n6t0w.web.app", t1.toCanonicalString());
        assertNull(OriginValidator.parseOrigin("file:///etc/passwd"));
    }

    @Test
    public void evaluateBridgeOriginTrustRequiresBothNavigationGuardAndLiveOrigin() {
        assertTrue(OriginValidator.evaluateBridgeOriginTrust(true, "https://arched-axle-n6t0w.web.app/files", false));
        assertTrue(OriginValidator.evaluateBridgeOriginTrust(true, "https://localhost/index.html", false));
        assertTrue(OriginValidator.evaluateBridgeOriginTrust(true, "http://10.0.2.2:3000/", true));

        // Navigation guard untrusted must fail closed even if liveUrl still reports a trusted origin
        assertFalse(OriginValidator.evaluateBridgeOriginTrust(false, "https://arched-axle-n6t0w.web.app/files", false));
        assertFalse(OriginValidator.evaluateBridgeOriginTrust(false, "https://localhost/", true));

        // Untrusted liveUrl must fail closed even if navigation guard flag is true
        assertFalse(OriginValidator.evaluateBridgeOriginTrust(true, "https://evil.example.com/", false));
        assertFalse(OriginValidator.evaluateBridgeOriginTrust(true, "http://localhost:3000/", false));
        assertFalse(OriginValidator.evaluateBridgeOriginTrust(true, null, true));
    }

    @Test
    public void isAllowedNavigationUrlBlocksDangerousSchemesAndAllowsCleanHttps() {
        assertTrue(OriginValidator.isAllowedNavigationUrl("https://arched-axle-n6t0w.web.app/", false));
        assertTrue(OriginValidator.isAllowedNavigationUrl("https://accounts.google.com/o/oauth2/v2/auth", false));
        assertTrue(OriginValidator.isAllowedNavigationUrl("http://localhost:3000/", true));

        assertFalse(OriginValidator.isAllowedNavigationUrl("http://evil.example.com/", false));
        assertFalse(OriginValidator.isAllowedNavigationUrl("http://evil.example.com/", true));
        assertFalse(OriginValidator.isAllowedNavigationUrl("file:///etc/passwd", false));
        assertFalse(OriginValidator.isAllowedNavigationUrl("content://com.nexus.filemanager/test", false));
        assertFalse(OriginValidator.isAllowedNavigationUrl("javascript:alert(1)", false));
        assertFalse(OriginValidator.isAllowedNavigationUrl("data:text/html,<script>alert(1)</script>", false));
        assertFalse(OriginValidator.isAllowedNavigationUrl("intent://evil/#Intent;end", false));
        assertFalse(OriginValidator.isAllowedNavigationUrl("https://user:pass@accounts.google.com/", false));
    }
}

