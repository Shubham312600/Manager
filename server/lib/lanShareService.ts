import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import type { Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import mime from 'mime-types';
import type { LanShareMode, LanShareStatus } from '../../src/types/fileManager';
import { INTERNAL_ROOT, normalizeRelPath } from './storageService';
import { assertRealPathWithinRoot, buildContentDisposition, resolveSafeSubpath } from './security';

export type { LanShareMode, LanShareStatus };

const MAX_URL_LENGTH = 2048;
const MAX_HEADER_COUNT = 32;
const MAX_HEADER_SIZE_BYTES = 8192;
const MAX_CONCURRENT_CONNECTIONS = 6;
const HEADER_READ_TIMEOUT_MS = 5000;
const TRANSFER_IDLE_TIMEOUT_MS = 30000;
const IDLE_EXPIRY_MS = 15 * 60 * 1000;
const MAX_DOWNLOAD_FILE_BYTES = 512 * 1024 * 1024; // 512 MB cap
const MAX_UPLOAD_FILE_BYTES = 256 * 1024 * 1024; // 256 MB streaming upload cap in receive/two-way modes
const MAX_CONCURRENT_UPLOADS = 3;
const DIRECTORY_PAGE_SIZE = 100;
const MAX_DIRECTORY_SCAN = 2000;
const MAX_TRACKED_PEERS = 32;

const AUTH_FAIL_WINDOW_MS = 60 * 1000;
const AUTH_FAIL_MAX_ATTEMPTS = 8;

const EXCLUDED_IFACE_PREFIXES = [
  'lo',
  'rmnet',
  'ccmni',
  'pdp',
  'wwan',
  'seth_lte',
  'tun',
  'tap',
  'ppp',
  'wg',
  'utun',
  'ipsec',
  'docker',
  'veth',
  'br-',
  'virbr',
  'cni',
  'flannel',
  'tailscale',
];

const PREFERRED_LAN_IFACE_PREFIXES = ['wlan', 'swlan', 'wifi', 'ap', 'eth', 'en'];

const UNENCRYPTED_WARNING_RO =
  'HTTP LAN Share is unencrypted. Use only on a trusted local Wi-Fi/LAN network. Send-only (read-only) mode; access token rotates on every start and is revoked immediately on stop.';

const UNENCRYPTED_WARNING_RECEIVE =
  'HTTP LAN Share is unencrypted in Receive-Only mode. Downloads and directory browsing are disabled; authenticated peers may upload files (≤256 MB, non-overwriting) into the selected folder.';

const UNENCRYPTED_WARNING_RW =
  'HTTP LAN Share is unencrypted in Two-Way mode (download + authenticated upload). Uploads are restricted strictly to the selected subfolder with a 256 MB per-file cap and non-overwriting collision renaming.';

interface LanCandidateInterface {
  name: string;
  address: string;
  priority: number;
}

interface ActiveShareState {
  server: http.Server;
  sockets: Set<Socket>;
  folderRel: string;
  folderFull: string;
  bindAddress: string;
  activeInterface: string;
  bindMode: 'interface_bound' | 'loopback_only';
  port: number;
  token: string;
  mode: LanShareMode;
  allowUpload: boolean;
  allowDownload: boolean;
  activeUploads: number;
  startedAt: number;
  expiresAt: number;
  lastActivityAt: number;
  downloadsCount: number;
  uploadsCount: number;
  requestsCount: number;
  connectedPeers: Map<string, { ip: string; userAgent: string; lastSeenAt: number }>;
  expiryTimer: NodeJS.Timeout;
  idleTimer: NodeJS.Timeout;
  authFailures: Map<string, { count: number; windowStart: number }>;
}

function normalizeLanShareMode(mode?: string, allowUpload?: boolean): LanShareMode {
  if (mode) {
    const lower = mode.trim().toLowerCase();
    if (lower === 'send_only' || lower === 'read_only') return 'send_only';
    if (lower === 'receive_only') return 'receive_only';
    if (lower === 'two_way') return 'two_way';
    throw new Error('Invalid LAN Share mode. Expected send_only, receive_only, or two_way.');
  }
  return allowUpload ? 'two_way' : 'send_only';
}

let activeShare: ActiveShareState | null = null;

export function isPrivateRfc1918Ipv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

export function isExcludedInterfaceName(name: string): boolean {
  const lower = name.toLowerCase();
  return EXCLUDED_IFACE_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

export function selectEligibleLanInterfaces(
  rawInterfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()
): LanCandidateInterface[] {
  const candidates: LanCandidateInterface[] = [];
  for (const [ifaceName, entries] of Object.entries(rawInterfaces)) {
    if (!entries || isExcludedInterfaceName(ifaceName)) continue;
    const lower = ifaceName.toLowerCase();
    const prefIdx = PREFERRED_LAN_IFACE_PREFIXES.findIndex((p) => lower.startsWith(p));
    for (const addr of entries) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (!isPrivateRfc1918Ipv4(addr.address)) continue;
      candidates.push({
        name: ifaceName,
        address: addr.address,
        priority: prefIdx >= 0 ? prefIdx : 50,
      });
    }
  }
  candidates.sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
  return candidates;
}

function constantTimeTokenEquals(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeUploadFileName(rawName: string): string | null {
  const trimmed = (rawName || '').trim();
  if (!trimmed || trimmed.length > 200) return null;
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('\0') || trimmed === '.' || trimmed === '..') {
    return null;
  }
  const cleaned = trimmed.replace(/[^a-zA-Z0-9._ -]/g, '_').replace(/^\.+/, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') return null;
  return cleaned;
}

async function resolveNonOverwritingDest(dirFull: string, fileName: string): Promise<string> {
  const ext = path.extname(fileName);
  const stem = ext ? fileName.slice(0, -ext.length) : fileName;
  for (let i = 0; i < 1000; i++) {
    const candidateName = i === 0 ? fileName : `${stem} (${i})${ext}`;
    const full = resolveSafeSubpath(dirFull, candidateName);
    const exists = await fsp
      .lstat(full)
      .then(() => true)
      .catch(() => false);
    if (!exists) return full;
  }
  return resolveSafeSubpath(dirFull, `${stem}_${crypto.randomBytes(4).toString('hex')}${ext}`);
}

function recordPeer(state: ActiveShareState, clientIp: string, userAgent: string): void {
  const ua = (userAgent || 'Browser').slice(0, 100);
  state.connectedPeers.set(clientIp, { ip: clientIp, userAgent: ua, lastSeenAt: Date.now() });
  if (state.connectedPeers.size > MAX_TRACKED_PEERS) {
    const oldestKey = state.connectedPeers.keys().next().value;
    if (oldestKey) state.connectedPeers.delete(oldestKey);
  }
}

function checkAuthRateLimit(state: ActiveShareState, clientIp: string): boolean {
  const now = Date.now();
  const entry = state.authFailures.get(clientIp);
  if (!entry) return true;
  if (now - entry.windowStart > AUTH_FAIL_WINDOW_MS) {
    state.authFailures.delete(clientIp);
    return true;
  }
  return entry.count < AUTH_FAIL_MAX_ATTEMPTS;
}

function recordAuthFailure(state: ActiveShareState, clientIp: string): void {
  const now = Date.now();
  const entry = state.authFailures.get(clientIp);
  if (!entry || now - entry.windowStart > AUTH_FAIL_WINDOW_MS) {
    state.authFailures.set(clientIp, { count: 1, windowStart: now });
  } else {
    entry.count += 1;
  }
  if (state.authFailures.size > 256) {
    for (const [k, v] of state.authFailures.entries()) {
      if (now - v.windowStart > AUTH_FAIL_WINDOW_MS) {
        state.authFailures.delete(k);
      }
    }
  }
}

export function getLanShareStatus(): LanShareStatus {
  if (!activeShare) {
    return {
      active: false,
      folderPath: null,
      port: null,
      token: null,
      urls: [],
      primaryUrl: null,
      startedAt: null,
      expiresAt: null,
      downloadsCount: 0,
      uploadsCount: 0,
      requestsCount: 0,
      connectedPeers: [],
      activeInterface: null,
      bindAddress: null,
      bindMode: 'stopped',
      mode: 'send_only',
      readOnly: true,
      allowUpload: false,
      unencryptedWarning: UNENCRYPTED_WARNING_RO,
      idleTimeoutMinutes: Math.round(IDLE_EXPIRY_MS / 60000),
      networkChanged: false,
      activeConnections: 0,
    };
  }

  if (activeShare.bindMode === 'interface_bound') {
    const current = selectEligibleLanInterfaces();
    const stillPresent = current.some(
      (c) => c.address === activeShare!.bindAddress && c.name === activeShare!.activeInterface
    );
    if (!stillPresent) {
      void stopLanShare();
      return {
        active: false,
        folderPath: null,
        port: null,
        token: null,
        urls: [],
        primaryUrl: null,
        startedAt: null,
        expiresAt: null,
        downloadsCount: 0,
        uploadsCount: 0,
        requestsCount: 0,
        connectedPeers: [],
        activeInterface: null,
        bindAddress: null,
        bindMode: 'stopped',
        mode: 'send_only',
        readOnly: true,
        allowUpload: false,
        unencryptedWarning: UNENCRYPTED_WARNING_RO,
        idleTimeoutMinutes: Math.round(IDLE_EXPIRY_MS / 60000),
        networkChanged: true,
        activeConnections: 0,
      };
    }
  }

  const primaryUrl = `http://${activeShare.bindAddress}:${activeShare.port}/?token=${encodeURIComponent(
    activeShare.token
  )}`;
  const warning =
    activeShare.mode === 'receive_only'
      ? UNENCRYPTED_WARNING_RECEIVE
      : activeShare.mode === 'two_way'
        ? UNENCRYPTED_WARNING_RW
        : UNENCRYPTED_WARNING_RO;
  return {
    active: true,
    folderPath: activeShare.folderRel,
    port: activeShare.port,
    token: activeShare.token,
    urls: [primaryUrl],
    primaryUrl,
    startedAt: activeShare.startedAt,
    expiresAt: activeShare.expiresAt,
    downloadsCount: activeShare.downloadsCount,
    uploadsCount: activeShare.uploadsCount,
    requestsCount: activeShare.requestsCount,
    connectedPeers: Array.from(activeShare.connectedPeers.values()).sort((a, b) => b.lastSeenAt - a.lastSeenAt),
    activeInterface: activeShare.activeInterface,
    bindAddress: activeShare.bindAddress,
    bindMode: activeShare.bindMode,
    mode: activeShare.mode,
    readOnly: !activeShare.allowUpload,
    allowUpload: activeShare.allowUpload,
    unencryptedWarning: warning,
    lifecyclePolicy: 'foreground_session_with_ttl_and_idle_expiry',
    idleTimeoutMinutes: Math.round(IDLE_EXPIRY_MS / 60000),
    networkChanged: false,
    activeConnections: activeShare.sockets.size,
  };
}

export async function stopLanShare(): Promise<LanShareStatus> {
  const current = activeShare;
  activeShare = null;
  if (current) {
    clearTimeout(current.expiryTimer);
    clearInterval(current.idleTimer);
    current.token = '';
    for (const sock of current.sockets) {
      try {
        sock.destroy();
      } catch {
        // ignore
      }
    }
    current.sockets.clear();
    await new Promise<void>((resolve) => {
      const fallbackTimer = setTimeout(resolve, 1500);
      fallbackTimer.unref?.();
      current.server.close(() => {
        clearTimeout(fallbackTimer);
        resolve();
      });
      (current.server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
    });
  }
  return getLanShareStatus();
}

export async function startLanShare(options: {
  folderRelPath: string;
  port?: number;
  ttlMinutes?: number;
  mode?: LanShareMode;
  allowUpload?: boolean;
  bindHostOverride?: '127.0.0.1';
}): Promise<LanShareStatus> {
  if (activeShare) {
    await stopLanShare();
  }

  const mode = normalizeLanShareMode(options.mode, options.allowUpload);
  const allowUpload = mode === 'receive_only' || mode === 'two_way';
  const allowDownload = mode === 'send_only' || mode === 'two_way';

  const rawFolder = (options.folderRelPath || '').trim();
  const folderRel = normalizeRelPath(rawFolder);
  if (!folderRel || folderRel === '.' || folderRel === '/') {
    throw new Error(
      'LAN Sharing requires selecting a specific subfolder. Sharing the entire storage root is blocked for security.'
    );
  }

  const folderFull = resolveSafeSubpath(INTERNAL_ROOT, folderRel);
  const realFolderRoot = await assertRealPathWithinRoot(INTERNAL_ROOT, folderFull);
  const stat = await fsp.stat(realFolderRoot);
  if (!stat.isDirectory()) {
    throw new Error('LAN Sharing requires selecting an existing folder inside local storage.');
  }

  const requestedPort = options.port ? Math.floor(Number(options.port)) : 0;
  if (requestedPort !== 0 && (requestedPort < 1024 || requestedPort > 65535)) {
    throw new Error('LAN Share port must be 0 (auto) or between 1024 and 65535.');
  }

  let bindAddress: string;
  let activeInterface: string;
  let bindMode: 'interface_bound' | 'loopback_only';

  if (options.bindHostOverride === '127.0.0.1') {
    bindAddress = '127.0.0.1';
    activeInterface = 'lo';
    bindMode = 'loopback_only';
  } else {
    const eligible = selectEligibleLanInterfaces();
    if (eligible.length === 0) {
      throw new Error(
        'No eligible private Wi-Fi/Ethernet LAN interface found. LAN Share refuses to bind on 0.0.0.0, cellular, VPN, or public interfaces.'
      );
    }
    bindAddress = eligible[0].address;
    activeInterface = eligible[0].name;
    bindMode = 'interface_bound';
  }

  const ttlMinutes = Math.max(1, Math.min(120, Math.floor(Number(options.ttlMinutes || 15))));
  const token = crypto.randomBytes(24).toString('base64url');
  const startedAt = Date.now();
  const expiresAt = startedAt + ttlMinutes * 60 * 1000;
  const sockets = new Set<Socket>();

  const server = http.createServer({ maxHeaderSize: MAX_HEADER_SIZE_BYTES }, async (req, res) => {
    try {
      const state = activeShare;
      if (!state || !state.token || Date.now() > state.expiresAt) {
        res.writeHead(410, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('LAN share session expired.');
        void stopLanShare();
        return;
      }

      if (Date.now() - state.lastActivityAt > IDLE_EXPIRY_MS) {
        res.writeHead(410, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('LAN share session expired due to inactivity.');
        void stopLanShare();
        return;
      }

      const rawUrl = req.url || '/';
      if (rawUrl.length > MAX_URL_LENGTH) {
        res.writeHead(414, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('URI Too Long');
        return;
      }

      if (req.rawHeaders.length / 2 > MAX_HEADER_COUNT) {
        res.writeHead(431, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Request Header Fields Too Large');
        return;
      }

      if (req.headers['transfer-encoding'] && req.headers['content-length']) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Bad Request');
        return;
      }

      const method = (req.method || 'GET').toUpperCase();
      const allowedMethods = state.allowUpload ? ['GET', 'HEAD', 'POST'] : ['GET', 'HEAD'];
      if (!allowedMethods.includes(method)) {
        res.writeHead(405, {
          'Content-Type': 'text/plain; charset=utf-8',
          Allow: allowedMethods.join(', '),
        });
        res.end('Method Not Allowed');
        return;
      }

      const clientIp = req.socket.remoteAddress || 'unknown';
      if (!checkAuthRateLimit(state, clientIp)) {
        res.writeHead(429, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Retry-After': '60',
        });
        res.end('Too Many Requests: token authentication temporarily throttled.');
        return;
      }

      const urlObj = new URL(rawUrl, 'http://localhost');
      const queryToken = urlObj.searchParams.get('token') || '';
      const authHeader = req.headers.authorization || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const headerToken = typeof req.headers['x-share-token'] === 'string' ? req.headers['x-share-token'].trim() : '';
      const suppliedToken = bearerToken || headerToken || queryToken;

      if (!suppliedToken || !constantTimeTokenEquals(state.token, suppliedToken)) {
        recordAuthFailure(state, clientIp);
        res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Unauthorized: valid LAN share token required.');
        return;
      }

      state.lastActivityAt = Date.now();
      state.requestsCount++;
      recordPeer(state, clientIp, String(req.headers['user-agent'] || ''));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Frame-Options', 'DENY');

      // Opt-in Receive / Two-Way endpoint: POST /upload?name=... (or X-File-Name header)
      if (method === 'POST') {
        if (!state.allowUpload || urlObj.pathname !== '/upload') {
          res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
          res.end('Method Not Allowed');
          return;
        }
        const rawHeaderName = typeof req.headers['x-file-name'] === 'string' ? req.headers['x-file-name'] : '';
        let decodedHeaderName = rawHeaderName;
        try {
          if (rawHeaderName) decodedHeaderName = decodeURIComponent(rawHeaderName);
        } catch {
          // keep raw
        }
        const safeName = sanitizeUploadFileName(urlObj.searchParams.get('name') || decodedHeaderName || '');
        if (!safeName) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Invalid or missing file name.' }));
          return;
        }

        const declaredLength = Number(req.headers['content-length'] || 0);
        if (Number.isFinite(declaredLength) && declaredLength > MAX_UPLOAD_FILE_BYTES) {
          res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Uploaded file exceeds 256 MB LAN receive cap.' }));
          return;
        }

        if (state.activeUploads >= MAX_CONCURRENT_UPLOADS) {
          res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Too many concurrent uploads in progress. Retry shortly.' }));
          return;
        }

        state.activeUploads++;
        const tmpPath = path.join(state.folderFull, `.zlan_upload_${crypto.randomUUID()}.tmp`);
        const hasher = crypto.createHash('sha256');
        let receivedBytes = 0;
        let aborted = false;

        try {
          await new Promise<void>((resolve, reject) => {
            const ws = fs.createWriteStream(tmpPath, { flags: 'wx' });
            req.on('data', (chunk: Buffer) => {
              if (aborted) return;
              receivedBytes += chunk.byteLength;
              if (activeShare === state) {
                state.lastActivityAt = Date.now();
              }
              if (receivedBytes > MAX_UPLOAD_FILE_BYTES) {
                aborted = true;
                ws.destroy();
                req.pause();
                reject(new Error('PAYLOAD_TOO_LARGE'));
                return;
              }
              hasher.update(chunk);
              ws.write(chunk);
            });
            req.on('end', () => {
              if (!aborted) ws.end();
            });
            req.on('error', (err) => {
              aborted = true;
              ws.destroy();
              reject(err);
            });
            ws.on('finish', resolve);
            ws.on('error', reject);
          });
        } catch (err) {
          state.activeUploads = Math.max(0, state.activeUploads - 1);
          await fsp.unlink(tmpPath).catch(() => {});
          if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
            res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: 'Uploaded file exceeds 256 MB LAN receive cap.' }));
            return;
          }
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Upload interrupted.' }));
          return;
        }

        state.activeUploads = Math.max(0, state.activeUploads - 1);
        const actualSha256 = hasher.digest('hex');
        const expectedSha256 =
          typeof req.headers['x-content-sha256'] === 'string'
            ? req.headers['x-content-sha256'].trim().toLowerCase()
            : '';
        if (expectedSha256 && expectedSha256 !== actualSha256) {
          await fsp.unlink(tmpPath).catch(() => {});
          res.writeHead(422, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Uploaded file SHA-256 integrity verification failed.' }));
          return;
        }

        const destFull = await resolveNonOverwritingDest(state.folderFull, safeName);
        await assertRealPathWithinRoot(state.folderFull, path.dirname(destFull));
        await fsp.rename(tmpPath, destFull);
        state.uploadsCount++;
        res.writeHead(201, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(
          JSON.stringify({
            ok: true,
            savedName: path.basename(destFull),
            bytes: receivedBytes,
            sha256: actualSha256,
          })
        );
        return;
      }

      if (urlObj.pathname === '/download') {
        if (!state.allowDownload) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Downloads are disabled in receive-only mode.');
          return;
        }
        const relFile = normalizeRelPath(urlObj.searchParams.get('file') || urlObj.searchParams.get('path') || '');
        if (!relFile) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Missing file parameter.');
          return;
        }
        const fullFile = resolveSafeSubpath(state.folderFull, relFile);
        const lstat = await fsp.lstat(fullFile);
        if (lstat.isSymbolicLink()) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden.');
          return;
        }
        const realFile = await assertRealPathWithinRoot(state.folderFull, fullFile);
        const st = await fsp.stat(realFile);
        if (!st.isFile()) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Requested entry is not a file.');
          return;
        }
        if (st.size > MAX_DOWNLOAD_FILE_BYTES) {
          res.writeHead(413, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('File exceeds maximum LAN share download cap (512 MB).');
          return;
        }
        if (method === 'GET') {
          state.downloadsCount++;
        }
        const contentType = (mime.lookup(realFile) || 'application/octet-stream').toString();
        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Length': String(st.size),
          'Content-Disposition': buildContentDisposition('attachment', path.basename(fullFile)),
        });
        if (method === 'HEAD') {
          res.end();
          return;
        }
        const stream = fs.createReadStream(realFile, { highWaterMark: 32 * 1024 });
        stream.on('data', () => {
          if (activeShare === state) {
            state.lastActivityAt = Date.now();
          }
        });
        stream.on('error', () => res.destroy());
        res.on('close', () => stream.destroy());
        stream.pipe(res);
        return;
      }

      if (!state.allowDownload) {
        if (urlObj.pathname === '/browse') {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Directory browsing is disabled in receive-only mode.');
          return;
        }
        const receiveHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ZManager LAN Receive</title>
<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:24px auto;padding:0 16px;background:#f8fafc;color:#0f172a}
h1{font-size:20px;margin-bottom:4px}p{color:#475569;font-size:13px}</style></head>
<body><h1>ZManager LAN Receive-Only Drop Box</h1>
<p>Destination folder: ${escapeHtml(state.folderRel)} (receive-only mode — downloads and folder listing are disabled; token-protected unencrypted HTTP on local LAN)</p>
<section style="background:#fff;border:1px solid #cbd5e1;border-radius:12px;padding:14px 16px;margin-top:16px">
  <div style="font-weight:700;font-size:14px;margin-bottom:6px">Send File to Device (Max 256 MB)</div>
  <input id="f" type="file" style="font-size:13px">
  <button id="b" type="button" style="margin-left:8px;padding:6px 12px;border:none;border-radius:8px;background:#0284c7;color:#fff;font-weight:600;cursor:pointer">Upload</button>
  <div id="st" style="font-size:12px;color:#475569;margin-top:6px"></div>
  <script>
    document.getElementById('b').onclick = async function() {
      var fi = document.getElementById('f');
      var st = document.getElementById('st');
      if (!fi.files || !fi.files[0]) { st.textContent = 'Select a file first.'; return; }
      var file = fi.files[0];
      st.textContent = 'Uploading ' + file.name + '...';
      try {
        var res = await fetch('/upload?name=' + encodeURIComponent(file.name), {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + ${JSON.stringify(state.token)} },
          body: file
        });
        var data = await res.json();
        if (!res.ok) { st.textContent = 'Error: ' + (data.error || res.status); return; }
        st.textContent = 'Saved as ' + data.savedName + ' (' + data.bytes + ' bytes).';
        fi.value = '';
      } catch (e) { st.textContent = 'Upload failed.'; }
    };
  </script>
</section></body></html>`;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(method === 'HEAD' ? undefined : receiveHtml);
        return;
      }

      // Directory index page (paginated; upload panel shown ONLY when allowUpload is explicitly enabled)
      const subRel = normalizeRelPath(urlObj.searchParams.get('dir') || '');
      const dirFull = resolveSafeSubpath(state.folderFull, subRel);
      const realDir = await assertRealPathWithinRoot(state.folderFull, dirFull);
      const rawEntries = await fsp.readdir(realDir, { withFileTypes: true });

      const visibleEntries = rawEntries
        .filter((e) => !e.name.startsWith('.') && !e.isSymbolicLink())
        .sort((a, b) => {
          if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
          return a.name.localeCompare(b.name);
        })
        .slice(0, MAX_DIRECTORY_SCAN);

      const totalEntries = visibleEntries.length;
      const totalPages = Math.max(1, Math.ceil(totalEntries / DIRECTORY_PAGE_SIZE));
      const requestedPage = Math.max(1, Math.floor(Number(urlObj.searchParams.get('page') || 1)) || 1);
      const currentPage = Math.min(requestedPage, totalPages);
      const startIdx = (currentPage - 1) * DIRECTORY_PAGE_SIZE;
      const pageSlice = visibleEntries.slice(startIdx, startIdx + DIRECTORY_PAGE_SIZE);

      const rows = (
        await Promise.all(
          pageSlice.map(async (ent) => {
            const itemRel = subRel ? `${subRel}/${ent.name}` : ent.name;
            const candidatePath = path.join(realDir, ent.name);
            const st = await fsp.lstat(candidatePath).catch(() => null);
            if (!st || st.isSymbolicLink()) return null;
            try {
              await assertRealPathWithinRoot(state.folderFull, candidatePath);
            } catch {
              return null;
            }
            const href = ent.isDirectory()
              ? `/?dir=${encodeURIComponent(itemRel)}&token=${encodeURIComponent(state.token)}`
              : `/download?file=${encodeURIComponent(itemRel)}&token=${encodeURIComponent(state.token)}`;
            return `<li><a href="${href}">${escapeHtml(ent.name)}${ent.isDirectory() ? '/' : ''}</a><span>${
              ent.isFile() ? `${st.size} bytes` : 'Folder'
            }</span></li>`;
          })
        )
      ).filter((row): row is string => row !== null);

      const parentRel = subRel.includes('/') ? subRel.slice(0, subRel.lastIndexOf('/')) : '';
      const parentRow = subRel
        ? `<li><a href="/?dir=${encodeURIComponent(parentRel)}&token=${encodeURIComponent(
            state.token
          )}">../ (Parent Folder)</a><span>Up</span></li>`
        : '';

      const paginationControls =
        totalPages > 1
          ? `<nav style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;font-size:13px">${
              currentPage > 1
                ? `<a href="/?dir=${encodeURIComponent(subRel)}&page=${
                    currentPage - 1
                  }&token=${encodeURIComponent(state.token)}">&larr; Previous</a>`
                : '<span></span>'
            }<span>Page ${currentPage} of ${totalPages} (${totalEntries} items)</span>${
              currentPage < totalPages
                ? `<a href="/?dir=${encodeURIComponent(subRel)}&page=${
                    currentPage + 1
                  }&token=${encodeURIComponent(state.token)}">Next &rarr;</a>`
                : '<span></span>'
            }</nav>`
          : '';

      const uploadSection = state.allowUpload
        ? `<section style="background:#fff;border:1px solid #cbd5e1;border-radius:12px;padding:14px 16px;margin-bottom:16px">
            <div style="font-weight:700;font-size:14px;margin-bottom:6px">Send File to Device (Max 50 MB)</div>
            <input id="f" type="file" style="font-size:13px">
            <button id="b" type="button" style="margin-left:8px;padding:6px 12px;border:none;border-radius:8px;background:#0284c7;color:#fff;font-weight:600;cursor:pointer">Upload</button>
            <div id="st" style="font-size:12px;color:#475569;margin-top:6px"></div>
            <script>
              document.getElementById('b').onclick = async function() {
                var fi = document.getElementById('f');
                var st = document.getElementById('st');
                if (!fi.files || !fi.files[0]) { st.textContent = 'Select a file first.'; return; }
                var file = fi.files[0];
                st.textContent = 'Uploading ' + file.name + '...';
                try {
                  var res = await fetch('/upload?token=' + encodeURIComponent(${JSON.stringify(
                    state.token
                  )}) + '&name=' + encodeURIComponent(file.name), { method: 'POST', body: file });
                  var data = await res.json();
                  if (!res.ok) { st.textContent = 'Error: ' + (data.error || res.status); return; }
                  st.textContent = 'Saved as ' + data.savedName + ' (' + data.bytes + ' bytes). Reloading...';
                  setTimeout(function(){ location.reload(); }, 600);
                } catch (e) { st.textContent = 'Upload failed.'; }
              };
            </script>
          </section>`
        : '';

      const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ZManager LAN Share</title>
<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:24px auto;padding:0 16px;background:#f8fafc;color:#0f172a}
h1{font-size:20px;margin-bottom:4px}p{color:#475569;font-size:13px}ul{list-style:none;padding:0;background:#fff;border:1px solid #e2e8f0;border-radius:12px}
li{display:flex;justify-content:space-between;padding:12px 16px;border-bottom:1px solid #f1f5f9}li:last-child{border-bottom:none}
a{color:#2563eb;text-decoration:none;font-weight:600}span{color:#64748b;font-size:12px}</style></head>
<body><h1>ZManager LAN File Share</h1>
<p>Shared folder: ${escapeHtml(state.folderRel)}${subRel ? ` / ${escapeHtml(subRel)}` : ''} (${
        state.allowUpload ? 'two-way receive enabled' : 'read-only'
      }, token-protected, unencrypted HTTP on local LAN)</p>
${uploadSection}<ul>${parentRow}${rows.join('') || '<li><span>This folder is empty.</span></li>'}</ul>${paginationControls}</body></html>`;

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(method === 'HEAD' ? undefined : html);
    } catch {
      if (!res.headersSent) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found.');
      }
    }
  });

  server.headersTimeout = HEADER_READ_TIMEOUT_MS;
  server.requestTimeout = TRANSFER_IDLE_TIMEOUT_MS;
  server.keepAliveTimeout = HEADER_READ_TIMEOUT_MS;
  server.maxConnections = MAX_CONCURRENT_CONNECTIONS;

  server.on('connection', (sock) => {
    sockets.add(sock);
    sock.setTimeout(TRANSFER_IDLE_TIMEOUT_MS, () => {
      sock.destroy();
    });
    sock.on('close', () => {
      sockets.delete(sock);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, bindAddress, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
  const expiryTimer = setTimeout(() => {
    void stopLanShare();
  }, ttlMinutes * 60 * 1000);
  expiryTimer.unref?.();

  const idleTimer = setInterval(() => {
    if (activeShare && Date.now() - activeShare.lastActivityAt > IDLE_EXPIRY_MS) {
      void stopLanShare();
    }
  }, 60 * 1000);
  idleTimer.unref?.();

  activeShare = {
    server,
    sockets,
    folderRel,
    folderFull: realFolderRoot,
    bindAddress,
    activeInterface,
    bindMode,
    port: actualPort,
    token,
    mode,
    allowUpload,
    allowDownload,
    activeUploads: 0,
    startedAt,
    expiresAt,
    lastActivityAt: startedAt,
    downloadsCount: 0,
    uploadsCount: 0,
    requestsCount: 0,
    connectedPeers: new Map(),
    expiryTimer,
    idleTimer,
    authFailures: new Map(),
  };

  return getLanShareStatus();
}
