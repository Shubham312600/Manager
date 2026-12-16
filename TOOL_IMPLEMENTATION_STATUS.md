# Tool Implementation Status — ZManager v2.10.0 (`versionCode 28`, Final Remaining Work Hardening)

Status figures below match `getRegistryCounts()` and `evaluateToolAvailability()` in `src/lib/toolsRegistry.ts` verbatim.

## 7-State Capability Model Summary (`TOOL_REGISTRY` = 79 Tools across 9 Categories)

| 7-State Capability Status | Static Registry Count | Web Runtime Count | Android Runtime Count | Notes |
| --- | ---: | ---: | ---: | --- |
| **`implemented`** | **72** | **72** | **72** | Full working implementation verified by automated host/CI tests (`npm test`, `./gradlew testDebugUnitTest`). |
| **`partially_supported`** | **6** | **6** | **6** | Real core functionality implemented and verified; honest codec/decompilation/protocol scope boundaries disclosed in UI & docs. |
| **`device_test_required`** | **1** | **0** | **1** | Native Android bridge implemented (`InstalledAppsManager.java`); requires physical Android device verification (`DEVICE_VERIFICATION_REPORT.md`). |
| **`permission_required`** | **0** | **0** | **0** | Evaluated dynamically when runtime storage/SAF/media permissions are ungranted. |
| **`credentials_required`** | **0** | **0** | **0** | Evaluated dynamically for cloud/network providers requiring OAuth/WebDAV/SFTP/FTPS/S3 credentials (OneDrive, Dropbox, S3 clients implemented & mock-server tested; live provider accounts require external credentials). |
| **`unsupported`** | **0** | **1** | **0** | On Desktop Web runtime, `installed_apps` evaluates to `unsupported` (Android APK required). |
| **`unavailable`** | **0** | **0** | **0** | Evaluated dynamically when a required backend/device service is unreachable. |
| **Total Registered in `TOOL_REGISTRY`** | **79** | **79** | **79** | **Zero fake stubs, zero dead buttons.** |

### Category Breakdown (9 Categories)
- **File Management (`files`)**: 13 tools (includes Batch Renamer with recovery journal + verified undo, Checksum & Integrity Manifests, Magic & Bounded Hex Search, Split/Join, Folder Size, Content Search, Folder Sync, local Version History)
- **PDF & Documents (`pdf`)**: 5 tools (Inspect including scanned-PDF no-text-layer detection, Merge, Split/Extract, Rotate/Reorder, Export to Images; PDF OCR explicitly unsupported without an OCR engine/language packs)
- **APK & App Studio (`apk`)**: 10 tools (APK Analyzer with real cryptographic v2/v3 Merkle + RSA/ECDSA/DSA + X.509 SPKI + v3 rotation + v1 MANIFEST.MF entry digest verification, DEX Adler-32/SHA-1 + `map_list`/`string_ids`/`type_ids`/`proto_ids`/`field_ids`/`method_ids`/`class_defs`/`class_data_item`/`code_item` + bounded Dalvik preview, Permissions, Signature, Native ELF `.so`, Components, Resources, Comparator, App Manager, Split APK/XAPK)
- **Archive Pro (`archive`)**: 7 tools (ZIP, 7Z/AES-256, TAR, TAR.GZ, TAR.BZ2, TAR.XZ, GZIP, BZIP2, XZ; RAR4/RAR5 magic-byte detection with extraction/creation explicitly unsupported due to proprietary RARLAB UnRAR license)
- **Media & Image (`media`)**: 9 tools (EXIF Viewer/Stripper with bounds/cycle hardening & post-strip verification, Image Convert/Resize/Compress, Collage/Grid, QR Generator, Binary MP4/MOV/WebM/MKV Video Probing & PNG Frame Capture, Binary WAV/MP3/FLAC/OGG Audio Probing & Atomic Verified Lossless PCM WAV Trim)
- **Network & Transfer (`network`)**: 7 tools (3-Mode LAN Share, QR Share, Network & Cloud Diagnostics with strict secret redaction, live WebDAV + SFTP + FTPS + opt-in FTP + honest SMB unsupported status, Download Manager)
- **Security & Privacy (`security`)**: 9 tools (AES-256-GCM File Encrypt/Decrypt, Transactional Secure Vault + Recovery Scan + Biometric/Keystore status, File Safety Check [heuristic non-antivirus], Sensitive File Finder, Hidden Files, X.509 Certificate Inspector, Password/Key tools)
- **Text & Code (`code`)**: 10 tools (JSON/XML/CSV/Markdown/Regex/Base64/HTML Entities/Text Metrics/Sort & Dedupe/Case/Diff)
- **Storage & System (`storage`)**: 9 tools (Storage Analyzer with coverage & treemap, Duplicate Finder + 64-bit dHash Similar Media manual review, File Comparator with BOM/EOL/image dimensions, Empty Folders, Large Files, File Age/Temp, Directory Tree, Device & System Info, Backup Verifier & Restore Preview)

---

## Detailed Breakdown of Key Hardened Tools

1. **`file_safety_check` (File Safety Check — `security`, `implemented`)**
   - **Files**: `src/lib/fileSafetyEngine.ts`, `server/lib/fileSafetyService.ts`, `src/components/tools/SecurityToolsWorkspace.tsx`, `server.ts` (`POST /api/tools/file-safety-check`).
   - **Capabilities**: Static, non-executing structural inspection detecting double extensions (`.pdf.apk`, `.jpg.exe`), magic-byte/extension spoofing, conservative polyglot markers, executable/script headers, active SVG/HTML/PDF scripts, malformed EXIF headers, GPS privacy markers, and ZIP path-traversal/expansion-ratio/nested-archive audits.
   - **Limitation**: Explicitly displays `FILE_SAFETY_DISCLAIMER` stating this is a local heuristic check only and **NOT** an antivirus or malware scanner.

2. **`device_system_info` (Device & System Info — `storage`, `implemented`)**
   - **Files**: `android/app/src/main/java/com/nexus/filemanager/DeviceDiagnosticsManager.java`, `server/lib/deviceDiagnosticsService.ts`, `src/lib/capacitorNative.ts`, `src/lib/api.ts`, `src/components/tools/StorageToolsWorkspace.tsx`, `server.ts` (`GET /api/tools/device-info`).
   - **Capabilities**: Reports OS/API level, supported ABIs, app version (`2.10.0` / `versionCode 28`), clearly separated whole-device RAM vs app-process heap/RSS memory, whole-volume vs app-accessible storage volumes, permission states, and connectivity summary.
   - **Privacy & Limitation**: Never collects IMEI, hardware serial numbers, SIM/IMSI, MAC addresses, or advertising IDs. Native Android ActivityManager/StatFs/ConnectivityManager paths require physical Android device verification.

3. **`backup_verifier` (Backup Verifier & Restore Preview — `storage`, `implemented`)**
   - **Files**: `server/lib/cloudAndBackupService.ts`, `src/components/tools/StorageToolsWorkspace.tsx`, `server.ts` (`POST /api/backups/:id/verify`, `POST /api/backups/:id/preview-restore`, `GET /api/backups/recovery-state`).
   - **Capabilities**: Verifies archive structure, manifest schema, and SHA-256 payload digests (`valid`/`invalid`/`unverified`), renders a strictly read-only dry-run restore preview (creates/replacements/skips/conflicts/size), enforces explicit `confirmOverwrite: true`, creates a pre-restore safety snapshot, and tracks recovery state.

---

## Detailed Breakdown of Non-`implemented` Tools (7)

### `partially_supported` (6)
1. **`apk_signature` (APK Signature)**
   - **Implemented (`server/lib/apkSignatureVerifier.ts`, `server/lib/apkAnalyzerService.ts`, `ApkInspector.java`)**: Real pure-`node:crypto` cryptographic verification of APK Signature Scheme **v2** (`0x7109871a`) and **v3** (`0xf05368c0`) including 1 MiB chunked Merkle tree SHA-256/SHA-512 verification (`0xa5`/`0x5a`), RSA-PSS / RSA-PKCS1-v1_5 / ECDSA / DSA signature checks, leaf X.509 SPKI matching, multi-signer and v3 proof-of-rotation (`0x3ba06f8c`) lineage parsing, plus v1 `META-INF/MANIFEST.MF` entry digest verification and trusted publisher SHA-256 comparison. Verified against the real compiled `app-debug.apk` (PASS) and a 1-byte tampered copy (`overallState: 'invalid'`, FAIL).
   - **Limitation**: APK Signature Scheme **v4** (external `.idsig`) and Verity chunk digests remain explicitly reported `unsupported`. Browser-only standalone mode (without Node backend or native `ApkInspector`) reports `present_unverified` for v2/v3 rather than faking verification.
2. **`dex_inspector` (DEX File Inspector)**
   - **Implemented (`server/lib/dexInspectorService.ts`, `POST /api/tools/dex/inspect`)**: Bounded binary parser for `classes*.dex` (`dex\n035`–`041`) verifying Adler-32 checksum (`[12..end]`) and SHA-1 signature (`[32..end]`), parsing `map_list`, `string_ids`, `type_ids`, `proto_ids`, `field_ids`, `method_ids`, `class_defs`, `class_data_item`, `code_item` headers, cross-references, and bounded Dalvik opcode preview (`disassemblyMode: 'dalvik_bytecode_preview'`, `isDecompiled: false`). Tested against real `classes.dex` from `app-debug.apk` and malformed/OOB fixtures.
   - **Limitation**: Full Java/Kotlin source decompilation (JADX/CFR/Fernflower) is not bundled and is explicitly disclosed (`isDecompiled: false`).
3. **`archive_extended_codecs` (7Z / RAR / XZ / BZIP2)**
   - **Implemented (`server/lib/archiveService.ts`)**: Real `7z-wasm` listing, creation, integrity testing, and staged extraction for `.7z` (AES-256 passwords), `.bz2`, `.xz`, `.tar.bz2`, `.tar.xz` alongside ZIP, TAR, TAR.GZ, and GZIP, plus RAR4 (`Rar!\x1a\x07\x00`) and RAR5 (`Rar!\x1a\x07\x01\x00`) magic-byte detection (`detectRarMagicSignature()`).
   - **Limitation**: Proprietary `.rar`/RAR5 extraction and creation remain explicitly unsupported via `GET /api/archives/capabilities` because RARLAB's UnRAR source license restricts redistribution and cannot be bundled safely under standard permissive open-source terms.
4. **`video_inspector` (Video Inspector & Thumb)**
   - **Implemented (`server/lib/mediaProbeService.ts`, `POST /api/tools/media/probe`)**: Header-only binary container probing for MP4/MOV (`ftyp`/`mvhd`/`stsd` codecs/duration/dimensions) and WebM/MKV (`EBML`), plus local HTML5 `<video>` metadata reading and lossless PNG keyframe capture via Canvas.
   - **Limitation**: Video transcoding / H.264 / HEVC / VP9 re-encoding requires FFmpeg or Android `MediaCodec` and is explicitly rejected via `rejectUnsupportedTranscoding()` (LGPL/GPL & APK size boundary).
5. **`audio_inspector_trim` (Audio Inspector & Trim)**
   - **Implemented (`server/lib/mediaProbeService.ts`, `POST /api/tools/media/probe`, `POST /api/tools/media/trim-wav`)**: Header-only binary probing for WAV, MP3 (`ID3v2`/MPEG frame), FLAC (`STREAMINFO`), and OGG (`OggS`), plus atomic, source-preserving, header-verified lossless PCM WAV trimming (`trimPcmWavFileSafe`).
   - **Limitation**: Lossy MP3/AAC/Opus transcoding is explicitly rejected via `rejectUnsupportedTranscoding()`.
6. **`ftp_sftp_smb` (SFTP / WebDAV / FTPS / FTP / SMB)**
   - **Implemented (`server/lib/ftpService.ts`, `server/lib/sftpService.ts`, `server/lib/cloudAndBackupService.ts`)**: Live WebDAV (HTTPS default, SSRF-protected), live SFTP/SSH2 (`ssh2` with strict SHA-256 host-key pinning), live explicit/implicit TLS 1.2+ **FTPS** (`basic-ftp@^6.2.6`, `rejectUnauthorized: true`, DNS-resolved SSRF protection, secret redaction), and opt-in plain **FTP** requiring `acknowledgeInsecurePlainFtp: true` (verified against a local RFC 959 TCP mock server).
   - **Limitation**: **SMB2/SMB3 (CIFS)** remains explicitly unsupported (`SMB_PROTOCOL_STATUS.supported === false`) because no maintained Node SMB2/3 client is available (`@marsaud/smb2` is unmaintained since 2022 and SMB1 is prohibited).

### `device_test_required` (1 on Android / `unsupported` on Web)
1. **`installed_apps` (App Manager)**
   - **Implemented**: Native Android `InstalledAppsManager.java` + origin-locked `@JavascriptInterface` bridge in `MainActivity.java` + `<queries>` launcher intent in `AndroidManifest.xml`.
   - **Limitation**: Requires Android APK runtime; compiled in debug APK (`v2.10.0` / `versionCode 28`) and awaits physical Android device verification (`DEVICE_VERIFICATION_REPORT.md` cases `APP-01`–`APP-06`).
