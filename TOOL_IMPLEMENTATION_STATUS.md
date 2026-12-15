# Tool Implementation Status — ZManager v2.8.0 (`versionCode 24`, Unified 6-Spec Release)

Status figures below match `getRegistryCounts()` and `evaluateToolAvailability()` in `src/lib/toolsRegistry.ts` verbatim.

## 7-State Capability Model Summary (`TOOL_REGISTRY` = 79 Tools across 9 Categories)

| 7-State Capability Status | Static Registry Count | Web Runtime Count | Android Runtime Count | Notes |
| --- | ---: | ---: | ---: | --- |
| **`implemented`** | **72** | **72** | **72** | Full working implementation verified by automated host/CI tests (`npm test`, `./gradlew testDebugUnitTest`). |
| **`partially_supported`** | **6** | **6** | **6** | Real core functionality implemented; honest codec/verification scope boundaries disclosed in UI & docs. |
| **`device_test_required`** | **1** | **0** | **1** | Native Android bridge implemented (`InstalledAppsManager.java`); requires physical Android device verification. |
| **`permission_required`** | **0** | **0** | **0** | Evaluated dynamically when runtime storage/SAF/media permissions are ungranted. |
| **`credentials_required`** | **0** | **0** | **0** | Evaluated dynamically for cloud providers requiring OAuth/WebDAV/SFTP credentials. |
| **`unsupported`** | **0** | **1** | **0** | On Desktop Web runtime, `installed_apps` evaluates to `unsupported` (Android APK required). |
| **`unavailable`** | **0** | **0** | **0** | Evaluated dynamically when a required backend/device service is unreachable. |
| **Total Registered in `TOOL_REGISTRY`** | **79** | **79** | **79** | **Zero fake stubs, zero dead buttons.** |

### Category Breakdown (9 Categories)
- **File Management (`files`)**: 13 tools (includes Batch Renamer with recovery journal + verified undo, Checksum & Integrity Manifests, Magic & Bounded Hex Search, Split/Join, Folder Size, Content Search, Folder Sync, Version History)
- **PDF & Documents (`pdf`)**: 5 tools (Inspect, Merge, Split/Extract, Rotate/Reorder, Export to Images)
- **APK & App Studio (`apk`)**: 10 tools (APK Analyzer with DEX bounds validation + v1–v4 scheme breakdown + trusted publisher SHA-256 check + device SDK/ABI compatibility + explicit system installer handoff, Permissions, Signature, Native ELF `.so`, DEX Inspector, Components, Resources, Comparator, App Manager, Split APK/XAPK)
- **Archive Pro (`archive`)**: 7 tools (ZIP, 7Z/AES-256, TAR, TAR.GZ, TAR.BZ2, TAR.XZ, GZIP, BZIP2, XZ; proprietary RAR explicitly marked unsupported)
- **Media & Image (`media`)**: 9 tools (EXIF Viewer/Stripper with bounds/cycle hardening & post-strip verification, Image Convert/Resize/Compress, Collage/Grid, QR Generator, Video Inspector & Frame Capture, Lossless WAV Inspector & Trim, Audio/Media metadata)
- **Network & Transfer (`network`)**: 7 tools (3-Mode LAN Share, QR Share, Network & Cloud Diagnostics with strict secret redaction, SFTP/WebDAV/SMB status, Download Manager)
- **Security & Privacy (`security`)**: 9 tools (AES-256-GCM File Encrypt/Decrypt, Transactional Secure Vault + Recovery Scan + Biometric/Keystore status, **File Safety Check** [new in Part 5 — heuristic non-antivirus], Sensitive File Finder, Hidden Files, X.509 Certificate Inspector, Password/Key tools)
- **Text & Code (`code`)**: 10 tools (JSON/XML/CSV/Markdown/Regex/Base64/HTML Entities/Text Metrics/Sort & Dedupe/Case/Diff)
- **Storage & System (`storage`)**: 9 tools (Storage Analyzer with coverage & treemap, Duplicate Finder + 64-bit dHash Similar Media manual review, File Comparator with BOM/EOL/image dimensions, Empty Folders, Large Files, File Age/Temp, Directory Tree, **Device & System Info** [new in Part 5], **Backup Verifier & Restore Preview** [new in Part 5])

---

## Detailed Breakdown of New Part 5 Tools (3)

1. **`file_safety_check` (File Safety Check — `security`, `implemented`)**
   - **Files**: `src/lib/fileSafetyEngine.ts`, `server/lib/fileSafetyService.ts`, `src/components/tools/SecurityToolsWorkspace.tsx`, `server.ts` (`POST /api/tools/file-safety-check`).
   - **Capabilities**: Static, non-executing structural inspection detecting double extensions (`.pdf.apk`, `.jpg.exe`), magic-byte/extension spoofing, conservative polyglot markers, executable/script headers, active SVG/HTML/PDF scripts, malformed EXIF headers, GPS privacy markers, and ZIP path-traversal/expansion-ratio/nested-archive audits.
   - **Limitation**: Explicitly displays `FILE_SAFETY_DISCLAIMER` stating this is a local heuristic check only and **NOT** an antivirus or malware scanner.

2. **`device_system_info` (Device & System Info — `storage`, `implemented`)**
   - **Files**: `android/app/src/main/java/com/nexus/filemanager/DeviceDiagnosticsManager.java`, `server/lib/deviceDiagnosticsService.ts`, `src/lib/capacitorNative.ts`, `src/lib/api.ts`, `src/components/tools/StorageToolsWorkspace.tsx`, `server.ts` (`GET /api/tools/device-info`).
   - **Capabilities**: Reports OS/API level, supported ABIs, app version (`2.8.0` / `versionCode 24`), clearly separated whole-device RAM vs app-process heap/RSS memory, whole-volume vs app-accessible storage volumes, permission states, and connectivity summary.
   - **Privacy & Limitation**: Never collects IMEI, hardware serial numbers, SIM/IMSI, MAC addresses, or advertising IDs. Native Android ActivityManager/StatFs/ConnectivityManager paths require physical Android device verification.

3. **`backup_verifier` (Backup Verifier & Restore Preview — `storage`, `implemented`)**
   - **Files**: `server/lib/cloudAndBackupService.ts`, `src/components/tools/StorageToolsWorkspace.tsx`, `server.ts` (`POST /api/backups/:id/verify`, `POST /api/backups/:id/preview-restore`, `GET /api/backups/recovery-state`).
   - **Capabilities**: Verifies archive structure, manifest schema, and SHA-256 payload digests (`valid`/`invalid`/`unverified`), renders a strictly read-only dry-run restore preview (creates/replacements/skips/conflicts/size), enforces explicit `confirmOverwrite: true`, creates a pre-restore safety snapshot, and tracks recovery state.

---

## Detailed Breakdown of Non-`implemented` Tools (7)

### `partially_supported` (6)
1. **`apk_signature` (APK Signature)**
   - **Implemented**: Explicit `v1`/`v2`/`v3`/`v4` signature scheme breakdown, v1 JAR PKCS#7 X.509 certificate extraction, subject/issuer/validity/SHA-256 fingerprint display, trusted publisher SHA-256 comparison, and APK Comparator cert diff.
   - **Limitation**: Full cryptographic APK Signature Scheme v2/v3/v4 Merkle proof verification is never fabricated offline (`cryptographicallyVerified: false`); requires Android `apksigner` or Android `PackageManager.GET_SIGNING_CERTIFICATES` (`ApkInspector.java` on native Android).
2. **`dex_inspector` (DEX File Inspector)**
   - **Implemented**: Binary `classes*.dex` header parsing (`dex\n035`–`041`) with Part 5 bounds/offset/header validation (`headerValid`, `validationWarnings`, `isDecompiled: false`) plus bounded class name and printable string pool browsing.
   - **Limitation**: Full Dalvik bytecode-to-Java/Smali decompilation is outside the lightweight runtime and is explicitly disclosed (`isDecompiled: false`).
3. **`archive_extended_codecs` (7Z / RAR / XZ / BZIP2)**
   - **Implemented**: Real `7z-wasm` listing, creation, integrity testing, and staged extraction for `.7z` (AES-256 passwords), `.bz2`, `.xz`, `.tar.bz2`, `.tar.xz` alongside ZIP, TAR, TAR.GZ, and GZIP.
   - **Limitation**: Proprietary `.rar`/RAR5 is not bundled in open-source `7z-wasm` and is explicitly reported unsupported via `GET /api/archives/capabilities`.
4. **`video_inspector` (Video Inspector & Thumb)**
   - **Implemented**: Local HTML5 `<video>` metadata reading and lossless PNG keyframe capture via Canvas.
   - **Limitation**: Full video re-encoding / H.264 / HEVC compression requires FFmpeg or Android `MediaCodec`.
5. **`audio_inspector_trim` (Audio Inspector & Trim)**
   - **Implemented**: RIFF PCM WAV header inspection and lossless PCM WAV start/end trimming.
   - **Limitation**: Lossy MP3/AAC/Opus transcoding requires native/FFmpeg codecs.
6. **`ftp_sftp_smb` (SFTP / WebDAV / SMB / FTP)**
   - **Implemented**: Live WebDAV (HTTPS default, SSRF-protected) and live SFTP/SSH2 (`ssh2` with strict SHA-256 host-key pinning).
   - **Limitation**: Native SMB (CIFS), FTP, and FTPS drivers are not bundled and remain honestly disclosed.

### `device_test_required` (1 on Android / `unsupported` on Web)
1. **`installed_apps` (App Manager)**
   - **Implemented**: Native Android `InstalledAppsManager.java` + origin-locked `@JavascriptInterface` bridge in `MainActivity.java` + `<queries>` launcher intent in `AndroidManifest.xml`.
   - **Limitation**: Requires Android APK runtime; compiled in debug APK (`v2.8.0` / `versionCode 24`) and awaits physical Android device verification.
