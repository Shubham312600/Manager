# Tools & Utilities Security Audit — Manager v2.4.0 (`versionCode 19`)

## Threat Model & Implemented Defenses

### 1. Authentication, RBAC & Rate Limiting (`server.ts`, `server/lib/authMiddleware.ts`)
- **Authentication**: Every `/api/tools/*` and `/api/versions/*` route is mounted behind the global `/api` `requireAuth` middleware and sliding-window rate limiter. Unauthenticated requests receive `401 Unauthorized`.
- **Role-Based Access Control (`requireAdmin`)**: All mutating or privileged tool endpoints require an `admin` session token (`403 Forbidden` for `user` tokens):
  - `POST /api/tools/batch-rename`, `POST /api/tools/split-file`, `POST /api/tools/join-files`
  - `POST /api/tools/folder-sync`, `POST /api/tools/organize-folder`, `POST /api/tools/archive/batch-extract`
  - `POST /api/tools/crypto/encrypt`, `POST /api/tools/crypto/decrypt`
  - `POST /api/tools/vault/lock`, `POST /api/tools/vault/unlock`, `DELETE /api/tools/vault/:id`
  - `POST /api/tools/lan-share/start`, `POST /api/tools/lan-share/stop`
  - `POST /api/versions/snapshot`, `POST /api/versions/restore`, `DELETE /api/versions/:id`
- **Read-Only Tool Endpoints**: Inspection/analysis routes (`checksums`, `inspect-magic`, `folder-size`, `empty-folders`, `large-files`, `directory-tree`, `file-age`, `content-search`, `folder-compare`, `archive/search`, `archive/compare`, `archive/benchmark`, `apk/analyze`, `apk/compare`, `apk/upload-analyze`, `sensitive-files`, `hidden-files`, `certificate-inspect`, `vault/list`, `lan-share/status`, `versions/list`) require authenticated sessions (`requireAuth`).

### 2. Strict Path Confinement & Non-Destructive Operations (`server/lib/toolsService.ts`, `server/lib/versionHistoryService.ts`, `server/lib/lanShareService.ts`)
- All workspace paths are normalized and resolved through `resolveSafeSubpath(INTERNAL_ROOT, relPath)` and verified against symlink escapes via `assertRealPathWithinRoot()`.
- File Version History stores blobs outside user-browsable storage (`STORAGE_BASE/file_versions`), validates version IDs by strict regex (`^ver_[a-zA-Z0-9_-]+$`), auto-snapshots existing files before any in-place restore, and writes atomically via temp file + rename.
- PDF Studio runs 100% locally in the browser (`pdf-lib` + `pdfjs-dist`) and never overwrites source PDFs.

### 3. Real Authenticated Encryption, Auto-Lock Vault & Native Security Status (`server/lib/toolsService.ts`, `SecurityToolsWorkspace.tsx`, `BiometricVaultManager.java`)
- **Algorithm**: `AES-256-GCM` with per-file random 32-byte salt, random 12-byte IV, `crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 })`, and 16-byte authentication tag (`ZMENC1` binary header format).
- **Zero Passphrase Storage & Auto-Lock**: Passphrases are never persisted to disk, SQLite, or browser storage; configurable inactivity Auto-Lock (`1m` / `5m` / `15m` / `Manual`) and 1-click **Lock Vault Now** wipe in-memory passphrases immediately. No-backdoor recovery warnings are displayed clearly.
- **Native Biometric / KeyStore Honesty**: `BiometricVaultManager.java` reports real `KeyguardManager.isDeviceSecure()` and `AndroidKeyStore` availability over the origin-guarded bridge without fabricating biometric prompts in web browsers.

### 4. Local LAN HTTP File Sharing & Opt-In Two-Way Receive (`server/lib/lanShareService.ts`, `LanShareServer.java`)
- **Read-Only Default**: `allowUpload` defaults to `false`, rejecting `POST`/`PUT`/`DELETE` with `405 Method Not Allowed`.
- **Opt-In Two-Way Receive (`allowUpload: true`)**: When explicitly enabled by the user, `POST /upload` requires the constant-time 192-bit session token, caps uploads at 50 MB, sanitizes filenames to strip path separators/`..`, verifies target containment inside the shared subfolder, never overwrites existing files (auto-renames collisions), writes atomically via temp file + rename, and tracks `uploadsCount` and `connectedPeers`.
- **Direct Private Interface Binding & Rate Limiting**: Refuses `0.0.0.0`, cellular, VPN, Docker/bridge, and link-local interfaces; throttles failed auth attempts per IP (`8/60s` → `429 Retry-After: 60`); renders offline QR codes locally without external APIs.

### 5. Honest Security Disclosures (APK Signatures, Legacy Hashes, Sensitive Content Scan & Flash Storage)
- **APK Signature Trust**: Never marks static APK analysis as cryptographically verified (`cryptographicallyVerified: false`), separating artifact detection, certificate parsing, and full Android `apksigner`/`PackageManager` verification.
- **Legacy Hash Transparency**: MD5 and SHA-1 are explicitly badged as **Legacy** in Checksum Generator.
- **Sensitive File Scanner**: Content scanning is opt-in, strictly local, bounded to ≤512 KB non-binary files, and accompanied by a heuristic false-positive notice.
- **Flash Storage**: Privacy Cleaner explicitly discloses that SSD/eMMC/Android FBE storage does not support guaranteed multi-pass magnetic-disk wiping.

### 6. Android Native Bridge Hardening (`OriginValidator.java`, `BiometricVaultManager.java`, `MainActivity.java`)
- Every `@JavascriptInterface` method calls `isTrustedWebViewOrigin()`, enforcing exact `(scheme, host, effectivePort)` tuple matching and separating production vs debug origins.

### 7. Dependency Vulnerability Audit
- Command: `npm audit --omit=dev`
- Result: **`found 0 vulnerabilities`**
