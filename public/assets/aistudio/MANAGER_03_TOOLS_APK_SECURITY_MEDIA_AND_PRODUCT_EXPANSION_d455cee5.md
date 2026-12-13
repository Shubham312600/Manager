# MANAGER — IMPLEMENTATION MASTER FILE 3
# Tools & Utilities, APK Studio, Security, Media, UX and New Product Features

**Repository:** `Shubham312600/Manager`  
**Baseline inspected:** `main`, app version `2.1.0`, Android `versionCode 15`  
**Purpose:** Improve the existing 70-tool ecosystem, finish incomplete tools and add high-value advanced capabilities without turning Tools & Utilities into a grid of fake features.

## 0. Primary objective

The repository already has a 70-tool registry. Do not simply add registry entries. First trace every tool to its actual implementation and classify it as:
- fully functional;
- partially functional;
- UI-only;
- platform-dependent;
- configuration-dependent;
- not implemented.

A tool counts as implemented only when its real operation works and has tests.

Preserve the Manager identity and navigation. Make Tools & Utilities searchable, categorized, fast and extensible.

---

# 1. Tool registry and Tools & Utilities experience

## 1.1 Central registry

Audit `toolsRegistry.ts` and related UI. Each definition should contain:
- stable unique ID;
- name and description;
- category and icon;
- search keywords;
- supported file types;
- platform requirements;
- required permissions;
- availability requirements;
- implementation status;
- route/component;
- favorite support;
- last-used tracking;
- settings schema where required.

Avoid duplicated metadata.

## 1.2 Honest availability states

Use:
- Available;
- Requires permission;
- Requires Android;
- Requires configuration;
- Limited support;
- Coming soon.

Never mark a placeholder as Available. Coming-soon items must not masquerade as functional.

## 1.3 Search and categories

Implement instant search by name, description, category, file type and keyword; clear/no-result states; recent searches; category shortcuts; view-all; favorites; recently used; pinning and ordering. Persist preferences.

## 1.4 Performance/accessibility

Lazy-render long lists. Do not mount all tool screens simultaneously. Support small phones/tablets, avoid overflow/clipping, add screen-reader labels, use consistent icons, respect theme and keep animation subtle.

---

# 2. Audit and complete all existing 70 tools

1. Read every registry entry.
2. Trace it to real implementation.
3. Identify local/native/backend/provider dependencies.
4. Test it.
5. Record limitations.
6. Fix broken tools.
7. Remove dead entries or mark them honestly.
8. Update catalog/status.

Create a matrix containing ID, name, category, source implementation, UI route, actual operation, native dependency, permission, test, status and limitation.

A registry entry is not proof of a completed feature.

---

# 3. APK & Android Studio

The current repository already has APK analysis, manifest inspection and DEX header inspection. Extend it into a real APK analysis workspace.

## 3.1 APK Analyzer

Inspect package name, application label, version name/code, min/target SDK, supported SDK range where available, ABIs, APK size, icon, requested permissions, signing information, manifest components, resources, DEX files and native libraries.

Show parsing source and unavailable fields honestly.

## 3.2 Manifest Viewer

Display activities, services, receivers, providers, intent filters, exported flags, permissions, application flags, SDK settings and network-security config references.

Do not label a configuration finding as a confirmed exploit.

## 3.3 Permission Inspector

Classify normal, dangerous, signature/privileged where identifiable, special app access, custom and unknown permissions. Show name, protection level, manifest declaration, explanation and potential risk.

Do not infer that a permission is currently granted unless installed-package APIs verify it.

## 3.4 APK Signature Inspector

Implement signer certificate extraction, subject/issuer, validity dates, SHA-256 fingerprint, signer count, signing scheme information and cryptographic verification where supported.

Distinguish:
- certificate parsed;
- signature cryptographically verified;
- signer identity trusted under a defined trust policy.

Never display “Verified” merely because a certificate was parsed.

## 3.5 Installed App Manager

Using PackageManager and permitted package visibility:
- list launchable apps;
- icon/label;
- package/version/version code;
- launch app;
- open app settings;
- inspect supported metadata;
- share/export APK only where permitted.

Do not promise a complete installed-app list if package visibility restrictions apply. Do not silently uninstall, disable or modify apps.

## 3.6 APK/XAPK/APKS inspection

Inspect APK, split APK sets, XAPK and APKS where formats are supported. Show base/split APKs, assets, native libraries, package/version consistency and ABI details.

Installation must use Android Package Installer with explicit confirmation. Never bypass Android security.

## 3.7 Advanced reverse engineering

Progressively add:
- APK content browser;
- resource table inspector;
- resource viewer;
- DEX header/table inspector;
- DEX string/class/method index browser;
- Smali viewer only with a real DEX disassembler;
- native `.so`/ELF metadata inspector;
- APK version comparator;
- APK hash/file comparison;
- certificate fingerprint comparison.

Do not claim JADX-like Java decompilation unless a real compatible decompiler is integrated, licensing is checked and actual APKs are tested. Do not fake decompilation by displaying strings or manifest data.

---

# 4. File integrity and core utilities

## 4.1 Checksum Generator

Support MD5, SHA-1, SHA-256 and SHA-512; single/batch files; streaming large files; copy/export; compare supplied hash; mismatch warning. Clearly label MD5/SHA-1 as unsuitable for modern security verification.

## 4.2 File Type Detector

Detect by signature where possible, compare signature and extension, show MIME type, warn on mismatch and identify unknown formats. Do not rely only on extension.

## 4.3 Metadata Inspector

Inspect supported name, size, MIME, extension, modified/creation time where available, location, image EXIF and audio/video/document metadata. Distinguish unavailable from empty.

## 4.4 Batch Renamer

Prefix/suffix, find/replace, sequence numbering, templates, extension preservation, preview, collision detection and safe undo. Never silently overwrite.

## 4.5 File Splitter/Joiner

Split by part size/equal parts; predictable names; join compatible sets; detect missing/duplicate/out-of-order parts; verify output size/checksum; progress/cancel; no silent overwrite.

## 4.6 Folder comparison

Compare names, sizes, timestamps and optional hashes. Show left-only/right-only/changed/conflict. Preview operations. Destructive two-way sync is not default.

## 4.7 Additional file utilities

Complete and test:
- directory tree viewer;
- empty-folder finder;
- large-file finder;
- file age analyzer;
- line sorter;
- duplicate-line remover;
- text diff;
- hex viewer;
- binary inspector;
- regex tester;
- JSON formatter/validator/minifier;
- XML formatter/validator;
- CSV viewer/editor;
- Markdown preview;
- Base64 encode/decode;
- URL encode/decode;
- HTML entity encode/decode.

Process large files efficiently. Do not load huge files into memory without strict limits.

---

# 5. Security and privacy tools

Audit existing encryption/vault implementation before extending.

## 5.1 Encryption/decryption

- authenticated encryption such as AES-256-GCM;
- secure random nonce/IV, unique per key;
- password-based key derivation using a suitable modern KDF and strong parameters;
- versioned file format with algorithm metadata;
- authentication-tag verification;
- wrong-password/corruption errors;
- streaming or bounded-memory large-file processing;
- no password in logs/preferences;
- temporary cleanup on failure;
- preserve original unless explicitly replaced.

Use established cryptographic libraries. Do not invent primitives.

## 5.2 Secure Vault

Encrypted contents, secure key management, biometric/device authentication, auto-lock, recovery warning, safe export/restore and key lifecycle. Hidden folders alone are not security.

Explain that losing the encryption key may make files unrecoverable.

## 5.3 Sensitive File Finder

Scan only authorized locations. Support common private document types, user-selected filename patterns and optional local content patterns. Local-first, explicit consent, exclusions, false-positive explanation and no destructive action without confirmation. Do not upload file content by default.

## 5.4 Integrity and certificate tools

- checksum verification and batch reports;
- certificate metadata/fingerprint/expiry;
- signature verification where supported;
- explain trust limitations;
- do not claim malware detection from checksum alone.

## 5.5 Secure deletion/privacy cleanup

Explain flash-storage limitations. Never claim guaranteed forensic erasure. Show target, size, impact and limitations; require confirmation.

---

# 6. Media Studio

Use real maintained libraries or Android APIs.

## 6.1 Image tools

Image compressor, converter, resizer, cropper, rotator, EXIF viewer, metadata cleaner, image comparison, thumbnail generator and format inspector.

Preview output, preserve original by default, allow format/quality/dimension settings, confirm metadata removal and handle large images safely.

## 6.2 Video tools

Metadata inspector, thumbnail extractor, compressor, conversion only where codecs exist, and trim/cut where supported. Prefer Android MediaCodec. Show real codec support and settings. Never fake conversion progress.

## 6.3 Audio tools

Metadata inspector, trimmer, format inspector, conversion only with real codec support and batch metadata viewer. Document unsupported codecs/licensing.

---

# 7. PDF and document studio

Recommended major addition:
- PDF viewer improvements;
- merge;
- split;
- extract selected pages;
- reorder;
- rotate;
- compress where supported;
- metadata viewer;
- page thumbnails;
- OCR scanned documents;
- searchable OCR output where supported;
- export pages to images.

Requirements:
- local processing by default;
- user-selected output;
- preserve original;
- show OCR engine/language availability;
- distinguish text PDF from scanned image PDF;
- warn about quality loss;
- handle encrypted/password-protected PDFs safely.

Do not claim OCR for languages unsupported by the installed engine.

---

# 8. Advanced LAN and network utilities

Coordinate with the transfer engine in file 2 and hardening requirements in file 1.

Add two-way Wi-Fi transfer, receive from browser, phone-to-phone transfer, QR pairing, connection diagnostics, local device discovery, transfer history and optional local HTTP server.

### Two-way transfer flow

1. User explicitly starts sharing.
2. User selects files/folder and whether receive mode is enabled.
3. App creates short-lived pairing token.
4. Show QR and local address.
5. Other device pairs.
6. Show remote session identity.
7. Receive only into a user-selected folder.
8. Allow cancellation.
9. Expire session and revoke token.
10. Provide immediate Stop action.

Do not expose all storage by default.

---

# 9. High-value additional product features

Implement after core reliability is established.

## 9.1 Advanced File Operation Center

Dedicated screen for active, queued, paused, failed and completed operations. Show progress, speed, conflict actions, retry/cancel and recovery after restart. Reuse the persistent queue in file 2; do not create a second queue.

## 9.2 Biometric Secure Vault

Integrate Android BiometricPrompt and Keystore-backed keys. Flow: create vault; generate key securely; enable biometric/device auth; lock on timeout/background; authenticate to unlock; decrypt only required content; handle key invalidation through recovery/re-authentication. Never store biometric data.

## 9.3 Smart Storage Intelligence

Visual treemap, largest files, duplicate recommendations, old files, empty folders, category breakdown, history and cleanup preview. Respect grants and never delete automatically.

## 9.4 File Version History

For supported app-managed files, preserve previous version before overwrite, store metadata, compare/restore, retention and storage use. Do not promise universal history for providers that do not support it.

## 9.5 Professional tablet workspace

Dual-pane layout, drag/drop, keyboard shortcuts, external keyboard, multi-window and resizable panels where supported.

## 9.6 OCR/document scanning

Camera/document import, crop/perspective correction, OCR, text extraction, searchable PDF where supported, local processing by default and language availability.

## 9.7 Cloud-to-cloud transfer

After provider support is real: select source/destination accounts; preview item count/size; use server-side copy if supported or stream through device; preserve supported metadata; conflict resolution; verify; resume/retry. Do not route all data through backend unnecessarily.

---

# 10. UI design

Preserve Manager identity and navigation.

Recommended Tools landing page:
1. header/menu/brand/search/theme;
2. Tools & Utilities title/description;
3. dynamic count of actually registered tools;
4. global search;
5. horizontal category shortcuts;
6. favorites;
7. recently used;
8. tool categories;
9. genuinely new/updated tools;
10. existing bottom navigation.

Categories: File Management, APK & Android, Storage, Text & Code, Archive, Image & Media, PDF & Documents, Network & Cloud, Security & Privacy, System Utilities.

Cards need icon, name, short description, favorite action, availability and navigation. Every card must open a working tool. Add permission-required, unsupported, configuration-required and operation-failed states with useful next steps.

---

# 11. Tool execution architecture

Use existing modules where possible; do not duplicate services.

Conceptual services:
- ToolRegistry;
- ToolAvailabilityService;
- ToolExecutionService;
- ToolPermissionService;
- ToolHistoryService;
- ToolFavoritesService;
- ToolSettingsService;
- NativeToolBridge;
- FileOperationService.

Every tool must validate input/access/capability/permission, execute real logic, report progress honestly, support cancellation where possible, return structured errors and clean temporary files. Do not put all logic in one React component.

---

# 12. Implementation phases

**Phase 1 — Existing tools audit:** verify all 70 entries, repair broken tools, remove dead entries, update status.

**Phase 2 — Tools UX/registry:** search, categories, favorites, recents, persistent preferences, availability.

**Phase 3 — APK Studio:** analyzer, manifest, permissions, signatures, installed apps, split APK, DEX/ELF.

**Phase 4 — File utilities:** renamer, checksum, metadata, type detector, split/join, folder compare, hex/binary.

**Phase 5 — Security:** encryption audit, vault, biometric, sensitive finder, integrity.

**Phase 6 — Media/PDF:** image operations, supported video/audio, PDF operations and OCR.

**Phase 7 — Product expansion:** File Operation Center UI, storage intelligence, version history, tablet workspace, two-way transfer UX.

---

# 13. Testing requirements

For every tool test valid/invalid/empty/large inputs, unsupported formats, denied/revoked permission, missing source, existing destination, storage full, cancellation, corruption, restart and security edge cases.

APK tools need real samples: simple APK, multi-DEX, split set, native libraries, malformed, signed/unsigned fixtures where applicable.

Encryption tests: correct/wrong password, modified ciphertext/header, truncation, nonce/tag validation, large file and cancellation.

Media/PDF tests need real files and unsupported codecs.

Run TypeScript, full tests, unit/integration, production frontend build, Android build and device/emulator tests. A web preview is not native verification.

---

# 14. Documentation

Create/update:
- `TOOLS_CATALOG.md`
- `TOOL_IMPLEMENTATION_STATUS.md`
- `TOOL_ARCHITECTURE.md`
- `TOOL_SECURITY_AUDIT.md`
- `TOOL_TEST_REPORT.md`
- `KNOWN_LIMITATIONS.md`
- `CHANGELOG.md`

Each tool status must be one of fully implemented, partially implemented, UI only, Android native required, permission required, external configuration required or not implemented. Include test evidence and limitations.

---

# 15. Definition of done

- Tools page is searchable, categorized and responsive.
- Count derives from actual registry.
- Every registry entry has truthful status.
- Existing 70 tools are audited and repaired where possible.
- APK Studio performs real parsing/verification.
- No fake decompiler or false signature claims.
- Integrity tools stream large files.
- Encryption uses authenticated cryptography and proper key management.
- Media/PDF use real processing engines.
- Network tools use secure transfer/session handling.
- New features work end-to-end, not just as cards.
- Every feature has tests and documented limitations.

## Final report

Actual registry count; fully implemented/partial/UI-only counts; tools repaired and added; native methods; libraries/licenses; tests executed; Android/device verification; remaining limitations.

**Prioritize functional, secure and tested tools over a larger count of incomplete tools.**
