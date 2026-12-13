# Manager Tools & Utilities Catalog — v2.2.0 (`versionCode 16`)

Every tool listed below is dynamically registered in `src/lib/toolsRegistry.ts` (`TOOL_REGISTRY.length === 70`). The Tools & Utilities hub computes its header badge (`70 Tools`) and every category count (`<N> Tools >`) directly from `TOOL_REGISTRY` at runtime — no counts are hardcoded.

## Summary by Category

| Category | ID | Tool Count |
| --- | --- | ---: |
| File Management Tools | `files` | 12 |
| APK & Android Tools | `apk` | 10 |
| Archive & Compression | `archive` | 7 |
| Image & Media Tools | `media` | 9 |
| Network & Cloud Utilities | `network` | 7 |
| Security & Privacy Tools | `security` | 8 |
| Text, Code & Document Tools | `code` | 10 |
| Storage & Device Utilities | `storage` | 7 |
| **Total Registered** | — | **70** |

## Complete Tool Registry (70 Tools)

### 1. File Management Tools (12)
| Tool ID | Name | Status | Workspace / Target | Key Capabilities |
| --- | --- | --- | --- | --- |
| `batch_renamer` | Batch Renamer | Fully Implemented | `batch_renamer` | Prefix/suffix, find/replace, regex, case transform, sequential numbering, extension preservation, live collision preview, atomic two-phase swap, 1-click Undo |
| `folder_sync` | Folder Sync | Fully Implemented | `folder_sync` | Local directory diff by size/mtime or SHA-256 hash + explicit previewed copy sync (`POST /api/tools/folder-compare`, `POST /api/tools/folder-sync`) |
| `file_permissions` | File Permissions | Fully Implemented | `file_permissions` | POSIX octal mode inspection & admin-gated `chmod` updates (`GET /api/properties`, `POST /api/permissions`) |
| `checksum_generator` | Checksum Generator | Fully Implemented | `checksum_generator` | Streaming MD5, SHA-1, SHA-256, SHA-512 hash calculation + expected-hash match verification (`POST /api/tools/checksums`) |
| `file_splitter` | File Splitter | Fully Implemented | `file_splitter` | Split large files into configurable parts with SHA-256 `.splitmanifest.json` and rejoin with SHA-256 integrity verification (`POST /api/tools/split-file`, `POST /api/tools/join-files`) |
| `file_metadata` | File Metadata | Fully Implemented | `file_metadata` | File size, MIME type, POSIX mode, owner/group UID/GID, timestamps, and SHA-256 digest (`GET /api/properties`) |
| `file_type_detector` | File Type Detector | Fully Implemented | `file_type_detector` | Magic-byte binary signature identification, extension-mismatch warnings, and bounded hex/ASCII header viewer (`GET /api/tools/inspect-magic`) |
| `folder_size` | Folder Size | Fully Implemented | `folder_size` | Recursive folder size, file/folder counts, and top largest child breakdown (`GET /api/tools/folder-size`) |
| `file_compare` | File Comparison | Fully Implemented | `navigate -> compare` | Side-by-side binary/text file diff view |
| `duplicate_finder` | Duplicate Finder | Fully Implemented | `navigate -> duplicates` | SHA-256 content-based duplicate file detection & safe cleanup |
| `content_search` | File Content Search | Fully Implemented | `content_search` | Plain-text or regex search across text files with line numbers & bounded read limits (`POST /api/tools/content-search`) |
| `batch_organizer` | Batch Organizer | Fully Implemented | `batch_organizer` | Previewed dry-run & confirmed file organization by category, extension, or year-month (`POST /api/tools/organize-folder`) |

### 2. APK & Android Tools (10)
| Tool ID | Name | Status | Workspace / Target | Key Capabilities |
| --- | --- | --- | --- | --- |
| `apk_analyzer` | APK Analyzer | Fully Implemented | `apk_suite` | Static inspection of `.apk`, `.xapk`, `.apks` (workspace or direct upload): package name, versionCode/Name, min/target SDK, ABIs, permissions, DEX count, ZIP breakdown, SHA-256 |
| `apk_permissions` | Permission Inspector | Fully Implemented | `apk_suite` (`permissions`) | Classifies `uses-permission` entries into Dangerous, Special, Normal, or Custom with static security observations |
| `apk_signature` | APK Signature | Partially Implemented | `apk_suite` (`signature`) | Extracts v1 JAR `META-INF/*.RSA/.DSA/.EC` PKCS#7 embedded X.509 certificates (subject, issuer, validity, SHA-256 fingerprint) and checks APK Signing Block v2/v3 magic marker; full cryptographic v2/v3/v4 Merkle proof verification requires Android `apksigner` / `PackageManager` |
| `installed_apps` | App Manager | Android Native Required | `installed_apps` | Lists launcher apps, launches apps, opens Android App Info settings, and shares base APK via `FileProvider` on Android (`InstalledAppsManager.java`); displays honest Android-only notice in web browser |
| `xapk_apks_inspector` | XAPK / APKS Inspector | Fully Implemented | `apk_suite` (`contents`) | Lists split APKs, OBB assets, and `manifest.json` inside `.xapk` / `.apks` bundles |
| `manifest_viewer` | Manifest Viewer | Fully Implemented | `apk_suite` (`manifest`) | Binary AXML `AndroidManifest.xml` parser displaying package attributes, activities, services, receivers, providers, debuggable/allowBackup/cleartext flags |
| `dex_inspector` | DEX File Inspector | Partially Implemented | `apk_suite` (`dex`) | Parses binary `classes*.dex` headers (magic/version, file size, string/type/proto/field/method/class counts, Adler32/SHA-1); full Smali/Java decompilation is intentionally not fabricated |
| `native_lib_inspector` | Native Lib Inspector | Fully Implemented | `apk_suite` (`native`) | Lists `lib/<abi>/*.so` native ELF binaries grouped by ABI (`arm64-v8a`, `armeabi-v7a`, `x86_64`, `x86`) with sizes |
| `apk_comparator` | APK Version Comparator | Fully Implemented | `apk_suite` (`compare`) | Compares two APK files side-by-side: version diff, size delta, added/removed permissions, ABI changes, entry diff (`POST /api/tools/apk/compare`) |
| `apk_content_browser` | APK Content Browser | Fully Implemented | `apk_suite` (`contents`) | Searchable file tree of all entries inside an APK/XAPK/APKS package with compressed vs. uncompressed sizes |

### 3. Archive & Compression (7)
| Tool ID | Name | Status | Workspace / Target | Key Capabilities |
| --- | --- | --- | --- | --- |
| `archive_manager` | Archive Manager | Fully Implemented | `navigate -> archives` | Full ZIP, TAR, TAR.GZ, GZIP browse, create, verify, extract with ZIP Slip & bomb protection |
| `batch_extract` | Extract Multiple | Fully Implemented | `archive_pro` (`batch_extract`) | Batch extraction of multiple archives into isolated subfolders with per-archive status (`POST /api/tools/archive/batch-extract`) |
| `archive_integrity` | Archive Integrity | Fully Implemented | `archive_pro` (`integrity`) | Streaming ZIP/TAR/TAR.GZ/GZIP integrity, ZIP Slip, symlink, and decompression bomb verification (`POST /api/archives/test`) |
| `archive_benchmark` | Compression Benchmark | Fully Implemented | `archive_pro` (`benchmark`) | Real deflate compression benchmark comparing ZIP levels 0, 1, 6, and 9 on a chosen file (`POST /api/tools/archive/benchmark`) |
| `archive_search` | Archive Content Search | Fully Implemented | `archive_pro` (`search`) | Searches filenames inside all ZIP/APK archives under a folder (`POST /api/tools/archive/search`) |
| `archive_compare` | Archive Comparison | Fully Implemented | `archive_pro` (`compare`) | Compares entries between two archives (`onlyLeft`, `onlyRight`, `differentSize`, `same`) (`POST /api/tools/archive/compare`) |
| `archive_extended_codecs` | 7Z / RAR / XZ / BZIP2 | Requires Configuration | `archive_pro` (`capabilities`) | Transparently displays backend archive codec matrix from `GET /api/archives/capabilities` without pretending unsupported formats work |

### 4. Image & Media Tools (9)
| Tool ID | Name | Status | Workspace / Target | Key Capabilities |
| --- | --- | --- | --- | --- |
| `image_compressor` | Image Compressor | Fully Implemented | `media_suite` (`compress`) | Local HTML5 Canvas JPEG/WebP quality compression with before/after byte count and download |
| `image_converter` | Image Converter | Fully Implemented | `media_suite` (`convert`) | Local format conversion between PNG, JPEG, and WebP |
| `image_resizer` | Image Resizer | Fully Implemented | `media_suite` (`resize`) | Local pixel dimension resizing and 90°/180°/270° rotation |
| `video_inspector` | Video Inspector & Thumb | Partially Implemented | `media_suite` (`video`) | Local HTML5 `<video>` duration/resolution inspection and PNG keyframe capture; full H.264/HEVC transcoding requires FFmpeg/MediaCodec |
| `exif_viewer` | EXIF Viewer | Fully Implemented | `media_suite` (`exif`) | Pure binary JPEG EXIF/TIFF/GPS & PNG/GIF/WebP header parser (`src/lib/exifAndMediaEngine.ts`) |
| `metadata_cleaner` | Image Metadata Cleaner | Fully Implemented | `media_suite` (`exif`) | Strips EXIF/GPS metadata by clean Canvas pixel re-encoding and exports a scrubbed copy |
| `image_compare` | Image Comparison | Fully Implemented | `media_suite` (`compare`) | Interactive split-slider visual comparison of two images |
| `audio_inspector_trim` | Audio Inspector & Trim | Partially Implemented | `media_suite` (`audio`) | Real PCM WAV header inspector and lossless start/end WAV buffer trimmer; MP3/AAC re-encoding requires native/FFmpeg codecs |
| `thumbnail_generator` | Thumbnail Generator | Fully Implemented | `media_suite` (`video`) | Extracts full-resolution PNG frames from any playable local video at the chosen timestamp |

### 5. Network & Cloud Utilities (7)
| Tool ID | Name | Status | Workspace / Target | Key Capabilities |
| --- | --- | --- | --- | --- |
| `webdav_tools` | WebDAV Tools | Fully Implemented | `navigate -> cloud` | Full SSRF-safe WebDAV account management, connection testing, browsing, upload/download, and two-way sync |
| `lan_http_share` | LAN Sharing & QR | Fully Implemented | `network_suite` (`lan_share`) | Explicit subfolder-only Start/Stop read-only LAN HTTP server (direct RFC 1918 Wi-Fi/Ethernet bind, `timingSafeEqual`/`MessageDigest.isEqual` 192-bit token, bounded connections/headers, per-IP `429` throttling, 15m idle expiry, paginated HTML, symlink filter, persistent top Stop banner, offline ISO/IEC 18004 QR) |
| `cloud_manager` | Cloud Manager | Fully Implemented | `navigate -> cloud` | Live Firebase/Google Drive & WebDAV dashboard, quota gauge, multi-provider search, backup & restore |
| `ftp_sftp_smb` | FTP / SFTP / SMB | Requires Configuration | `network_suite` (`protocols`) | Honest protocol availability & security guidance for unbundled FTP/SFTP/SMB drivers |
| `connection_diagnostics` | Connection Diagnostics | Fully Implemented | `network_suite` (`diagnostics`) | Live backend `/api/health` latency test, browser online/offline status, and WebDAV server reachability checks |
| `network_transfers` | Transfer History | Fully Implemented | `navigate -> transfers` | Live operation/transfer queue and history |
| `cloud_backup_scheduler` | Backup Scheduler | Fully Implemented | `navigate -> cloud` | SHA-256 verified ZIP backup creation, restore, and Android WorkManager sync scheduler |

### 6. Security & Privacy Tools (8)
| Tool ID | Name | Status | Workspace / Target | Key Capabilities |
| --- | --- | --- | --- | --- |
| `file_encryption` | File Encryption | Fully Implemented | `security_suite` (`crypto`) | Real per-file `scrypt` key derivation + authenticated `AES-256-GCM` `.zmenc` encryption/decryption (wrong passphrase fails authentication; passphrases never stored) |
| `secure_vault` | Secure File Vault | Fully Implemented | `security_suite` (`vault`) | Encrypted vault container (`STORAGE_BASE/secure_vault`) with lock, unlock-to-path, and delete (`POST /api/tools/vault/*`) |
| `privacy_cleaner` | Privacy Cleaner | Fully Implemented | `security_suite` (`privacy`) | Clears app recent file history, toolbox search/usage history, and surfaces explicit flash-storage / SSD deletion disclaimer |
| `sensitive_file_finder` | Sensitive File Finder | Fully Implemented | `security_suite` (`sensitive`) | Scans internal storage for sensitive file extensions/patterns (`.env`, `.pem`, `.key`, `.p12`, `.jks`, `.keystore`, `id_rsa`, credential configs) |
| `hidden_file_viewer` | Hidden File Viewer | Fully Implemented | `security_suite` (`hidden`) | Recursively lists dotfiles and hidden directories under a chosen folder |
| `certificate_inspector` | Certificate Inspector | Fully Implemented | `security_suite` (`certificate`) | Real Node `crypto.X509Certificate` inspection for `.pem`, `.crt`, `.cer`, `.der` (subject, issuer, serial, validity, SHA-256/SHA-1 fingerprints, key type) |
| `file_integrity_verifier` | Integrity Verifier | Fully Implemented | `checksum_generator` | Verifies computed SHA-256 / SHA-512 / SHA-1 / MD5 against an expected digest |
| `permission_auditor` | Permission Auditor | Fully Implemented | `file_permissions` | Inspects POSIX permission modes and updates access rights (admin-gated) |

### 7. Text, Code & Document Tools (10)
| Tool ID | Name | Status | Workspace / Target | Key Capabilities |
| --- | --- | --- | --- | --- |
| `json_tools` | JSON Formatter | Fully Implemented | `code_suite` (`json`) | Pretty-print, minify, syntax error diagnostics, key/depth stats, copy, download, workspace file load |
| `xml_tools` | XML Formatter | Fully Implemented | `code_suite` (`xml`) | Indented XML formatting and tag-balance validation |
| `regex_tester` | Regex Tester | Fully Implemented | `code_suite` (`regex`) | Live JS `RegExp` flag testing, indexed match highlights, capture groups, and error handling |
| `encoders_decoders` | Base64 / URL / HTML | Fully Implemented | `code_suite` (`encode`) | Full UTF-8 safe Base64, URL percent-encoding, and HTML entity encode/decode |
| `csv_editor` | CSV Viewer & Editor | Fully Implemented | `code_suite` (`csv`) | RFC-4180 CSV parser, interactive cell table editor, live serialization, and `.csv` export |
| `markdown_preview` | Markdown Previewer | Fully Implemented | `code_suite` (`markdown`) | Safe AST-to-React Markdown renderer (zero `dangerouslySetInnerHTML`) |
| `text_diff` | Text Diff | Fully Implemented | `code_suite` (`diff`) | Line-by-line LCS diff highlighter (added, removed, unchanged counts) |
| `text_transforms` | Text Utilities | Fully Implemented | `code_suite` (`transform`) | Word/char/line/UTF-8 byte counter, reading time estimate, line sorting, deduplication, and case conversion (`upper`, `lower`, `title`, `camel`, `snake`, `kebab`) |
| `hex_viewer` | Hex & Binary Viewer | Fully Implemented | `file_type_detector` | Bounded paginated 2 KB offset hex + ASCII inspector for arbitrary workspace files |
| `code_editor_studio` | Code & App Studio | Fully Implemented | `navigate -> studio` | Full multi-file code editor and web app builder workspace |

### 8. Storage & Device Utilities (7)
| Tool ID | Name | Status | Workspace / Target | Key Capabilities |
| --- | --- | --- | --- | --- |
| `storage_analyzer` | Storage Health | Fully Implemented | `navigate -> analyzer` | Category storage breakdown and disk usage charts |
| `large_file_finder` | Large File Finder | Fully Implemented | `storage_suite` (`large`) | Threshold-configurable largest file scanner with explicit multi-select safe delete (`GET /api/tools/large-files`) |
| `empty_folder_finder` | Empty Folder Finder | Fully Implemented | `storage_suite` (`empty`) | Recursive empty directory detector with previewed removal (`GET /api/tools/empty-folders`) |
| `directory_tree` | Directory Tree Viewer | Fully Implemented | `storage_suite` (`tree`) | Depth-bounded ASCII directory tree generator with 1-click copy (`GET /api/tools/directory-tree`) |
| `file_age_cleanup` | Age & Temp Inspector | Fully Implemented | `storage_suite` (`age`) | Age bucket breakdown (`<7d`, `7-30d`, `30-90d`, `90d+`) and temporary file detector (`.tmp`, `.bak`, `.log`, `.cache`, `~`) |
| `dual_pane_explorer` | Dual-Pane Browser | Fully Implemented | `navigate -> dual` | MT-style dual-pane file management view |
| `sdcard_usb_storage` | SD Card & USB OTG | Fully Implemented | `navigate -> sdcard` | External removable storage / Android SAF document-tree explorer |
