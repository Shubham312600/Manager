import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import mime from 'mime-types';
import { INTERNAL_ROOT, normalizeRelPath } from './storageService';
import { assertRealPathWithinRoot, buildContentDisposition, resolveSafeSubpath } from './security';

export interface LanShareStatus {
  active: boolean;
  folderPath: string | null;
  port: number | null;
  token: string | null;
  urls: string[];
  primaryUrl: string | null;
  startedAt: number | null;
  expiresAt: number | null;
  downloadsCount: number;
  requestsCount: number;
}

interface ActiveShareState {
  server: http.Server;
  folderRel: string;
  folderFull: string;
  port: number;
  token: string;
  startedAt: number;
  expiresAt: number;
  downloadsCount: number;
  requestsCount: number;
  expiryTimer: NodeJS.Timeout;
}

let activeShare: ActiveShareState | null = null;

function getLanIpv4Addresses(): string[] {
  const interfaces = os.networkInterfaces();
  const ips: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const addr of entries) {
      if (addr.family === 'IPv4' && !addr.internal) {
        ips.push(addr.address);
      }
    }
  }
  return ips.length > 0 ? ips : ['127.0.0.1'];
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
      requestsCount: 0,
    };
  }
  const ips = getLanIpv4Addresses();
  const urls = ips.map(
    (ip) => `http://${ip}:${activeShare!.port}/?token=${encodeURIComponent(activeShare!.token)}`
  );
  return {
    active: true,
    folderPath: activeShare.folderRel || '/',
    port: activeShare.port,
    token: activeShare.token,
    urls,
    primaryUrl: urls[0] || null,
    startedAt: activeShare.startedAt,
    expiresAt: activeShare.expiresAt,
    downloadsCount: activeShare.downloadsCount,
    requestsCount: activeShare.requestsCount,
  };
}

export async function stopLanShare(): Promise<LanShareStatus> {
  const current = activeShare;
  activeShare = null;
  if (current) {
    clearTimeout(current.expiryTimer);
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
}): Promise<LanShareStatus> {
  // Always stop any prior active share cleanly
  if (activeShare) {
    await stopLanShare();
  }

  const folderRel = normalizeRelPath(options.folderRelPath || '');
  const folderFull = resolveSafeSubpath(INTERNAL_ROOT, folderRel);
  const stat = await fsp.stat(folderFull);
  if (!stat.isDirectory()) {
    throw new Error('LAN Sharing requires selecting an existing folder inside local storage.');
  }

  const requestedPort = options.port ? Math.floor(Number(options.port)) : 0;
  if (requestedPort !== 0 && (requestedPort < 1024 || requestedPort > 65535)) {
    throw new Error('LAN Share port must be 0 (auto) or between 1024 and 65535.');
  }

  const ttlMinutes = Math.max(1, Math.min(120, Math.floor(Number(options.ttlMinutes || 15))));
  const token = crypto.randomBytes(24).toString('base64url');
  const startedAt = Date.now();
  const expiresAt = startedAt + ttlMinutes * 60 * 1000;

  const server = http.createServer(async (req, res) => {
    try {
      if (!activeShare || Date.now() > activeShare.expiresAt) {
        res.writeHead(410, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('LAN share session expired.');
        void stopLanShare();
        return;
      }

      const urlObj = new URL(req.url || '/', 'http://localhost');
      const queryToken = urlObj.searchParams.get('token') || '';
      const authHeader = req.headers.authorization || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const suppliedToken = queryToken || bearerToken;

      if (!suppliedToken || !constantTimeTokenEquals(activeShare.token, suppliedToken)) {
        res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Unauthorized: valid LAN share token required.');
        return;
      }

      const method = (req.method || 'GET').toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405, {
          'Content-Type': 'text/plain; charset=utf-8',
          Allow: 'GET, HEAD',
        });
        res.end('Method Not Allowed');
        return;
      }

      activeShare.requestsCount++;
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');

      if (urlObj.pathname === '/download') {
        const relFile = normalizeRelPath(urlObj.searchParams.get('file') || '');
        if (!relFile) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Missing file parameter.');
          return;
        }
        const fullFile = resolveSafeSubpath(activeShare.folderFull, relFile);
        const realFile = await assertRealPathWithinRoot(activeShare.folderFull, fullFile);
        const st = await fsp.stat(realFile);
        if (!st.isFile()) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Requested entry is not a file.');
          return;
        }
        if (method === 'GET') {
          activeShare.downloadsCount++;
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
        const stream = fs.createReadStream(realFile);
        stream.on('error', () => res.destroy());
        stream.pipe(res);
        return;
      }

      // Directory index page (read-only)
      const subRel = normalizeRelPath(urlObj.searchParams.get('dir') || '');
      const dirFull = resolveSafeSubpath(activeShare.folderFull, subRel);
      const realDir = await assertRealPathWithinRoot(activeShare.folderFull, dirFull);
      const entries = await fsp.readdir(realDir, { withFileTypes: true });
      const rows = (
        await Promise.all(
          entries
            .filter((e) => !e.name.startsWith('.') && !e.isSymbolicLink())
            .sort((a, b) => {
              if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
              return a.name.localeCompare(b.name);
            })
            .map(async (ent) => {
              const itemRel = subRel ? `${subRel}/${ent.name}` : ent.name;
              const st = await fsp.lstat(path.join(realDir, ent.name)).catch(() => null);
              if (!st || st.isSymbolicLink()) return null;
              const href = ent.isDirectory()
                ? `/?dir=${encodeURIComponent(itemRel)}&token=${encodeURIComponent(activeShare!.token)}`
                : `/download?file=${encodeURIComponent(itemRel)}&token=${encodeURIComponent(activeShare!.token)}`;
              return `<li><a href="${href}">${escapeHtml(ent.name)}${ent.isDirectory() ? '/' : ''}</a><span>${
                ent.isFile() ? `${st.size} bytes` : 'Folder'
              }</span></li>`;
            })
        )
      ).filter((row): row is string => row !== null);

      const parentRel = subRel.includes('/') ? subRel.slice(0, subRel.lastIndexOf('/')) : '';
      const parentRow = subRel
        ? `<li><a href="/?dir=${encodeURIComponent(parentRel)}&token=${encodeURIComponent(activeShare.token)}">../ (Parent Folder)</a><span>Up</span></li>`
        : '';

      const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Manager LAN Share</title>
<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:24px auto;padding:0 16px;background:#f8fafc;color:#0f172a}
h1{font-size:20px;margin-bottom:4px}p{color:#475569;font-size:13px}ul{list-style:none;padding:0;background:#fff;border:1px solid #e2e8f0;border-radius:12px}
li{display:flex;justify-content:space-between;padding:12px 16px;border-bottom:1px solid #f1f5f9}li:last-child{border-bottom:none}
a{color:#2563eb;text-decoration:none;font-weight:600}span{color:#64748b;font-size:12px}</style></head>
<body><h1>Manager LAN File Share</h1>
<p>Shared folder: ${escapeHtml(activeShare.folderRel || '/')} ${subRel ? `/ ${escapeHtml(subRel)}` : ''} (read-only, token-protected)</p>
<ul>${parentRow}${rows.join('') || '<li><span>This folder is empty.</span></li>'}</ul></body></html>`;

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(method === 'HEAD' ? undefined : html);
    } catch {
      if (!res.headersSent) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found.');
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, '0.0.0.0', () => {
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

  activeShare = {
    server,
    folderRel,
    folderFull,
    port: actualPort,
    token,
    startedAt,
    expiresAt,
    downloadsCount: 0,
    requestsCount: 0,
    expiryTimer,
  };

  return getLanShareStatus();
}
