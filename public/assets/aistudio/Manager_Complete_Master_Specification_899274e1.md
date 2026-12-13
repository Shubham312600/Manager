# MANAGER — Complete Android File Manager Specification

**Purpose:** This document is the product and engineering specification to attach alongside the AI Studio master implementation prompt for the existing repository `Shubham312600/Manager`.

**Important:** This is the target specification, not a claim that every feature already exists. The coding agent must inspect the repository, compare actual code against this document, and implement missing or broken functionality in the existing project. It must not replace working code with mockups or create a separate demo application.

---

## 1. Product objective

Build **Manager**, a powerful, reliable Android file manager combining:

- A clean, premium, modern interface.
- Familiar advanced file-manager workflows similar to established Android file managers.
- Local storage and removable-storage management.
- Archive browsing and extraction.
- Built-in file viewers and editor.
- Dual-pane file management.
- Persistent custom file/folder ordering.
- Recycle bin, duplicate detection, file comparison, and storage analysis.
- Optional root capabilities where Android/device permissions genuinely allow them.
- Cloud storage integrations.
- Per-file-type **App Associations / Selective Open With** preferences.

The application must perform real operations. Every visible button, menu item, toggle, and action must either work or be clearly disabled with an explanation. Do not leave placeholder actions, fake progress, sample records presented as real files, or simulated provider connections.

## 2. Repository and implementation constraints

1. Work in the existing `Shubham312600/Manager` repository and preserve its current useful functionality.
2. First identify the actual stack, build system, Android integration, backend, and current architecture. The repository may currently use a React/TypeScript web application wrapped with Capacitor and a Node/Fastify backend. Do not assume it is already a native Kotlin application.
3. Do not silently rewrite the whole project or migrate frameworks just because a different stack is preferred.
4. Implement features using the safest architecture compatible with the existing project. If a capability truly requires native Android code, add a properly designed native Capacitor plugin/bridge or propose a staged migration with evidence and explicit trade-offs.
5. Do not claim that a browser/web implementation can enumerate Android installed apps, access arbitrary filesystem paths, or provide root/SAF features without a real native implementation.
6. Keep secrets on the server. Never package provider secrets, private API keys, signing keys, or administrative credentials in the APK or frontend bundle.
7. Do not fabricate file metadata, vehicle/provider records, cloud contents, app lists, or successful operation results.
8. Update the project's documentation and tests whenever behavior changes.

## 3. User interface and experience

### 3.1 Design direction

- Premium, polished Android experience.
- Dark theme as a first-class theme, with restrained blue/turquoise accent colors.
- Consistent typography, spacing, iconography, touch targets, navigation, and feedback.
- Responsive layouts for phones and tablets.
- Clear empty, loading, success, error, permission-denied, offline, and unsupported states.
- Support light theme if the existing architecture allows it without compromising dark-theme quality.
- Avoid crowded dashboards, excessive cards, redundant labels, and decorative controls that do nothing.

### 3.2 Main home/dashboard

Provide a useful home screen with access to:

- Recent files.
- Internal storage.
- Downloads.
- Documents.
- Images.
- Audio.
- Videos.
- Archives.
- Installed-app/APK area, subject to Android platform permissions and actual implementation.
- Bookmarks and favourites.
- Recycle bin.
- Cloud locations.
- Storage usage overview.
- Search.

The dashboard must show actual data from supported storage sources. If access has not been granted, explain how to grant it.

### 3.3 File explorer

The explorer should support:

- List and grid views.
- Sort by name, size, modified date, type, and other meaningful metadata.
- Ascending/descending order.
- Search and filtering.
- Breadcrumb navigation.
- Multi-select and range/bulk operations where appropriate.
- Context menus and long-press actions.
- Create folder/file, rename, copy, move, delete, share, details, and properties.
- Hidden-file visibility setting where permitted.
- Refresh and clear error states.
- Persistent manual drag-and-drop ordering for files and folders, independent of automatic sorting. Store custom ordering reliably and restore it after app restart.
- A clear distinction between a manually ordered view and a sorted view.

### 3.4 Dual-pane mode

Provide two independently navigable file panes when screen size and platform support make it practical.

- Each pane has its own current location and selection.
- Copy/move between panes.
- Avoid accidental operations on the wrong pane.
- Support tablet and landscape layouts.
- On narrow screens, provide a usable alternative rather than squeezing both panes into unreadable columns.

### 3.5 Search

- Search accessible local locations and configured cloud providers.
- Search by filename and supported metadata.
- Provide filters for file type, date, and size where feasible.
- Clearly indicate which locations were searched and which were unavailable due to permissions or provider limitations.
- Do not imply that inaccessible locations were searched.

## 4. Android storage and permissions

Use Android's supported storage APIs and permission model.

### 4.1 Storage sources

Implement, as supported by Android versions and granted permissions:

- App-private storage.
- Shared media through MediaStore.
- User-selected files and folders through Storage Access Framework (SAF).
- Downloads and other user-selected directories.
- SD cards and removable volumes where the platform exposes them.
- USB OTG storage where the device and Android APIs expose it.

### 4.2 SAF requirements

- Use document tree/document URIs and persist URI permissions when the user grants them.
- Correctly handle revoked permissions, moved/removed media, unavailable volumes, and provider errors.
- Do not assume a URI is a normal filesystem path.
- Perform operations through the relevant ContentResolver/document-provider APIs.
- Display clear permission explanations and recovery actions.

### 4.3 Android version compatibility

- Review target SDK and scoped-storage requirements.
- Do not request broad or legacy storage permissions unnecessarily.
- Use only permissions that are required and permitted by current Play policies.
- Handle Android version differences explicitly.
- Document unsupported operations and device-specific limitations.

## 5. File operations

Implement real, safe operations:

- Create files and folders.
- Rename.
- Copy and move.
- Delete with confirmation.
- Bulk copy/move/delete.
- Share through Android Sharesheet.
- Open with an internal viewer or external app.
- File details and properties.
- Safe overwrite/duplicate-name handling.
- Progress, cancellation, and error reporting for long operations.
- Preserve timestamps and metadata when the platform/provider supports it.
- Avoid data loss when operations fail midway.

Use background execution for long-running tasks where appropriate. Do not block the UI thread. Operations must be cancellable where safe and must clean up partial files after failure.

## 6. App Associations — Selective Open With

This is a core requested feature. It must work inside Manager and must not change Android's global default-app settings.

### 6.1 Expected behavior

Allow the user to choose how Manager opens each file type. Examples:

| File type | Example choices |
|---|---|
| PDF | Built-in PDF viewer, Adobe Acrobat, another installed compatible app |
| DOC/DOCX | Built-in supported viewer, Microsoft Word, another compatible app |
| XLS/XLSX | Built-in supported viewer, Microsoft Excel, another compatible app |
| PPT/PPTX | Built-in supported viewer, Microsoft PowerPoint, another compatible app |
| TXT/MD/JSON | Built-in text/code editor or compatible external app |
| JPG/PNG/WebP | Built-in image viewer or compatible external app |
| MP4/MKV/MP3 | Built-in media player or compatible external player such as VLC |

These are examples only. The actual list must be based on installed apps and Android intent compatibility.

### 6.2 User controls

For each supported extension or MIME type, provide:

- **Ask every time**
- **Always use selected app**
- **Use Manager's built-in viewer/editor**, if supported for that format
- **Reset preference**

Provide a settings screen to review and edit all associations. A user must be able to change a saved choice later.

### 6.3 Native Android implementation

- Use Android `PackageManager` and intent resolution to discover compatible installed apps.
- Use appropriate MIME types and `ACTION_VIEW` or other correct actions.
- Use `content://` URIs and a narrowly configured `FileProvider` only when a file-backed URI is genuinely needed.
- Grant temporary read/write URI permissions only as needed.
- Never expose arbitrary filesystem paths to external applications.
- Handle no compatible app, multiple compatible apps, app uninstall, disabled app, unsupported file, malformed MIME type, and launch failure.
- Persist the selected package/component and file-type rule using an appropriate local persistence mechanism.
- Revalidate the selected app at launch time. If it is missing or no longer compatible, explain this and fall back to the chooser.
- For cloud files, download/cache safely when required, then open using a content URI. Clean up temporary cached files according to a documented policy.
- Do not claim persistent app selection is implemented if the native bridge only launches the Android chooser.

### 6.4 Security and privacy

- Do not grant broad file access to external apps.
- Do not store private file contents in association settings or logs.
- Avoid logging full paths or sensitive document names.
- Ensure URI grants are temporary and scoped to the selected file.

## 7. Built-in viewers and editor

Provide built-in viewers/editors only for formats the project can genuinely support.

### 7.1 Text and code editor

- Open and edit text-based files.
- Syntax highlighting for common programming/configuration formats where practical.
- Search within document.
- Save, Save As, and discard-changes confirmation.
- Encoding/error handling.
- Large-file safeguards; do not load arbitrarily large files entirely into memory.
- Clear read-only state when provider permissions do not allow writing.

### 7.2 Image viewer

- Zoom and pan.
- Rotate where supported.
- Image details.
- Share and open externally.
- Efficient handling of large images.

### 7.3 PDF viewer

- Page navigation, zoom, search if supported, and share.
- Handle encrypted/corrupt PDFs with clear errors.
- If an embedded PDF engine is not included, route to a compatible external app instead of displaying a fake viewer.

### 7.4 Audio/video player

- Play, pause, seek, duration, and supported playback controls.
- Handle unsupported codecs and unavailable files.
- Background playback only if deliberately implemented with the required Android media service/notification behavior.
- Do not claim universal codec support.

## 8. Archive management

### 8.1 Target formats

Support, subject to a suitable maintained library and platform constraints:

- ZIP
- 7z
- TAR
- TAR.GZ / TGZ
- TAR.BZ2 / TBZ2
- TAR.XZ / TXZ
- GZIP
- BZIP2
- XZ
- RAR, only where licensing and library support permit it.

Show unsupported/encrypted archive limitations honestly.

### 8.2 Operations

- Browse archive contents without extracting everything where library support permits.
- Extract all or selected entries.
- Create archives.
- Add files to supported archives.
- Rename/delete archive entries only where safely supported.
- Password-protected archive handling where supported.
- Progress and cancellation.
- Preserve directory structure.

### 8.3 Archive security

Treat every archive as untrusted input.

- Prevent Zip Slip/path traversal.
- Reject absolute paths, traversal segments, unsafe symlinks, and paths escaping the destination.
- Enforce maximum entry count, total expanded size, per-entry size, nesting depth, and compression-ratio limits.
- Avoid unbounded in-memory decompression; use streaming extraction where possible.
- Check limits before allocating large buffers.
- Handle decompression bombs, malformed headers, duplicate paths, and disk exhaustion.
- Extract to a temporary location and move into place only after validation where feasible.
- Clean up partial extraction on failure or cancellation.
- Never execute files from an archive automatically.

## 9. Recycle bin

- Provide a recycle bin for deletions performed by Manager where the underlying storage source permits recoverability.
- Show original location, deletion time, and size where available.
- Restore to original or user-selected location.
- Permanently delete with confirmation.
- Empty-bin action with confirmation.
- Clearly explain that some SAF/cloud providers or external deletion paths may not support recovery.
- Never promise recoverability where the platform/provider cannot guarantee it.

## 10. Duplicate finder and file comparison

### 10.1 Duplicate finder

- Scan only locations the user has authorized.
- Use metadata as a first-stage filter and cryptographic hashing (e.g., SHA-256) for content comparison.
- Stream large files rather than loading them entirely into memory.
- Show groups of identical files and their locations.
- Let the user select which copies to keep/delete.
- Never auto-delete duplicates.
- Exclude inaccessible, changing, or partially read files and explain scan limitations.

### 10.2 File comparison

- Compare file names, sizes, timestamps, and content where supported.
- Text diff for text files.
- Binary comparison summary for non-text files.
- Clearly distinguish identical content from merely similar metadata.
- Handle large files efficiently.

## 11. Storage analyzer

- Show total/used/free values only when the platform provides reliable data.
- Break down accessible files by category and folder.
- Allow folder-size analysis with progress and cancellation.
- Explain that scoped storage and cloud-provider restrictions can make totals incomplete.
- Do not fabricate storage figures.

## 12. Bookmarks, favourites, and recent files

- Add/remove bookmarks.
- Persist bookmarks across app restarts.
- Handle deleted or inaccessible bookmark targets.
- Recent files should be based on actual app activity and respect user privacy.
- Provide a clear option to clear recent history.
- Avoid exposing sensitive file names in logs or analytics.

## 13. Cloud storage and remote protocols

Design a provider abstraction so providers can be enabled, disabled, configured, and extended without rewriting core file operations.

Potential providers/protocols:

- Google Drive
- Microsoft OneDrive
- Dropbox
- WebDAV
- S3-compatible storage
- SFTP
- SMB
- FTP/FTPS, only with clear security warnings and secure defaults.

### 13.1 Provider requirements

- Real authentication and API calls; no fake connected status.
- OAuth 2.0 / PKCE where appropriate.
- Secure token storage and refresh.
- User-controlled connect/disconnect.
- List, download, upload, rename, move, delete, and folder creation only where provider APIs support them.
- Resumable/chunked uploads where supported.
- Retry/backoff and timeout handling.
- Clear provider-specific capability matrix.
- Offline cache with explicit storage and cleanup policy.
- Conflict handling and sync status.
- Do not claim two-way sync unless it is actually implemented and tested.
- Never store provider passwords or long-lived tokens in plain text.

### 13.2 Backend requirements

If the existing backend is used:

- Authenticate every sensitive endpoint.
- Enforce authorization server-side.
- Validate all input and provider configuration.
- Keep secrets server-side.
- Rate-limit and bound expensive operations.
- Apply request timeouts and safe error handling.
- Avoid logging access tokens, passwords, private paths, or document contents.
- Do not trust frontend-provided user roles or ownership claims.
- Separate development mock providers from production providers; block mock mode in production.

## 14. Optional root features

Root access is optional and must never be assumed.

- Detect root availability safely without repeatedly prompting.
- Explain the risks and permissions before enabling root mode.
- Keep root operations isolated and narrowly scoped.
- Validate every path and argument.
- Avoid shell command construction from untrusted input.
- Prefer safe argument-based process execution over shell interpolation.
- Never bypass Android security controls on non-rooted devices.
- Provide a normal non-root mode with clear capability boundaries.
- Do not display fake root status or simulated root operations.

## 15. Backend and API security

If a backend/server component exists, treat it as a security boundary.

- Require authentication for private file, upload, delete, cloud configuration, backup, admin, and workspace endpoints.
- Enforce ownership and role authorization on the server for every request.
- Bind to loopback by default for local-only development. If remote/container access requires another bind address, require explicit secure deployment configuration and authentication.
- CORS is not authentication.
- Validate and normalize all paths and identifiers.
- Prevent path traversal and arbitrary file access.
- Use upload streaming and strict size/concurrency limits; do not buffer many large uploads in memory.
- Rate-limit expensive endpoints.
- Add timeouts, cancellation, structured errors, and safe logging.
- Protect against SSRF in remote URL/WebDAV features: resolve and validate IP addresses, reject loopback/private/link-local/reserved destinations unless a carefully controlled user-approved local-network mode is implemented, validate redirects, and defend against DNS rebinding.
- Never trust a hostname-only check.
- Store secrets in environment/secret management, not source code or client bundles.
- Add security tests for unauthorized access, privilege escalation, path traversal, SSRF, upload limits, and malformed inputs.

## 16. Native bridge and FileProvider security

- Expose only the minimum native methods required by the web layer.
- Validate the calling WebView origin and message arguments.
- Do not accept arbitrary absolute paths from JavaScript.
- Prefer SAF/content URIs and app-owned file references.
- Restrict FileProvider paths to the smallest necessary app-specific directories.
- Do not use broad root-path exposure.
- Grant only temporary URI permissions and only to the intended recipient.
- Review exported activities, services, receivers, and providers.
- Review cleartext traffic and network security configuration.
- Never allow web content to invoke privileged native operations without authorization and validation.

## 17. Performance, reliability, and accessibility

- Keep file operations off the UI thread.
- Use paging/lazy loading for large directories.
- Avoid unnecessary full-directory rescans.
- Cache metadata carefully and invalidate it after changes.
- Stream large files and archive entries.
- Use cancellation and progress reporting.
- Handle low-memory devices and storage-full conditions.
- Avoid duplicate background jobs.
- Support screen readers, scalable text, sufficient contrast, and accessible touch targets.
- Prevent crashes on malformed files, unavailable volumes, network loss, or revoked permissions.

## 18. Testing requirements

Do not rely only on a successful TypeScript check or web build.

### 18.1 Unit tests

- File sorting and manual-order persistence.
- File-type/MIME resolution.
- App association selection and fallback logic.
- Permission-state handling.
- Archive path validation and extraction limits.
- Cloud-provider selection and error handling.
- Duplicate hashing and comparison.
- Backend authentication and authorization.

### 18.2 Integration tests

- Real file operations on supported storage providers.
- SAF document and tree access.
- URI permission persistence/revocation.
- Native open-with flows and app uninstall fallback.
- Archive creation/extraction with valid, malformed, encrypted, and malicious test fixtures.
- Cloud OAuth and provider operations using test accounts/sandbox environments.
- Upload size and concurrency behavior.
- WebDAV SSRF and redirect protections.

### 18.3 Android device tests

Test on real devices/emulators across relevant Android versions:

- Internal/shared storage.
- SD card and USB OTG where available.
- App associations with multiple installed compatible apps.
- FileProvider URI sharing.
- Rotation, process recreation, and app restart.
- Low storage and network interruption.
- Accessibility and different screen sizes.

### 18.4 Build/release verification

- Run the actual repository's lint, typecheck, unit tests, integration tests, and Android build tasks.
- Record exact commands and results.
- Do not state a test passed unless it was executed in the current work or clearly attribute it to a prior report.
- Do not claim device testing if only compilation was performed.

## 19. Release and signing

- Separate ordinary CI validation from release publishing.
- Release only from explicit version tags or an intentional manual release action.
- Use a persistent production signing keystore stored securely in repository secrets or a secure signing service.
- A production release must fail if required signing secrets are absent.
- Never generate a new temporary signing key as a silent fallback for production releases.
- Do not commit keystores, passwords, API secrets, or signing credentials.
- Verify package ID, version code/name, permissions, target SDK, and release artifact.
- Document how users can update without signature mismatch.

## 20. Required documentation

Maintain these files accurately:

- `IMPLEMENTATION_AUDIT.md` — feature-by-feature comparison with this specification.
- `BUG_AND_SECURITY_AUDIT.md` — confirmed bugs, risks, severity, evidence, and fixes.
- `MISSING_FEATURES.md` — missing, partial, unsupported, and blocked items.
- `IMPLEMENTATION_STATUS.md` — current status, updated after each phase.
- `ARCHITECTURE.md` — actual architecture and data flows.
- `TEST_REPORT.md` — exact commands, results, failures, and test limitations.
- `KNOWN_LIMITATIONS.md` — platform/provider constraints and unsupported cases.
- `CHANGELOG.md` — user-visible changes.

Documentation must describe actual behavior, not intended future behavior as if it already exists.

## 21. Definition of done

A feature is complete only when:

1. The user-facing UI is connected to a real implementation.
2. The implementation works on the intended Android/storage environment.
3. Permission, error, cancellation, and edge cases are handled.
4. Security checks are in place.
5. Automated tests cover the important behavior.
6. The feature is documented accurately.
7. It has been verified on an Android device/emulator when the feature depends on Android behavior.

Use these status labels consistently:

- **Implemented and verified**
- **Implemented, not device-verified**
- **Partially implemented**
- **UI only / non-functional**
- **Missing**
- **Blocked by platform/provider/environment**

Never mark a feature complete merely because a screen, button, interface, mock response, or placeholder class exists.

## 22. Implementation priorities

Work in dependency order:

1. Inspect the repository and establish a verified baseline.
2. Fix critical backend authentication/authorization and native bridge/FileProvider security issues.
3. Fix archive extraction safety, WebDAV SSRF protections, upload memory limits, and release-signing workflow.
4. Stabilize core file operations and permission/error handling.
5. Implement real Android storage integration (SAF/MediaStore and removable storage where supported).
6. Complete App Associations / Selective Open With using native Android app discovery and persistent per-type preferences.
7. Complete and harden archive support.
8. Implement real cloud provider integrations and secure authentication.
9. Complete recycle bin, duplicate finder, comparison, and storage analysis.
10. Audit every UI control and remove or implement all dummy actions.
11. Improve performance, accessibility, and reliability.
12. Expand automated/device testing and finalize release documentation.

The coding agent should make focused, reviewable commits or changes, run tests after each meaningful stage, and report blockers honestly. It must not spend the entire task producing plans: after the initial concise audit, it should begin implementing the highest-priority safe fixes.

---

## Final instruction to the coding agent

Treat this file as the complete target product specification. Treat the current repository as the source of truth for what is already implemented. Compare the two, preserve working features, fix bugs, and implement missing functionality in the existing project. Never substitute mock data, fake integrations, placeholder buttons, or documentation-only completion for working code.
