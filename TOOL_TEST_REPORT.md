# Tools & Utilities Test & Verification Report — Manager v1.6.0 (`versionCode 13`)

## 1. Automated Commands Executed & Actual Results

| Check | Command | Exit Code | Actual Result |
| --- | --- | ---: | --- |
| TypeScript Strict Check | `npm run lint` (`tsc --noEmit`) | `0` | **PASS** — 0 TypeScript errors |
| Production Frontend Build | `npm run build` (`vite build`) | `0` | **PASS** — Production bundle compiled cleanly |
| Full Automated Test Suite | `npm test` | `0` | **PASS** — **117 / 117** tests passed, 0 failed, 0 skipped (7.7s) |
| Production Dependency Audit | `npm audit --omit=dev` | `0` | **PASS** — `found 0 vulnerabilities` |
| Android Gradle APK Build | *(not run — no JDK/Android SDK in container)* | N/A | **NOT TESTED IN CONTAINER** (verified statically via `apkReleaseConfig.test.ts`) |
| Physical Android Device Run | *(not run — no device/emulator in container)* | N/A | **NOT TESTED IN CONTAINER** |

## 2. New Automated Test Suites Added in v1.6.0

### A. Pure Engine Unit Tests (`src/lib/toolsEngines.test.ts` — 5 tests, all PASS)
1. **Tool Registry Integrity**: Verified 70 unique tool IDs, valid category mappings, non-empty metadata, and dynamic `getRegistryCounts().total === TOOL_REGISTRY.length`.
2. **Search, Filtering, Availability & Preferences**: Verified keyword queries (`APK`, `SHA256`, `JSON`), honest `android_only` vs. `available` runtime availability for `installed_apps`, favorite toggling, recent launch counts, most-used sorting, and recent search recording.
3. **Batch Rename Engine**: Verified prefix, regex find/replace, lowercase transform, sequential zero-padded numbering, extension preservation, and duplicate target collision detection.
4. **Text, Code & Binary Engine**: Verified JSON format/minify + invalid JSON rejection, XML validation/formatting + unclosed-tag rejection, RFC-4180 CSV quoting, safe Markdown AST blocks, regex matching, UTF-8 Base64/HTML entity round-trips, text metrics, sorting/deduplication/case transforms, LCS line diff, magic-byte PNG-as-`.jpg` spoofing detection, and hex dump formatting.
5. **EXIF, PCM WAV & Offline QR Engine**: Verified PNG IHDR dimension parsing, RIFF PCM WAV header parsing (caught & fixed a real `readAscii` trailing-space bug on `'fmt '`!), lossless 0.25s–0.75s WAV trimming, and ISO/IEC 18004 QR matrix generation.

### B. Backend Security & Integration Tests (`server/lib/toolsSecurity.test.ts` — 8 tests, all PASS)
1. **Auth & RBAC Enforcement**: Verified unauthenticated `401` across read/write `/api/tools/*` routes and standard-user `403` across admin-only routes (batch rename, encrypt, vault lock, LAN share start).
2. **Path Traversal Defense**: Verified `../../etc/passwd` rejection (`400`) across batch rename, checksums, magic/hex inspector, AES-256-GCM encryption, APK analysis, and LAN share root selection.
3. **Batch Rename Atomic Swap & Undo**: Verified two-phase `alpha.txt ↔ beta.txt` swap without data loss and 1-click undo reversal.
4. **Checksums + Splitter/Joiner**: Verified streaming MD5/SHA-1/SHA-256/SHA-512 hashes, multi-part splitting with `.splitmanifest.json`, wrong-SHA-256 rejection on join, and exact SHA-256 verified reassembly.
5. **AES-256-GCM File Crypto & Secure Vault**: Verified real `.zmenc` encryption, wrong-passphrase rejection, exact byte-for-byte decryption, vault lock, wrong-passphrase vault unlock rejection, verified unlock, and vault item deletion.
6. **Static APK Analyzer**: Built a real synthetic `.apk` ZIP with binary `classes.dex` header and `lib/arm64-v8a/libnative.so` ELF binary; verified `POST /api/tools/apk/analyze` extracted DEX version `035`, `arm64-v8a` ABI, entry counts, and SHA-256.
7. **Token-Authenticated LAN Share**: Verified explicit start, `401` rejection without token, `401` rejection with wrong token, `200` file listing & file download with valid token, and clean shutdown.
8. **Toolbox Preferences Persistence**: Verified `toolboxPreferences` round-trip persistence via `PUT`/`GET /api/preferences` with clean state restoration after test completion.

## 3. Live Headless Chromium Browser Verification (`playwright-cli`)

- **Viewports Tested**: Desktop (`1440×900`) and Mobile (`390×844`) in **Light** and **Dark** modes against live `http://localhost:3000`.
- **Defects Caught & Fixed During Visual/Runtime Critique**:
  1. **React `Maximum update depth exceeded` in `WorkspaceFilePicker`**: Inline default `selectedPaths = []` caused infinite `useEffect` re-renders whenever a workspace opened without passing `selectedPaths`. Fixed with module-level `EMPTY_PATHS` constant + shallow equality guard; re-verified **0 console errors, 0 warnings** across all workspaces.
  2. **Mobile Subtitle Ellipsis & Desktop Header Duplication**: Adjusted mobile hero typography so `"Your complete file management toolbox"` displays without truncation at `390px` width, and hid the duplicate brand header on `lg:` desktop where the left sidebar already displays `ZManager`.
  3. **Test Pollution Prevention**: Added `try/finally` preference restoration in `server/lib/toolsSecurity.test.ts` so automated tests do not leave mutated `categoryOrder` or search queries in the local SQLite database.
- **Final Verification Pass**:
  - `scrollWidth <= clientWidth` (zero horizontal overflow on Desktop & Mobile).
  - Live `70 Tools` hero badge rendered from `TOOL_REGISTRY`.
  - Global Tool Search (`APK`, `SHA256`, `JSON`, `encrypt`), Customize modal (`Restore Defaults`), Favorites strip, Batch Renamer, AES-256-GCM File Encryption, APK Analyzer, and JSON Formatter all opened and operated with **0 console errors** and **0 warnings**.
