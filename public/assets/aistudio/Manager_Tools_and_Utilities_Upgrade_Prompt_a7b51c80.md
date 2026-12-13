# MANAGER — COMPLETE TOOLS & UTILITIES UPGRADE
## Master UI Redesign + 50+ Functional Tools Implementation Specification

**Project:** Manager Android File Manager  
**Target:** Existing Manager repository  
**Reference:** Attached upgraded Tools & Utilities UI image  
**Scope:** Complete professional toolbox — 50+ tools, including APK/Android, file management, media, archives, networking, cloud and security.

---

# 1. PRIMARY OBJECTIVE

Upgrade the existing Tools & Utilities page into a professional, expandable toolbox containing 50+ useful tools.

This is an implementation task.

You must inspect the existing source code, understand its architecture and implement the actual functionality.

Do not just create a design, mockup, plan, placeholder buttons or documentation.

The attached image is the primary visual reference. Rebuild the interface using real application components.

The final result must:
- Match the reference design closely.
- Preserve the existing Manager application identity.
- Integrate with the existing file manager.
- Use real Android capabilities where available.
- Use the existing Express backend where required.
- Work with the current local development setup.
- Support future tool additions without redesigning the entire page.

**Important existing project constraints:**
- Preserve the existing framework and architecture.
- The frontend currently uses React/TypeScript with Capacitor Android integration.
- The backend currently uses Express.
- Do not migrate Express to Fastify.
- The backend is not deployed yet.
- Do not require Render, Railway, Vercel or another hosting service.
- Do not put secrets into the APK or frontend.
- Do not remove working existing features.

---

# 2. NEW TOOLS PAGE UI

## 2.1 Header

Implement:
- Hamburger menu.
- Manager logo.
- Manager title.
- Search icon.
- Theme toggle.
- Tools & Utilities heading.
- Short description.
- Total available tool count.

The total count must come from the actual registered tools, not a hardcoded number.

## 2.2 Global Tool Search

Add a prominent search bar.

Search across:
- Tool names.
- Descriptions.
- Categories.
- Supported file types.
- Keywords.
- Tags.

Examples:
- Searching `APK` shows APK-related tools.
- Searching `compress` shows compression utilities.
- Searching `SHA256` shows checksum tools.
- Searching `JSON` shows JSON utilities.

Requirements:
- Instant search.
- Search history.
- Recent searches.
- Clear search.
- No-result screen.
- Keyboard-friendly behavior.
- Search filters.
- Search results grouped by category.

## 2.3 Category Shortcuts

Create attractive horizontal category shortcuts:

1. Files
2. APK
3. Media
4. Archive
5. Network
6. Security
7. Code
8. Storage

Allow horizontal scrolling.

Tapping a category should navigate to its corresponding section.

## 2.4 Tool Cards

Every tool card should have:
- Icon.
- Tool name.
- Short description.
- Favorite button.
- Availability indicator where necessary.
- Navigation arrow or clear interaction.
- Optional badge such as New, Beta or Android Required.

Tool cards must open actual working tool screens.

Do not display a tool as available if its implementation is missing.

Use clear states:
- Available.
- Requires permission.
- Requires configuration.
- Android-only.
- Coming soon.

Do not label incomplete functionality as complete.

---

# 3. TOOL REGISTRY AND TOOL MANAGER

Build an expandable tool registration system.

Each tool should have:
- Unique ID.
- Name.
- Description.
- Category.
- Icon.
- Keywords.
- Supported file types.
- Required permissions.
- Platform requirements.
- Implementation status.
- Favorite status.
- Last-used timestamp.
- Availability information.

Create a centralized registry instead of manually duplicating tool definitions throughout the UI.

The system should support:
- Enable/disable tools.
- Favorites.
- Recently used tools.
- Search and filtering.
- Tool ordering.
- Category navigation.
- Tool-specific preferences.
- Tool availability checks.
- Tool usage history.

Persist user preferences using appropriate persistent storage.

Do not use temporary React state for permanent preferences.

Adding a new tool should require registering the tool and implementing its actual functionality, not rewriting the entire Tools page.

---

# 4. FILE MANAGEMENT TOOLS

Implement these tools.

## 4.1 Batch File Renamer

Features:
- Rename multiple files.
- Prefix and suffix.
- Find and replace.
- Sequential numbering.
- Custom naming patterns.
- Extension preservation.
- Preview before applying.
- Conflict detection.
- Undo where safely possible.

Never rename files silently.

## 4.2 Folder Synchronization

Features:
- Compare two folders.
- Detect missing files.
- Detect modified files.
- Detect different file sizes.
- Optional checksum comparison.
- Copy newer files.
- Synchronize selected items.
- Preview changes.
- Conflict resolution.

Require confirmation before destructive operations.

## 4.3 File Permissions Inspector

Features:
- Inspect supported filesystem permissions.
- Display access information.
- Show whether the application can read or write a location.
- Explain Android scoped-storage restrictions.
- Link to Android permission settings where appropriate.

Do not promise Unix permission modification where Android or the underlying filesystem does not support it.

## 4.4 Checksum Generator

Support:
- MD5.
- SHA-1.
- SHA-256.
- SHA-512.

Features:
- Single file hash.
- Multiple file hashes.
- Large-file streaming.
- Copy result.
- Export results.
- Compare against supplied hash.
- Detect mismatches.

Use incremental hashing for large files.

## 4.5 File Splitter and Joiner

Features:
- Split files by custom size.
- Split into equal parts.
- Generate part naming convention.
- Join compatible parts.
- Verify reconstructed file.
- Detect missing or corrupted parts.
- Progress reporting.
- Cancel operation.

Do not overwrite existing files without confirmation.

## 4.6 File Metadata Inspector

Inspect supported:
- File name.
- Size.
- MIME type.
- Extension.
- Creation time where available.
- Modified time.
- Location.
- Media metadata.
- Image metadata.
- Document metadata.

Clearly distinguish unavailable metadata from empty metadata.

## 4.7 File Type Detector

Detect file type using file signatures where supported.

Do not rely only on file extensions.

Display:
- Detected format.
- MIME type.
- File signature.
- Extension mismatch warnings.
- Unknown format information.

## 4.8 Folder Size Calculator

Features:
- Recursive size calculation.
- Folder breakdown.
- File count.
- Subfolder count.
- Largest files.
- Progress for large folders.
- Permission-error handling.

Additional file tools:
9. File Comparison.
10. Directory Tree Viewer.
11. Empty Folder Finder.
12. Large File Finder.
13. Duplicate Finder improvements.
14. Broken Reference Finder.
15. File Content Search.
16. Batch File Organizer.

---

# 5. APK AND ANDROID TOOLS

This is a major feature category.

Implement proper Android-specific functionality using native Android APIs or suitable maintained libraries.

## 5.1 APK Analyzer

Inspect:
- Package name.
- Application name.
- Version name.
- Version code.
- Minimum SDK.
- Target SDK.
- Supported architectures.
- Application icon.
- Declared permissions.
- Activities.
- Services.
- Receivers.
- Providers.
- APK size.
- Signing information.

Display structured results.

## 5.2 Permission Inspector

Show:
- Requested permissions.
- Permission protection level where available.
- Dangerous permissions.
- Special permissions.
- Declared components.
- Exported components.
- Potentially risky configuration.

Clearly distinguish a configuration finding from a confirmed vulnerability.

## 5.3 APK Signature Inspector

Inspect:
- Signing certificate.
- Certificate fingerprint.
- SHA-256 fingerprint.
- Certificate validity information.
- Signature scheme information where supported.
- Multiple signers where applicable.

Do not claim signature verification passed unless it has actually been performed.

## 5.4 Installed App Manager

Features:
- List launchable installed applications.
- Application icon.
- Package name.
- Version.
- App size where available.
- Launch application.
- Open system app settings.
- Share APK where Android permits.
- View supported package information.

Respect Android package visibility restrictions.

Do not silently uninstall or modify applications.

## 5.5 APK / XAPK / APKS Inspector

Support inspection of:
- APK.
- Split APK.
- XAPK.
- APKS.
- APK archive contents.

Show:
- Base APK.
- Split APKs.
- Asset files.
- Native libraries.
- Manifest information.
- Package metadata.

For installation, use supported Android Package Installer flows and explicit user confirmation.

Do not bypass Android installation security.

## 5.6 Additional APK Tools

Implement:
- APK Version Comparator.
- Manifest Viewer.
- DEX File Inspector.
- Native Library Inspector.
- Certificate Fingerprint Calculator.
- APK Package Identifier.
- App Storage Analyzer.
- App Backup and Export where Android permits.
- APK Content Browser.
- APK Resource Inspector.

For complex DEX or resource analysis, use appropriate maintained libraries or implement a clearly documented supported subset.

Do not create a fake decompiler.

Do not promise complete JADX-like decompilation unless an actual compatible decompiler has been integrated.

---

# 6. TEXT, CODE AND DOCUMENT TOOLS

Implement:

1. Text Editor.
2. Text Diff.
3. JSON Formatter.
4. JSON Validator.
5. JSON Minifier.
6. XML Formatter.
7. XML Validator.
8. CSV Viewer.
9. CSV Editor.
10. Markdown Previewer.
11. Word Counter.
12. Regex Tester.
13. Base64 Encoder/Decoder.
14. URL Encoder/Decoder.
15. HTML Entity Encoder/Decoder.
16. Code Editor with syntax highlighting.
17. Text Search and Replace.
18. Line Sorter.
19. Duplicate Line Remover.
20. Text Case Converter.
21. Hex Viewer.
22. Binary File Inspector.

Requirements:
- Handle large files efficiently.
- Do not load huge files entirely into memory.
- Preserve encoding where possible.
- Detect unsupported formats.
- Include copy, save and export actions.
- Warn before overwriting source files.

---

# 7. IMAGE AND MEDIA TOOLS

Implement:

## Images
1. Image Compressor.
2. Image Converter.
3. Image Resizer.
4. Image Cropper.
5. Image Rotator.
6. EXIF Viewer.
7. Image Metadata Cleaner.
8. Image Comparison.
9. Thumbnail Generator.
10. Image Format Inspector.

## Video
11. Video Metadata Inspector.
12. Video Compressor.
13. Video Thumbnail Extractor.
14. Video Format Converter where supported.

## Audio
15. Audio Metadata Inspector.
16. Audio Converter where supported.
17. Audio Trimmer.
18. Audio Format Inspector.

Requirements:
- Support common formats where compatible.
- Preserve original files unless replacement is explicitly requested.
- Show compression settings.
- Preview output.
- Show real progress.
- Handle unsupported codecs.
- Do not fake successful conversions.

Use appropriate Android/native media libraries or compatible processing libraries.

Do not claim a codec is supported unless it is actually available.

---

# 8. ARCHIVE AND COMPRESSION TOOLS

Expand the existing Archive Manager.

Implement:

1. Archive Creator.
2. Batch Archive Creator.
3. Extract Multiple Archives.
4. Archive Integrity Checker.
5. Archive Content Search.
6. Archive Comparison.
7. Archive Password Protection where supported.
8. Archive Compression Benchmark.
9. Archive Repair where technically supported.
10. TAR Utility.
11. GZIP Utility.
12. BZIP2 Utility.
13. XZ Utility.
14. 7Z Support.
15. RAR Extraction where legally and technically supported.

Preserve existing ZIP/TAR functionality.

Security requirements:
- Prevent Zip Slip.
- Prevent path traversal.
- Protect against archive bombs.
- Enforce extraction size limits.
- Enforce entry-count limits.
- Validate output paths.
- Prevent unsafe symbolic-link extraction.
- Handle malformed archives.
- Stream large files.
- Require confirmation before overwriting.

Do not claim archive repair is possible for every corrupted archive.

Document unsupported compression methods and licensing requirements.

---

# 9. STORAGE AND DEVICE UTILITIES

Implement:

1. Storage Health Dashboard.
2. Large File Finder.
3. Empty Folder Finder.
4. Storage Cleanup Assistant.
5. Directory Tree Viewer.
6. Storage Access Inspector.
7. USB/OTG Manager.
8. SD Card Browser.
9. Internal Storage Analyzer.
10. Storage Category Analyzer.
11. File Age Analyzer.
12. Temporary File Inspector.
13. Folder Comparison.
14. Storage Usage History where meaningful data is available.

Integrate with:
- Android Storage Access Framework.
- MediaStore.
- Capacitor filesystem bridge.
- Existing file manager services.

Respect scoped storage.

Do not claim access to Android private application directories without the required privileges.

For cleanup:
- Show what will be deleted.
- Show the total estimated size.
- Require user confirmation.
- Never delete arbitrary system files.

---

# 10. NETWORK AND CLOUD UTILITIES

Implement:

1. FTP Client.
2. SFTP Client.
3. WebDAV Manager.
4. SMB Browser.
5. LAN File Sharing.
6. Local HTTP File Server.
7. QR Code File Sharing.
8. Wi-Fi File Transfer.
9. Cloud Connection Tester.
10. Cloud Folder Comparator.
11. Cloud Duplicate Finder.
12. Cloud Backup Scheduler.
13. Download Manager.
14. Network Transfer History.
15. Connection Diagnostics.
16. Server Configuration Manager.

Requirements:
- Explicit user activation for servers.
- Secure authentication.
- Configurable ports where appropriate.
- Clear connection status.
- Transfer progress.
- Cancel and retry.
- Secure credential storage.
- Network timeout handling.
- Connection failure handling.
- No unauthenticated public file sharing by default.

For local HTTP sharing:
- Require explicit start/stop.
- Use short-lived access tokens or similarly appropriate protection.
- Display the local address and QR code only while active.
- Stop the service when required by lifecycle or user action.
- Do not expose sensitive folders by default.

For SFTP and WebDAV:
- Validate destinations.
- Prevent SSRF in backend-mediated requests.
- Validate DNS resolution and redirects where applicable.
- Do not leak credentials in logs.

Do not add fake cloud or network integrations.

---

# 11. SECURITY AND PRIVACY TOOLS

Implement:

1. File Encryption.
2. File Decryption.
3. Secure File Vault.
4. Password-Protected Archive Creator.
5. Sensitive File Finder.
6. Hidden File Viewer.
7. File Permission Auditor.
8. APK Security Inspector.
9. Certificate Inspector.
10. File Signature Inspector.
11. File Integrity Verifier.
12. Privacy Cleanup Assistant.

Requirements:

### Encryption
- Use established cryptographic libraries.
- Use authenticated encryption.
- Use secure random generation.
- Derive keys using an appropriate password-based key derivation function.
- Never store encryption passwords in plain text.
- Explain that losing the encryption key may make data unrecoverable.

### Secure Vault
- Protect vault access with authentication.
- Encrypt protected files.
- Protect metadata where practical.
- Do not rely only on hidden folders.
- Handle backup and restore safely.

### Secure deletion
- Explain the limitations of secure deletion on flash storage and modern Android filesystems.
- Never claim guaranteed forensic erasure from ordinary flash storage.

### Privacy
- Never scan or upload personal files without user consent.
- Keep file analysis local whenever practical.
- Clearly disclose any operation that sends file data to a backend or external provider.

---

# 12. FAVORITES, RECENTS AND TOOL CUSTOMIZATION

Add:

## Favorite Tools
- Star/unstar tools.
- Pin favorite tools.
- Reorder favorites.
- Quick access from the Tools page.

## Recently Used
- Record actual tool launches.
- Display last-used timestamps.
- Clear recent history.
- Reopen a recently used tool.

## Tool Customization
- Enable/disable tools.
- Hide unused tools.
- Reorder categories.
- Reorder tools.
- Configure default tool preferences.
- Restore default layout.

Persist these settings properly.

---

# 13. FEATURE DISCOVERY

Add a tool discovery area.

Features:
- New tools.
- Popular tools based on actual local usage statistics.
- Recently added tools.
- Recommended tools based on supported file types.
- Tool descriptions.
- Requirements and limitations.

Do not use fabricated popularity statistics.

Do not create an online marketplace dependency.

The discovery system should work locally without a deployed backend.

---

# 14. TOOL EXECUTION ARCHITECTURE

Use a modular architecture.

Recommended conceptual structure:

- ToolRegistry
- ToolMetadata
- ToolAvailabilityService
- ToolExecutionService
- ToolPermissionService
- ToolHistoryService
- ToolFavoritesService
- ToolSettingsService
- NativeToolBridge
- FileOperationService

Use existing project conventions wherever possible instead of blindly creating duplicate services.

Separate:
- UI components.
- Tool business logic.
- File operations.
- Native Android operations.
- Backend operations.
- Tool-specific settings.

Every tool must have a real execution path.

Do not use dummy handlers that only display success messages.

Do not create a single massive component containing all tool implementations.

---

# 15. ANDROID NATIVE IMPLEMENTATION

Use Capacitor and native Android code where necessary.

Implement appropriate native bridges for:
- APK inspection.
- Installed package information.
- Package installation handoff.
- MediaStore.
- SAF.
- File metadata.
- Supported storage operations.
- Background processing.
- Network sharing where appropriate.

Requirements:
- Validate every native bridge request.
- Validate file URIs and access permissions.
- Never accept arbitrary unrestricted absolute paths from JavaScript.
- Avoid broad FileProvider permissions.
- Use scoped content URIs.
- Do not expose private app files unnecessarily.
- Validate file operations before execution.
- Handle Android permission denial gracefully.
- Support current Android storage restrictions.

Do not claim a native tool works based only on a web preview.

---

# 16. UI AND INTERACTION DETAILS

Follow the attached design reference.

## Visual structure

1. Premium header.
2. Tools & Utilities title.
3. Total tool count.
4. Global search.
5. Horizontal category shortcuts.
6. File Management Tools.
7. APK & Android Tools.
8. Archive & Compression.
9. Image & Media Tools.
10. Network & Cloud Utilities.
11. Security & Privacy Tools.
12. Recently Used Tools.
13. Favorite Tools.
14. Existing bottom navigation.

Use consistent card sizes and icon styles.

Use category-specific accent colors without making the screen visually cluttered.

## Interactions

- Category tap opens category listing.
- Tool card opens its real screen.
- Favorite button updates persistent favorites.
- Search filters tools.
- View All opens complete category listing.
- Back navigation returns to the previous screen.
- Theme changes apply consistently.
- Bottom navigation continues to work.

## Responsive design

Support:
- Small Android phones.
- Large Android phones.
- Tablets where the existing application supports them.

Avoid:
- Horizontal overflow.
- Text clipping.
- Excessive card height.
- Unnecessary animations.
- Slow rendering from hundreds of mounted tool components.

Use lazy rendering for long tool lists.

---

# 17. LOCAL DEVELOPMENT REQUIREMENTS

The backend is not deployed.

I am using local development.

Therefore:
- Do not require a production API URL.
- Do not introduce unnecessary environment variables.
- Preserve the existing Express backend.
- Keep local development working.
- Do not require cloud hosting.
- Do not fabricate provider data.
- Show a clear connection error if a required backend service is unavailable.
- Do not disable authentication or authorization.
- Keep secrets outside the frontend and APK.

Features that can run completely on the device should not unnecessarily depend on the backend.

---

# 18. IMPLEMENTATION ORDER

Do not attempt to implement all 50+ tools as shallow placeholders.

Use these implementation phases.

## Phase 1 — Toolbox Foundation

Implement:
- Redesigned Tools page.
- Tool registry.
- Search.
- Categories.
- Favorites.
- Recently used.
- Persistent settings.
- Availability states.

## Phase 2 — Core File Utilities

Implement:
- Batch Renamer.
- Checksum Generator.
- File Type Detector.
- File Metadata Inspector.
- File Splitter and Joiner.
- Folder Size Calculator.
- Empty Folder Finder.
- Large File Finder.
- Folder Comparison.

## Phase 3 — APK and Android Tools

Implement:
- APK Analyzer.
- Permission Inspector.
- APK Signature Inspector.
- Installed App Manager.
- APK/XAPK/APKS Inspector.
- Manifest Viewer.
- DEX Inspector.

## Phase 4 — Text and Code Tools

Implement:
- JSON Formatter.
- XML Formatter.
- Text Diff.
- CSV Viewer.
- Regex Tester.
- Base64 Encoder/Decoder.
- URL Encoder/Decoder.
- Markdown Preview.
- Code Editor improvements.

## Phase 5 — Media Tools

Implement:
- Image Compressor.
- Image Converter.
- Image Resizer.
- EXIF Viewer.
- Video Metadata Inspector.
- Audio Metadata Inspector.
- Supported media conversion tools.

## Phase 6 — Archive Tools

Implement:
- Batch extraction.
- Archive integrity checks.
- Compression utilities.
- Additional archive format support where feasible.

## Phase 7 — Network and Cloud

Implement:
- FTP/SFTP.
- WebDAV.
- SMB.
- LAN sharing.
- Local HTTP server.
- Cloud diagnostics.
- Cloud transfer utilities.

## Phase 8 — Security and Privacy

Implement:
- Encryption/decryption.
- Secure vault.
- File integrity.
- Certificate inspector.
- Privacy tools.

## Phase 9 — Final Verification

Run all applicable tests, security checks, TypeScript checks and builds.

Do not skip previous phases simply to report more features.

---

# 19. TESTING REQUIREMENTS

For each implemented tool, add tests covering:

- Normal operation.
- Empty input.
- Invalid input.
- Permission denial.
- Missing files.
- Large files.
- Corrupted files.
- Cancelled operations.
- Existing destination files.
- Storage access failures.
- Network interruption where applicable.
- Security-sensitive edge cases.

Run:
- TypeScript checks.
- Existing test suite.
- New unit tests.
- Integration tests.
- Frontend production build.
- Backend build.
- Android compilation if the required SDK and build tools are available.

Do not claim Android functionality is verified merely because TypeScript compiles.

Clearly distinguish emulator/device tests from static checks.

---

# 20. DOCUMENTATION

Create or update:

- TOOLS_CATALOG.md
- TOOL_IMPLEMENTATION_STATUS.md
- TOOL_ARCHITECTURE.md
- TOOL_SECURITY_AUDIT.md
- TOOL_TEST_REPORT.md
- KNOWN_LIMITATIONS.md
- CHANGELOG.md

The catalog must list every planned tool and identify its actual status:

- Fully implemented.
- Partially implemented.
- Requires Android native support.
- Requires permission.
- Requires external configuration.
- Not implemented.

Do not mark tools complete merely because their UI exists.

---

# 21. IMPORTANT RULES

1. Actual implementation is mandatory.
2. Do not stop after creating a plan.
3. Do not replace functionality with static mockups.
4. Do not create fake storage data.
5. Do not create fake progress indicators.
6. Do not display false success messages.
7. Do not add nonfunctional buttons.
8. Do not silently remove existing features.
9. Do not weaken security.
10. Do not put secrets in the APK.
11. Do not create unnecessary backend dependencies.
12. Do not rewrite the existing architecture without a technical necessity.
13. Do not create duplicate APIs or services.
14. Do not claim unavailable Android capabilities.
15. Do not claim a feature is tested unless the test was actually executed.

If a feature cannot be completed because of missing native support, licensing, Android restrictions or external configuration, explain the blocker and implement the supported portion.

---

# 22. FINAL COMPLETION REPORT

At the end, provide:

1. Files created.
2. Files modified.
3. Tools fully implemented.
4. Tools partially implemented.
5. Tools not implemented.
6. Android native functionality added.
7. Backend changes.
8. Security changes.
9. Test commands executed.
10. Actual test results.
11. Production build status.
12. Android build status.
13. Device testing status.
14. Remaining external requirements.
15. Known limitations.

Include the exact tool count based on the actual registry.

Do not count planned or placeholder tools as implemented.

---

# FINAL GOAL

Transform Manager's existing Tools & Utilities page into a premium, expandable, professional toolbox with 50+ tool capabilities.

The reference image defines the desired UI direction.

The specification above defines the functional requirements.

Build a real tool ecosystem integrated with the existing Manager application, not a collection of decorative cards.

**Prioritize functional, secure and tested tools over a large number of incomplete features.**
