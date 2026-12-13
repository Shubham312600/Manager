# Tools & Utilities Security Audit — Manager v2.2.0 (`versionCode 16`)

## Threat Model & Implemented Defenses

### 1. Authentication, RBAC & Rate Limiting (`server.ts`, `server/lib/authMiddleware.ts`)
- **Authentication**: Every `/api/tools/*` route is mounted behind the global `/api` `requireAuth` middleware and sliding-window rate limiter. Unauthenticated requests receive `401 Unauthorized`.
- **Role-Based Access Control (`requireAdmin`)**: All mutating or privileged tool endpoints require an `admin` session token (`403 Forbidden` for `user` tokens):
  - `POST /api/tools/batch-rename`
  - `POST /api/tools/split-file`, `POST /api/tools/join-files`
  - `POST /api/tools/folder-sync`, `POST /api/tools/organize-folder`
  - `POST /api/tools/archive/batch-extract`
  - `POST /api/tools/crypto/encrypt`, `POST /api/tools/crypto/decrypt`
  - `POST /api/tools/vault/lock`, `POST /api/tools/vault/unlock`, `DELETE /api/tools/vault/:id`
  - `POST /api/tools/lan-share/start`, `POST /api/tools/lan-share/stop`
- **Read-Only Tool Endpoints**: Inspection/analysis routes (`checksums`, `inspect-magic`, `folder-size`, `empty-folders`, `large-files`, `directory-tree`, `file-age`, `content-search`, `folder-compare`, `archive/search`, `archive/compare`, `archive/benchmark`, `apk/analyze`, `apk/compare`, `apk/upload-analyze`, `sensitive-files`, `hidden-files`, `certificate-inspect`, `vault/list`, `lan-share/status`) require authenticated sessions (`requireAuth`).

### 2. Strict Path Confinement & Traversal Prevention (`server/lib/toolsService.ts`, `server/lib/apkAnalyzerService.ts`, `server/lib/lanShareService.ts`)
- All workspace paths are normalized and resolved through `resolveSafePath(INTERNAL_ROOT, relPath)`.
- Any `../`, encoded traversal, null byte, or symlink escape outside `INTERNAL_ROOT` is rejected with `400 Bad Request`.
- Verified by automated security tests across batch rename, checksums, magic/hex inspection, encryption, APK analysis, and LAN share root selection (`server/lib/toolsSecurity.test.ts`).

### 3. Real Authenticated Encryption & Secure Vault (`server/lib/toolsService.ts`)
- **Algorithm**: `AES-256-GCM` with per-file random 32-byte salt, random 12-byte IV, `crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 })`, and 16-byte authentication tag (`ZMENC1` binary header format).
- **Zero Passphrase Storage**: Passphrases are never written to SQLite, logs, or metadata; wrong passphrases fail GCM authentication immediately without corrupting or writing partial output files.
- **Vault Isolation**: Encrypted vault blobs are stored under `STORAGE_BASE/secure_vault` outside user-browsable `INTERNAL_ROOT`.

### 4. Local LAN HTTP File Sharing Hardening (`server/lib/lanShareService.ts`, `LanShareServer.java`, `NetworkToolsWorkspace.tsx`, `App.tsx`)
- **Explicit Subfolder & Opt-In Warning**: Disabled by default; blocks sharing the storage root/empty path; requires user confirmation of the unencrypted HTTP LAN warning; displays a persistent top **Active LAN HTTP Share Banner** with 1-click **Stop Sharing** across all screens.
- **Direct Private Interface Binding**: Binds directly to an active private RFC 1918 Wi-Fi/Ethernet IPv4 interface — refuses `0.0.0.0`, cellular (`rmnet*`/`wwan*`), VPN (`tun*`/`wg*`/`utun*`), Docker/bridge, loopback, and link-local (`169.254.*`) interfaces, and stops cleanly if the bound network interface drops.
- **Constant-Time Token Auth & Rate Limiting**: Rotates a 192-bit random token on every start, compares in constant time (`crypto.timingSafeEqual` / `MessageDigest.isEqual`), throttles repeated failed auth attempts per IP (`8/60s` → `429 Retry-After: 60`), and immediately revokes the token and destroys active sockets on Stop or `MainActivity.onDestroy()`.
- **Bounded Parsing, Concurrency & Transfers**: Strictly read-only (`GET`/`HEAD` only, `405` otherwise); caps concurrent connections (`6`, `503` on saturation), URL length (`2048` → `414`), header count/size (`32` / `8192` → `431`), directory pagination (`100/page`, `2000` scan cap), file downloads (`512 MB` → `413`), symlink escape filtering, and 15-minute idle expiry + configurable TTL.
- **Offline QR Generation**: Share URL QR codes are rendered locally via `generateQrMatrix()` in `src/lib/exifAndMediaEngine.ts` — the secret share token is never sent to any third-party QR image API.

### 5. Archive & APK Analysis Safety (`server/lib/apkAnalyzerService.ts`, `server/lib/archiveService.ts`)
- APK/XAPK/APKS uploads stream to disk (`multer.diskStorage`, bounded to `UPLOAD_MAX_FILE_BYTES`) and temporary files are unconditionally deleted in `finally`.
- Archive batch extraction reuses `extractArchive()` with streaming decompression bomb, ZIP Slip, symlink rejection, and atomic staging rollback.

### 6. Android Native Bridge Hardening (`OriginValidator.java`, `MainActivity.java`, `InstalledAppsManager.java`, `ApkInspector.java`, `AndroidManifest.xml`)
- Every `@JavascriptInterface` method calls `isTrustedWebViewOrigin()`, backed by `OriginValidator.isTrustedOrigin(urlStr, BuildConfig.DEBUG)` enforcing exact `(scheme, host, effectivePort)` tuple matching and separating production vs debug origins.
- `OriginGuardingWebViewClient` blocks navigation to untrusted origins and `MIXED_CONTENT_NEVER_ALLOW` prevents mixed content.
- `InstalledAppsManager` validates package/activity names by strict regex, declares only the narrow `<queries><intent><action MAIN /><category LAUNCHER /></intent></queries>` filter, and copies shared APKs to non-overwriting app cache files shared via `FileProvider` with `FLAG_GRANT_READ_URI_PERMISSION`.

### 7. Honest Security & Flash-Storage Disclosure
- The Privacy Cleaner workspace explicitly notifies users that modern flash/SSD/Android FBE storage does not support guaranteed multi-pass magnetic-disk wiping, so ZManager never claims fake DoD/Gutmann shredding.

### 8. Dependency Vulnerability Audit
- Command: `npm audit --omit=dev`
- Result: **`found 0 vulnerabilities`**
