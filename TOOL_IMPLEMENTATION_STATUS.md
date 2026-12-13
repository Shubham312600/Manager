# Tool Implementation Status — Manager v2.4.0 (`versionCode 19`)

Status figures below match `getRegistryCounts()` in `src/lib/toolsRegistry.ts` verbatim.

## Status Summary

| Status Classification | Count | Percentage |
| --- | ---: | ---: |
| **Fully Implemented** | **69** | 90.8% |
| **Partially Implemented (`Limited` badge)** (real core features working, documented codec/platform scope) | **6** | 7.9% |
| **Android Native Required (`APK` badge)** (real native Java bridge implemented; requires Android APK runtime) | **1** | 1.3% |
| **Requires Configuration / External Driver** | **0** | 0.0% |
| **Not Implemented / Fake Stubs** | **0** | 0.0% |
| **Total Registered in `TOOL_REGISTRY`** | **76** | **100.0%** |

## Detailed Breakdown of Non-Full Items

### Partially Implemented / Limited Support (6)
1. **`apk_signature` (APK Signature)**
   - **Implemented**: 3-stage signature trust inspection — detects v1 JAR / v2 / v3 / v4 signature artifacts, parses v1 JAR `META-INF/*.RSA/.DSA/.EC` PKCS#7 embedded X.509 certificates (`crypto.X509Certificate`), displays subject/issuer/validity/SHA-256 fingerprint, and compares signer fingerprints in APK Comparator.
   - **Limitation**: Full cryptographic APK Signature Scheme v2/v3/v4 Merkle tree digest verification is never fabricated in static JS/Node analysis (`cryptographicallyVerified: false`) and requires Android `apksigner` or Android `PackageManager.GET_SIGNING_CERTIFICATES` (implemented in `ApkInspector.java` for native Android).
2. **`dex_inspector` (DEX File Inspector)**
   - **Implemented**: Real binary parsing of every `classes*.dex` header (`dex\n035`–`041`, file size, header size, endian tag, string/type/proto/field/method/class ID counts, Adler32 checksum, SHA-1 signature) plus interactive class name (`Lcom/...;`) and printable string pool browsing.
   - **Limitation**: Full Dalvik bytecode-to-Java/Smali decompilation is outside the lightweight browser/Node runtime and is not faked.
3. **`archive_extended_codecs` (7Z / RAR / XZ / BZIP2)**
   - **Implemented**: Real `7z-wasm` listing, creation, integrity testing, and staged extraction for `.7z` (including AES-256 passwords), `.bz2`, `.xz`, `.tar.bz2`, and `.tar.xz` alongside ZIP, TAR, TAR.GZ, and GZIP.
   - **Limitation**: Proprietary `.rar` / RAR5 uses a non-free codec license not bundled in open-source `7z-wasm` and is explicitly marked unsupported via `GET /api/archives/capabilities`.
4. **`video_inspector` (Video Inspector & Thumb)**
   - **Implemented**: Local HTML5 `<video>` metadata reading (duration, resolution, file size) and lossless PNG frame/thumbnail capture via Canvas.
   - **Limitation**: Full video re-encoding / H.264 / HEVC compression requires FFmpeg or Android `MediaCodec` native pipelines not bundled in the web container.
5. **`audio_inspector_trim` (Audio Inspector & Trim)**
   - **Implemented**: Real RIFF PCM WAV header parser (`sampleRate`, `channels`, `bitsPerSample`, `durationSec`) and lossless PCM WAV start/end buffer trimming with WAV export.
   - **Limitation**: Lossy MP3/AAC/Opus transcoding requires native/FFmpeg audio codecs.
6. **`ftp_sftp_smb` (SFTP / WebDAV / SMB / FTP)**
   - **Implemented**: Live **WebDAV** (HTTPS default, SSRF-protected) and live **SFTP / SSH2** (`ssh2` with strict SHA-256 host-key pinning, password or private-key auth, full CRUD).
   - **Limitation**: Native **SMB (CIFS)**, **FTP**, and **FTPS** protocol drivers are not bundled and remain honestly disclosed without simulation.

### Android Native Required (1)
1. **`installed_apps` (App Manager)**
   - **Implemented**: Real Android native module `InstalledAppsManager.java` + origin-locked `@JavascriptInterface` bridge in `MainActivity.java` + `<queries>` launcher intent in `AndroidManifest.xml` + typed JS wrappers in `src/lib/capacitorNative.ts`. Supports listing launcher apps, launching apps, opening Android App Info system settings, and sharing base APKs via `FileProvider`.
   - **Limitation**: Only executes inside the Android Capacitor APK runtime (not in a desktop web browser, where the UI clearly displays an Android `APK` runtime badge and explanation). Physical device / emulator verification is required once compiled in CI or Android Studio.
