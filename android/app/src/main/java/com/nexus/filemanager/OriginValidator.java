package com.nexus.filemanager;

import java.net.URI;
import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;

/**
 * Centralized, strict origin parser and allowlist validator for the native WebView JS bridge.
 *
 * Security invariants:
 * - Compares complete normalized origin tuples: (scheme, hostname, effectivePort).
 * - Normalizes default ports (https -> 443, http -> 80, capacitor -> -1).
 * - Rejects null/blank origins, control chars, embedded URL credentials (userInfo/@),
 *   backslashes, malformed/non-ASCII lookalike hosts, unexpected ports, and non-approved
 *   schemes (file://, content://, javascript:, data:, blob:, about:, intent:).
 * - Strictly separates production origins from development localhost origins so localhost
 *   HTTP trust is ONLY enabled when isDebugBuild == true.
 */
public final class OriginValidator {

    public static final class OriginTuple {
        public final String scheme;
        public final String host;
        public final int port;

        public OriginTuple(String scheme, String host, int port) {
            this.scheme = scheme;
            this.host = host;
            this.port = port;
        }

        public String toCanonicalString() {
            if ("capacitor".equals(scheme)) {
                return scheme + "://" + host;
            }
            if (("https".equals(scheme) && port == 443) || ("http".equals(scheme) && port == 80)) {
                return scheme + "://" + host;
            }
            return scheme + "://" + host + ":" + port;
        }

        @Override
        public boolean equals(Object o) {
            if (this == o) return true;
            if (!(o instanceof OriginTuple)) return false;
            OriginTuple that = (OriginTuple) o;
            return port == that.port
                && Objects.equals(scheme, that.scheme)
                && Objects.equals(host, that.host);
        }

        @Override
        public int hashCode() {
            return Objects.hash(scheme, host, port);
        }

        @Override
        public String toString() {
            return toCanonicalString();
        }
    }

    private static final Set<OriginTuple> PRODUCTION_ORIGINS;
    private static final Set<OriginTuple> DEVELOPMENT_ONLY_ORIGINS;

    static {
        Set<OriginTuple> prod = new HashSet<>();
        // Primary Capacitor HTTPS app origin (aligned with Firebase Auth authorized domain)
        prod.add(new OriginTuple("https", "arched-axle-n6t0w.web.app", 443));
        // Capacitor Android local asset origin when androidScheme is https
        prod.add(new OriginTuple("https", "localhost", 443));
        // Capacitor custom local bundle scheme
        prod.add(new OriginTuple("capacitor", "localhost", -1));
        PRODUCTION_ORIGINS = Collections.unmodifiableSet(prod);

        Set<OriginTuple> dev = new HashSet<>();
        // Local development servers — ONLY trusted in debug builds
        dev.add(new OriginTuple("http", "localhost", 80));
        dev.add(new OriginTuple("http", "localhost", 3000));
        dev.add(new OriginTuple("http", "localhost", 5173));
        dev.add(new OriginTuple("http", "127.0.0.1", 3000));
        dev.add(new OriginTuple("http", "127.0.0.1", 5173));
        dev.add(new OriginTuple("http", "10.0.2.2", 3000));
        dev.add(new OriginTuple("http", "10.0.2.2", 5173));
        DEVELOPMENT_ONLY_ORIGINS = Collections.unmodifiableSet(dev);
    }

    private OriginValidator() {}

    /**
     * Parses and normalizes a raw URL into a strict OriginTuple, or returns null if the URL
     * is malformed, uses a disallowed scheme, contains embedded credentials, or has an
     * invalid host or port.
     */
    public static OriginTuple parseOrigin(String rawUrl) {
        if (rawUrl == null) return null;
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty() || "null".equalsIgnoreCase(trimmed) || trimmed.length() > 4096) {
            return null;
        }
        // Reject control characters and backslashes (common parser-differential vectors)
        for (int i = 0; i < trimmed.length(); i++) {
            char c = trimmed.charAt(i);
            if (c <= 0x1F || c == 0x7F || c == '\\') {
                return null;
            }
        }

        final URI uri;
        try {
            uri = new URI(trimmed);
        } catch (Exception e) {
            return null;
        }

        if (uri.isOpaque()) {
            return null;
        }

        String rawScheme = uri.getScheme();
        if (rawScheme == null) return null;
        String scheme = rawScheme.toLowerCase(Locale.US);
        if (!"https".equals(scheme) && !"http".equals(scheme) && !"capacitor".equals(scheme)) {
            return null;
        }

        // Reject embedded credentials (e.g. https://user:pass@host or https://trusted@evil.com)
        if (uri.getRawUserInfo() != null) {
            return null;
        }
        String rawAuthority = uri.getRawAuthority();
        if (rawAuthority == null || rawAuthority.isEmpty() || rawAuthority.indexOf('@') >= 0) {
            return null;
        }

        String rawHost = uri.getHost();
        if (rawHost == null || rawHost.isEmpty()) {
            return null;
        }
        String host = rawHost.toLowerCase(Locale.US);
        if (!isStrictAsciiHost(host)) {
            return null;
        }

        int rawPort = uri.getPort();
        if (rawPort == 0 || rawPort < -1 || rawPort > 65535) {
            return null;
        }

        // Ensure explicit empty port (e.g. https://host:/) is rejected
        if (hasEmptyPortSuffix(rawAuthority)) {
            return null;
        }

        int effectivePort = normalizePort(scheme, rawPort);
        if ("capacitor".equals(scheme) && rawPort != -1) {
            return null;
        }

        return new OriginTuple(scheme, host, effectivePort);
    }

    /**
     * Returns true ONLY if rawUrl parses to an exact normalized (scheme, host, port) tuple
     * present in the allowlist for the current build mode.
     */
    public static boolean isTrustedOrigin(String rawUrl, boolean isDebugBuild) {
        OriginTuple parsed = parseOrigin(rawUrl);
        if (parsed == null) {
            return false;
        }
        if (PRODUCTION_ORIGINS.contains(parsed)) {
            return true;
        }
        return isDebugBuild && DEVELOPMENT_ONLY_ORIGINS.contains(parsed);
    }

    /**
     * Enforces BOTH the WebViewClient navigation/redirect trust guard AND the live WebView URL.
     * Prevents race conditions during redirects or untrusted navigations where webView.getUrl()
     * has not yet transitioned away from a previously trusted origin.
     */
    public static boolean evaluateBridgeOriginTrust(
        boolean navigationGuardTrusted,
        String liveUrl,
        boolean isDebugBuild
    ) {
        if (!navigationGuardTrusted) {
            return false;
        }
        return isTrustedOrigin(liveUrl, isDebugBuild);
    }

    /**
     * Restricts WebView top-level navigation to trusted first-party origins or clean HTTPS URLs
     * (e.g. OAuth sign-in pages), explicitly blocking file://, content://, data:, javascript:,
     * intent:, blob:, embedded credentials, control characters, and plain HTTP to untrusted hosts.
     */
    public static boolean isAllowedNavigationUrl(String rawUrl, boolean isDebugBuild) {
        if (isTrustedOrigin(rawUrl, isDebugBuild)) {
            return true;
        }
        OriginTuple parsed = parseOrigin(rawUrl);
        if (parsed == null) {
            return false;
        }
        return "https".equals(parsed.scheme);
    }

    public static Set<OriginTuple> getProductionOrigins() {
        return PRODUCTION_ORIGINS;
    }

    public static Set<OriginTuple> getDevelopmentOnlyOrigins() {
        return DEVELOPMENT_ONLY_ORIGINS;
    }

    private static int normalizePort(String scheme, int rawPort) {
        if (rawPort > 0) {
            return rawPort;
        }
        if ("https".equals(scheme)) {
            return 443;
        }
        if ("http".equals(scheme)) {
            return 80;
        }
        return -1;
    }

    private static boolean hasEmptyPortSuffix(String rawAuthority) {
        int colonIdx = rawAuthority.lastIndexOf(':');
        if (colonIdx < 0) return false;
        // Ignore IPv6 bracketed literals
        int closeBracket = rawAuthority.lastIndexOf(']');
        if (closeBracket > colonIdx) return false;
        return colonIdx == rawAuthority.length() - 1;
    }

    private static boolean isStrictAsciiHost(String host) {
        if (host.length() > 253) return false;
        if (host.startsWith(".") || host.endsWith(".") || host.contains("..")) {
            return false;
        }
        String[] labels = host.split("\\.");
        for (String label : labels) {
            if (label.isEmpty() || label.length() > 63) {
                return false;
            }
            if (label.startsWith("-") || label.endsWith("-")) {
                return false;
            }
            for (int i = 0; i < label.length(); i++) {
                char c = label.charAt(i);
                boolean ok = (c >= 'a' && c <= 'z')
                    || (c >= '0' && c <= '9')
                    || c == '-';
                if (!ok) {
                    return false;
                }
            }
        }
        return true;
    }
}
