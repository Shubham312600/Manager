import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

export type SessionRole = 'user' | 'admin';

export interface AuthenticatedPrincipal {
  sub: string;
  role: SessionRole;
  authMethod: 'session_token' | 'firebase_id_token' | 'session_cookie';
  email?: string;
  sessionId?: string;
}

declare global {
  namespace Express {
    interface Request {
      principal?: AuthenticatedPrincipal;
    }
  }
}

const SESSION_COOKIE_NAME = 'zm_session';
const TOKEN_PREFIX = 'zm1.';
const DEFAULT_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

// Ephemeral fallback secret generated per process when API_SESSION_SECRET is not set
const RUNTIME_FALLBACK_SECRET = crypto.randomBytes(32);
// Maps revoked session JTI -> expiration timestamp (ms) for automatic pruning
const revokedSessionIds = new Map<string, number>();

function pruneRevokedSessions(now = Date.now()): void {
  for (const [jti, exp] of revokedSessionIds.entries()) {
    if (exp <= now) {
      revokedSessionIds.delete(jti);
    }
  }
}

function getSigningKey(): Buffer {
  const configured = process.env.API_SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured, 'utf8').digest();
  }
  return RUNTIME_FALLBACK_SECRET;
}

function getFirebaseProjectId(): string | null {
  if (process.env.FIREBASE_PROJECT_ID?.trim()) {
    return process.env.FIREBASE_PROJECT_ID.trim();
  }
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      return parsed.projectId || null;
    }
  } catch {
    // ignore
  }
  return null;
}

interface SessionPayload {
  sub: string;
  role: SessionRole;
  jti: string;
  iat: number;
  exp: number;
  email?: string;
}

export function issueSessionToken(
  sub: string,
  role: SessionRole,
  options?: { email?: string; ttlMs?: number }
): { token: string; expiresAt: number; sessionId: string } {
  const now = Date.now();
  const ttlMs = options?.ttlMs ?? DEFAULT_SESSION_TTL_MS;
  const sessionId = crypto.randomUUID();
  const payload: SessionPayload = {
    sub,
    role,
    jti: sessionId,
    iat: now,
    exp: now + ttlMs,
    ...(options?.email ? { email: options.email } : {}),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningKey()).update(encoded).digest('base64url');
  return {
    token: `${TOKEN_PREFIX}${encoded}.${sig}`,
    expiresAt: payload.exp,
    sessionId,
  };
}

export function verifySessionToken(token: string): SessionPayload | null {
  if (!token || !token.startsWith(TOKEN_PREFIX)) return null;
  const body = token.slice(TOKEN_PREFIX.length);
  const dotIdx = body.indexOf('.');
  if (dotIdx <= 0) return null;

  const encoded = body.slice(0, dotIdx);
  const providedSig = body.slice(dotIdx + 1);
  if (!encoded || !providedSig) return null;

  const expectedSig = crypto.createHmac('sha256', getSigningKey()).update(encoded).digest('base64url');
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (
      !payload ||
      typeof payload.sub !== 'string' ||
      (payload.role !== 'user' && payload.role !== 'admin') ||
      typeof payload.exp !== 'number' ||
      typeof payload.jti !== 'string'
    ) {
      return null;
    }
    const now = Date.now();
    if (now > payload.exp) return null;
    if (revokedSessionIds.has(payload.jti)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function revokeSessionToken(token: string): boolean {
  const payload = verifySessionToken(token);
  if (!payload) return false;
  if (revokedSessionIds.size > 500) {
    pruneRevokedSessions();
  }
  revokedSessionIds.set(payload.jti, payload.exp);
  return true;
}

export function verifyAdminPasscode(provided: string): boolean {
  const configured = process.env.ADMIN_PASSCODE?.trim();
  if (!configured || !provided) return false;
  const a = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const b = crypto.createHash('sha256').update(configured, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

export function isAdminPasscodeConfigured(): boolean {
  return Boolean(process.env.ADMIN_PASSCODE?.trim());
}

// Cached Google public X.509 certificates for Firebase ID token verification
let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function fetchFirebasePublicCerts(): Promise<Record<string, string>> {
  if (cachedGoogleCerts && Date.now() < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(
      'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
      { signal: controller.signal }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const certs = (await res.json()) as Record<string, string>;
    const cc = res.headers.get('cache-control') || '';
    const maxAgeMatch = /max-age=(\d+)/i.exec(cc);
    const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
    cachedGoogleCerts = {
      certs,
      expiresAt: Date.now() + Math.max(60, maxAgeSec) * 1000,
    };
    return certs;
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyFirebaseIdToken(jwtToken: string): Promise<AuthenticatedPrincipal | null> {
  const projectId = getFirebaseProjectId();
  if (!projectId) return null;

  const parts = jwtToken.split('.');
  if (parts.length !== 3) return null;

  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    admin?: boolean;
  };
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }

  if (header.alg !== 'RS256' || !header.kid) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    payload.aud !== projectId ||
    payload.iss !== `https://securetoken.google.com/${projectId}` ||
    !payload.sub ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec ||
    typeof payload.iat !== 'number' ||
    payload.iat > nowSec + 300
  ) {
    return null;
  }

  try {
    const certs = await fetchFirebasePublicCerts();
    const cert = certs[header.kid];
    if (!cert) return null;
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const signature = Buffer.from(parts[2], 'base64url');
    if (!verifier.verify(cert, signature)) return null;

    const adminEmails = (process.env.ADMIN_EMAILS || '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    const isProduction = process.env.NODE_ENV === 'production';
    const isAdmin =
      Boolean(payload.admin) ||
      (!isProduction && !isAdminPasscodeConfigured() && adminEmails.length === 0) ||
      (payload.email ? adminEmails.includes(payload.email.toLowerCase()) : false);

    return {
      sub: `firebase:${payload.sub}`,
      role: isAdmin ? 'admin' : 'user',
      authMethod: 'firebase_id_token',
      email: payload.email,
    };
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function extractSessionCookieToken(cookieHeader: string | undefined): string | null {
  const token = parseCookies(cookieHeader)[SESSION_COOKIE_NAME];
  return token && token.trim().length > 0 ? token.trim() : null;
}

export function setSessionCookie(res: Response, token: string, ttlMs = DEFAULT_SESSION_TTL_MS): void {
  const maxAgeSec = Math.floor(ttlMs / 1000);
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/api/files/raw; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`
  );
}

export function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/api/files/raw; HttpOnly; SameSite=Lax; Max-Age=0`
  );
}

/**
 * Authenticates incoming API requests.
 * - Requires `Authorization: Bearer <token>` for all API endpoints.
 * - Allows the HttpOnly `zm_session` cookie ONLY on safe GET `/api/files/raw`
 *   so media elements (`<img>`, `<video>`, `<audio>`, downloads) stream without
 *   placing tokens in URLs and without exposing mutating routes to CSRF.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice('Bearer '.length).trim();
    const session = verifySessionToken(bearer);
    if (session) {
      req.principal = {
        sub: session.sub,
        role: session.role,
        authMethod: 'session_token',
        email: session.email,
        sessionId: session.jti,
      };
      next();
      return;
    }

    const firebasePrincipal = await verifyFirebaseIdToken(bearer);
    if (firebasePrincipal) {
      req.principal = firebasePrincipal;
      next();
      return;
    }

    res.status(401).json({ error: 'Invalid or expired authentication token.' });
    return;
  }

  // Cookie auth permitted strictly on safe read-only raw file streaming route
  if (req.method === 'GET' && req.path === '/files/raw') {
    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME];
    if (cookieToken) {
      const session = verifySessionToken(cookieToken);
      if (session) {
        req.principal = {
          sub: session.sub,
          role: session.role,
          authMethod: 'session_cookie',
          email: session.email,
          sessionId: session.jti,
        };
        next();
        return;
      }
    }
  }

  res.status(401).json({
    error: 'Authentication required. Obtain a session token via POST /api/auth/session or provide a valid Bearer token.',
  });
}

/**
 * Requires explicit administrator authorization on privileged endpoints
 * (permissions, ownership, cloud credentials, backups, preferences, exclusions).
 */
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.principal) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.principal.role !== 'admin') {
    res.status(403).json({
      error: 'Administrator authorization required for this operation.',
    });
    return;
  }
  next();
}

/**
 * Sliding-window per-IP rate limiter middleware.
 */
export interface RateLimiterOptions {
  bucket: string;
  windowMs: number;
  maxRequests: number;
}

interface RateLimitBucketEntry {
  timestamps: number[];
  windowMs: number;
  lastSeen: number;
}

const rateLimitBuckets = new Map<string, RateLimitBucketEntry>();
let lastRateLimitPruneAt = Date.now();

function pruneRateLimitBuckets(now: number): void {
  if (now - lastRateLimitPruneAt < 60_000 && rateLimitBuckets.size < 1000) return;
  lastRateLimitPruneAt = now;
  for (const [key, entry] of rateLimitBuckets.entries()) {
    if (now - entry.lastSeen > entry.windowMs) {
      rateLimitBuckets.delete(key);
    }
  }
}

export function resetRateLimiters(): void {
  rateLimitBuckets.clear();
}

export function createRateLimiter(options: RateLimiterOptions) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip =
      (req.ip || req.socket.remoteAddress || 'unknown').replace(/^::ffff:/, '');
    const key = `${options.bucket}:${ip}`;
    const now = Date.now();
    pruneRateLimitBuckets(now);
    const cutoff = now - options.windowMs;

    const existing = rateLimitBuckets.get(key);
    const timestamps = (existing?.timestamps || []).filter((t) => t > cutoff);
    if (timestamps.length >= options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((timestamps[0] + options.windowMs - now) / 1000));
      rateLimitBuckets.set(key, { timestamps, windowMs: options.windowMs, lastSeen: now });
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Rate limit exceeded for ${options.bucket}. Retry in ${retryAfterSec}s.`,
      });
      return;
    }

    timestamps.push(now);
    rateLimitBuckets.set(key, { timestamps, windowMs: options.windowMs, lastSeen: now });
    next();
  };
}
