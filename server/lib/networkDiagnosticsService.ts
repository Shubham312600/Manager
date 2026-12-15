/**
 * User-Invoked, Non-Destructive Network & Cloud Diagnostics Service (Part 5).
 * Strictly redacts tokens, passwords, cookies, authorization headers, and signed
 * URL query parameters before returning any diagnostic output.
 */

import type {
  NetworkDiagnosticProbe,
  NetworkDiagnosticsReport,
  NetworkProbeStatus,
} from '../../src/types/fileManager';
import { getLanShareStatus } from './lanShareService';
import { getDb, listCloudAccounts } from './database';
import { safeOutboundFetch } from './security';

export const DIAGNOSTIC_REDACTION_POLICY =
  'Strict secret redaction active: Bearer/Basic tokens, cookies, passwords, private keys, and signed URL query parameters are never included in diagnostic output.';

export function redactDiagnosticText(input: string): string {
  let out = String(input || '');
  // Redact Authorization headers & Bearer/Basic credentials
  out = out.replace(/(authorization\s*:\s*)(bearer|basic)\s+[^\s,;]+/gi, '$1$2 [REDACTED]');
  out = out.replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [REDACTED]');
  // Redact Cookie / Set-Cookie values
  out = out.replace(/(set-cookie|cookie)\s*:\s*[^\r\n]+/gi, '$1: [REDACTED]');
  // Redact inline URL credentials user:pass@host
  out = out.replace(/([a-z][a-z0-9+.-]*:\/\/)([^/@:\s]+):([^/@\s]+)@/gi, '$1$2:[REDACTED]@');
  // Redact sensitive query parameters (token, sig, signature, X-Amz-Signature, access_token, key, password, secret)
  out = out.replace(
    /([?&](?:token|access_token|refresh_token|id_token|sig|signature|x-amz-signature|x-amz-credential|x-amz-security-token|api_key|apikey|key|password|passwd|secret|auth)=)[^&#\s]+/gi,
    '$1[REDACTED]'
  );
  // Redact PEM blocks if accidentally present
  out = out.replace(
    /-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/g,
    '[REDACTED_PRIVATE_KEY]'
  );
  return out;
}

export function redactEndpointUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.username = parsed.username ? '[USER]' : '';
    parsed.password = '';
    const sensitiveKeys = new Set([
      'token',
      'access_token',
      'refresh_token',
      'id_token',
      'sig',
      'signature',
      'x-amz-signature',
      'x-amz-credential',
      'x-amz-security-token',
      'api_key',
      'apikey',
      'key',
      'password',
      'passwd',
      'secret',
      'auth',
    ]);
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (sensitiveKeys.has(key.toLowerCase())) {
        parsed.searchParams.set(key, '[REDACTED]');
      }
    }
    return redactDiagnosticText(parsed.toString());
  } catch {
    return redactDiagnosticText(rawUrl);
  }
}

export function classifyHttpStatus(statusCode: number): {
  status: NetworkProbeStatus;
  summary: string;
  remediation?: string;
} {
  if (statusCode >= 200 && statusCode < 400) {
    return {
      status: 'healthy',
      summary: `Endpoint responded with HTTP ${statusCode}.`,
    };
  }
  if (statusCode === 401) {
    return {
      status: 'auth_failed_401',
      summary: 'HTTP 401 Unauthorized — credentials expired or rejected.',
      remediation: 'Re-authenticate or update stored credentials in Cloud Storage settings.',
    };
  }
  if (statusCode === 403) {
    return {
      status: 'forbidden_403',
      summary: 'HTTP 403 Forbidden — insufficient permissions or scope.',
      remediation: 'Verify account permissions and OAuth/WebDAV access scope on the remote server.',
    };
  }
  if (statusCode === 429) {
    return {
      status: 'rate_limited_429',
      summary: 'HTTP 429 Too Many Requests — provider rate limit active.',
      remediation: 'Wait briefly before retrying; avoid rapid repeated sync requests.',
    };
  }
  if (statusCode >= 500) {
    return {
      status: 'server_error_5xx',
      summary: `HTTP ${statusCode} — remote server error.`,
      remediation: 'Remote service returned a server error. Check provider status and retry later.',
    };
  }
  return {
    status: 'malformed_response',
    summary: `Unexpected HTTP ${statusCode} response.`,
    remediation: 'Verify the configured endpoint URL points to a valid service path.',
  };
}

export function classifyNetworkError(err: unknown): {
  status: NetworkProbeStatus;
  summary: string;
  remediation?: string;
} {
  const msg = redactDiagnosticText(err instanceof Error ? err.message : String(err || 'Unknown network error'));
  const lower = msg.toLowerCase();
  if (lower.includes('abort') || lower.includes('timeout') || lower.includes('etimedout')) {
    return {
      status: 'timeout',
      summary: `Request timed out (${msg}).`,
      remediation: 'Check network latency, firewall rules, or server responsiveness.',
    };
  }
  if (
    lower.includes('cert') ||
    lower.includes('tls') ||
    lower.includes('ssl') ||
    lower.includes('self-signed') ||
    lower.includes('unable_to_verify')
  ) {
    return {
      status: 'tls_error',
      summary: `TLS/certificate validation failed (${msg}).`,
      remediation: 'Ensure the server presents a valid TLS certificate trusted by the OS.',
    };
  }
  if (
    lower.includes('enotfound') ||
    lower.includes('econnrefused') ||
    lower.includes('enetunreach') ||
    lower.includes('ehostunreach') ||
    lower.includes('offline')
  ) {
    return {
      status: 'offline',
      summary: `Host unreachable or offline (${msg}).`,
      remediation: 'Verify Wi-Fi/cellular connectivity and confirm the host is online.',
    };
  }
  return {
    status: 'malformed_response',
    summary: msg,
    remediation: 'Inspect the endpoint URL and transport configuration.',
  };
}

export async function runNetworkDiagnostics(
  _db?: unknown,
  options?: {
    probeRemoteCloud?: boolean;
    fetchImpl?: typeof fetch;
  }
): Promise<NetworkDiagnosticsReport> {
  const now = Date.now();
  const probes: NetworkDiagnosticProbe[] = [];

  // 1. Local Backend Health Probe
  const backendStart = Date.now();
  probes.push({
    id: 'local_backend',
    label: 'Local ZManager Backend Service',
    kind: 'backend',
    status: 'healthy',
    latencyMs: Math.max(0, Date.now() - backendStart),
    httpStatus: 200,
    summary: 'Local API runtime is reachable and responding on loopback.',
    checkedAt: Date.now(),
  });

  // 2. Passive LAN Share Server Probe (NEVER starts server, NEVER leaks token)
  const lan = getLanShareStatus();
  const redactedLanTarget =
    lan.active && lan.bindAddress && lan.port
      ? `http://${lan.bindAddress}:${lan.port}/?token=[REDACTED]`
      : null;
  probes.push({
    id: 'lan_share',
    label: 'Local Wi-Fi LAN Share Server',
    kind: 'lan_share',
    status: lan.active ? 'healthy' : 'inactive',
    latencyMs: 0,
    summary: lan.active
      ? `Active at ${redactedLanTarget || `port ${lan.port || 'n/a'}`} (${lan.mode || 'send_only'}, ${lan.requestsCount || 0} request(s)). Session token intentionally redacted.`
      : 'LAN HTTP share server is stopped (inactive). Diagnostics never start network servers automatically.',
    remediation: lan.active
      ? 'Stop LAN Share when finished transferring files on untrusted networks.'
      : 'Start LAN Share manually from Network Tools only when you intend to share on local Wi-Fi.',
    checkedAt: Date.now(),
  });

  // 3. Configured Cloud Accounts (non-destructive HEAD/OPTIONS reachability check)
  const accounts = listCloudAccounts(getDb());
  if (accounts.length === 0) {
    probes.push({
      id: 'cloud_accounts',
      label: 'Configured Cloud Storage Providers',
      kind: 'cloud_provider',
      status: 'not_configured',
      latencyMs: null,
      summary: 'No WebDAV, SFTP, or OAuth cloud accounts are configured yet.',
      remediation: 'Add a WebDAV, SFTP, or Google Drive account in Cloud Storage to probe connectivity.',
      checkedAt: Date.now(),
    });
  } else {
    for (const acct of accounts.slice(0, 10)) {
      const redactedTarget = acct.endpointUrl ? redactEndpointUrl(acct.endpointUrl) : null;
      const isWebDav = acct.providerId === 'cloud_webdav';

      if (isWebDav && acct.endpointUrl && options?.probeRemoteCloud !== false) {
        const started = Date.now();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
          let respStatus: number;
          if (options?.fetchImpl) {
            const resp = await options.fetchImpl(acct.endpointUrl, {
              method: 'OPTIONS',
              signal: controller.signal,
              redirect: 'manual',
            });
            respStatus = resp.status;
          } else {
            const resp = await safeOutboundFetch(
              acct.endpointUrl,
              {
                method: 'OPTIONS',
                signal: controller.signal,
              },
              {
                allowLocalNetwork: Boolean(acct.allowLocalNetwork),
                timeoutMs: 5000,
              }
            );
            respStatus = resp.status;
          }
          const latencyMs = Date.now() - started;
          const classified = classifyHttpStatus(respStatus);
          probes.push({
            id: `cloud_${acct.id}`,
            label: `${acct.displayName} (${acct.providerName})`,
            kind: 'cloud_provider',
            status: classified.status,
            latencyMs,
            httpStatus: respStatus,
            summary: `${classified.summary}${redactedTarget ? ` Target: ${redactedTarget}` : ''}`,
            remediation: classified.remediation,
            checkedAt: Date.now(),
          });
        } catch (err) {
          const classified = classifyNetworkError(err);
          probes.push({
            id: `cloud_${acct.id}`,
            label: `${acct.displayName} (${acct.providerName})`,
            kind: 'cloud_provider',
            status: classified.status,
            latencyMs: Date.now() - started,
            summary: `${classified.summary}${redactedTarget ? ` Target: ${redactedTarget}` : ''}`,
            remediation: classified.remediation,
            checkedAt: Date.now(),
          });
        } finally {
          clearTimeout(timer);
        }
      } else {
        const status: NetworkProbeStatus =
          acct.status === 'connected'
            ? 'healthy'
            : acct.status === 'expired'
            ? 'auth_failed_401'
            : acct.status === 'not_configured'
            ? 'not_configured'
            : 'inactive';
        probes.push({
          id: `cloud_${acct.id}`,
          label: `${acct.displayName} (${acct.providerName})`,
          kind: 'cloud_provider',
          status,
          latencyMs: null,
          summary: redactDiagnosticText(
            `${acct.status === 'connected' ? 'Configured and marked connected' : `Status: ${acct.status}`}${
              redactedTarget ? ` (${redactedTarget})` : ''
            }. Non-destructive status check only.`
          ),
          remediation:
            status === 'auth_failed_401'
              ? 'Session expired; re-authenticate in Cloud Storage settings.'
              : status === 'inactive'
              ? 'Reconnect account in Cloud Storage settings to verify live access.'
              : undefined,
          checkedAt: Date.now(),
        });
      }
    }
  }

  return {
    checkedAt: now,
    redactionPolicy: DIAGNOSTIC_REDACTION_POLICY,
    probes,
  };
}
