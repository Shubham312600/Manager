# Tool Implementation Status — Manager v2.2.0 (`versionCode 16`)

Status figures below match `getRegistryCounts()` in `src/lib/toolsRegistry.ts` verbatim.

## Status Summary

| Status Classification | Count | Percentage |
| --- | ---: | ---: |
| **Fully Implemented** | **63** | 90.0% |
| **Partially Implemented** (real core features working, documented codec/platform scope) | **4** | 5.7% |
| **Android Native Required** (real native Java bridge implemented; requires Android APK runtime) | **1** | 1.4% |
| **Requires Configuration / External Driver** (honestly surfaced; no fake simulation) | **2** | 2.9% |
| **Not Implemented / Fake Stubs** | **0** | 0.0% |
| **Total Registered in `TOOL_REGISTRY`** | **70** | **100.0%** |

## Detailed Breakdown of Non-Full Items

### Partially Implemented (4)
1. **`apk_signature` (APK Signature)**
   - **Implemented**: Real extraction of v1 JAR `META-INF/*.RSA/.DSA/.EC` PKCS#7 embedded X.509 certificates (`crypto.X509Certificate`), subject/issuer/validity/SHA-256 fingerprint reporting, and APK Signing Block v2/v3 magic header detection.
   - **Limitation**: Full cryptographic APK Signature Scheme v2/v3/v4 Merkle tree digest verification requires Android `apksigner` or Android `PackageManager.GET_SIGNING_CERTIFICATES` (implemented in `ApkInspector.java` for native Android).
2. **`dex_inspector` (DEX File Inspector)**
   - **Implemented**: Real binary parsing of every `classes*.dex` header (`dex\n035`–`041`, file size, header size, endian tag, string/type/proto/field/method/class ID counts, Adler32 checksum, SHA-1 signature).
   - **Limitation**: Full bytecode-to-Java/Smali decompilation is outside the lightweight browser/Node runtime and is not faked.
3. **`video_inspector` (Video Inspector & Thumb)**
   - **Implemented**: Local HTML5 `<video>` metadata reading (duration, resolution, file size) and lossless PNG frame/thumbnail capture via Canvas.
   - **Limitation**: Full video re-encoding / H.264 / HEVC compression requires FFmpeg or Android `MediaCodec` native pipelines not bundled in the web container.
4. **`audio_inspector_trim` (Audio Inspector & Trim)**
   - **Implemented**: Real RIFF PCM WAV header parser (`sampleRate`, `channels`, `bitsPerSample`, `durationSec`) and lossless PCM WAV start/end buffer trimming with WAV export.
   - **Limitation**: Lossy MP3/AAC/Opus transcoding requires native/FFmpeg audio codecs.

### Android Native Required (1)
1. **`installed_apps` (App Manager)**
   - **Implemented**: Real Android native module `InstalledAppsManager.java` + origin-locked `@JavascriptInterface` bridge in `MainActivity.java` + `<queries>` launcher intent in `AndroidManifest.xml` + typed JS wrappers in `src/lib/capacitorNative.ts`. Supports listing launcher apps, launching apps, opening Android App Info system settings, and sharing base APKs via `FileProvider`.
   - **Limitation**: Only executes inside the Android Capacitor APK runtime (not in a desktop web browser, where the UI clearly displays an Android APK runtime badge and explanation). Not yet tested on a physical Android device in this container (no JDK/Android SDK available).

### Requires Configuration / External Driver (2)
1. **`archive_extended_codecs` (7Z / RAR / XZ / BZIP2)**
   - **Implemented**: Live format capability matrix from `GET /api/archives/capabilities` showing full support for ZIP, TAR, TAR.GZ, and GZIP while explicitly marking 7Z, RAR, BZIP2, and XZ as requiring native codec binaries/WASM decoders.
2. **`ftp_sftp_smb` (FTP / SFTP / SMB)**
   - **Implemented**: Honest protocol status & security guidance screen inside `NetworkToolsWorkspace` linking directly to working WebDAV and LAN HTTP Sharing tools without mocking fake FTP/SFTP/SMB connections.
