# MASTER DEVELOPMENT SPECIFICATION
# Advanced Android File Manager with Cloud Storage

**Document status:** Authoritative, merged implementation specification  
**Platform:** Android  
**Design:** Hybrid — modern Material 3 with familiar ZArchiver-style workflows  
**Storage:** Internal storage, SD card, USB OTG, cloud providers and remote servers  
**Primary differentiator:** Persistent user-controlled manual ordering across local and cloud folders

---

# 0. Codex execution mandate

You are a senior Android engineer, software architect, security engineer, UI/UX designer and QA engineer.

Build a complete, production-quality Android file manager using this specification. This is an implementation assignment, not a planning assignment.

Inspect the existing repository, identify what already exists, repair incomplete functionality, implement missing features and verify the finished implementation.

**Do not stop after producing a roadmap, checklist, architecture proposal, mockup or documentation.** Make actual code changes, run tests, build the app, fix failures and continue through the implementation phases.

Do not ask for approval between ordinary implementation phases. If an external dependency, credential, device, permission or service is genuinely unavailable, implement everything possible without it and record the exact blocker.

## Non-negotiable rules

1. Inspect the complete repository and current Git branch before changing code.
2. Preserve existing working functionality.
3. Do not replace working features with dummy screens.
4. Do not use hardcoded sample files as real filesystem or cloud data.
5. Do not create buttons that have no actual functionality.
6. Do not simulate successful file operations, uploads, downloads or synchronization.
7. Do not report a feature as complete without implementation and verification.
8. Do not silently ignore errors.
9. Do not fabricate file information, storage information, archive contents or provider capabilities.
10. Do not unnecessarily rewrite the entire project.
11. Do not remove existing features without documenting and justifying the removal.
12. Do not expose sensitive filesystem information, file contents, credentials or tokens in logs.
13. Do not embed provider secrets, private keys or confidential credentials in the APK.
14. Implement actual functionality before polishing decorative animations.
15. Build and test after each significant implementation stage.
16. Do not claim unrestricted filesystem access where Android permissions do not allow it.
17. Do not claim a cloud provider is supported until real authentication and actual file operations have been implemented and tested.
18. Clearly distinguish implemented, partially implemented, unavailable, blocked and untested functionality.
19. Use mock providers only in tests or explicitly labelled development mode. Never present mock data as live storage.
20. Never silently overwrite or permanently delete user data.

If a requirement cannot be implemented because of an Android platform or provider limitation, document the exact restriction and implement the best supported alternative.

---

# PART I — PRODUCT AND ARCHITECTURE

## 1. Product objective

Build an Android application combining:

- The archive-management capabilities of ZArchiver.
- The practical file-management functionality of advanced Android file managers.
- A premium modern Material 3 interface.
- Persistent user-controlled manual file and folder arrangement.
- Internal storage, SD card and USB OTG access.
- A dual-pane file manager.
- Built-in text and code editing.
- Integrated image, PDF and video viewers.
- A recycle bin.
- File comparison and duplicate detection.
- Storage analysis.
- Optional, separately secured root functionality.
- Google Drive, OneDrive, Dropbox, WebDAV, Amazon S3 and remote server access.
- Cross-storage transfers, offline caching, synchronization and user-controlled backup.

The same file-browser experience should work across supported local and remote storage locations. Do not force cloud objects into fake local filesystem paths.

## 2. Recommended technology stack

Preferred stack:

- Kotlin.
- Native Android application.
- Jetpack Compose.
- Material 3.
- Clean Architecture with MVVM.
- Kotlin Coroutines and Flow.
- Hilt dependency injection.
- Room database.
- DataStore preferences.
- Android Storage Access Framework (SAF), MediaStore and appropriate filesystem APIs.
- Navigation Compose.
- WorkManager for eligible background work.
- Android Keystore-backed encryption for sensitive credentials.
- JUnit, AndroidX testing and instrumented tests.
- Gradle with Kotlin DSL.

Use maintained, compatible dependencies. Before adding a library, inspect maintenance status, Android compatibility, license, security implications and supported formats. Do not blindly downgrade the Android or Gradle toolchain to accommodate an unnecessary dependency.

## 3. Suggested project structure

Adapt this structure to the existing repository rather than rewriting a working project solely to match it.

```text
app/
core/
  common/
  database/
  filesystem/
  storage/
  permissions/
  security/
  design/
  navigation/
  testing/
feature/
  home/
  filebrowser/
  manualordering/
  archives/
  dualpane/
  editor/
  imageviewer/
  pdfviewer/
  videoplayer/
  recyclebin/
  duplicates/
  comparison/
  storageanalysis/
  bookmarks/
  settings/
  rootaccess/
  cloud/
  cloudaccounts/
  transfers/
  synchronization/
  backup/
```

Keep modules independently testable, define clear interfaces and avoid circular dependencies.

## 4. Main interface and navigation

Create a premium hybrid interface: modern Material 3 styling with familiar ZArchiver-style file operations.

Design requirements:

- Clean, professional layout.
- Light and dark themes.
- Consistent typography, spacing and icons.
- Responsive layouts for phones and larger displays.
- Accessible touch targets.
- Context-sensitive menus.
- Restrained animations.
- Useful empty, loading, permission-denied, offline and error states.
- No unnecessary visual clutter.

Main navigation:

1. Home.
2. Internal Storage.
3. SD Card.
4. USB OTG.
5. Cloud Storage.
6. Recent Files.
7. Favorites.
8. Bookmarks.
9. Archives.
10. Transfers.
11. Recycle Bin.
12. Storage Analyzer.
13. Settings.

Home should show available storage locations, connected cloud accounts, storage usage where measurable, recent files, favorite folders, shortcuts, pending transfers and recent operations. Do not display unavailable locations as active.

---

# PART II — LOCAL FILE MANAGEMENT

## 5. Filesystem abstraction

Create a common abstraction for local and remote storage, but do not pretend all providers support identical operations.

Suggested concepts:

- `StorageLocation`
- `StorageItem`
- `StorageMetadata`
- `StorageCapabilities`
- `StorageProvider`
- `StorageOperationResult`
- `StorageError`

A provider should expose capabilities and structured results. Unsupported operations must be disabled or explained, not simulated.

Keep stable item identities separate from display names and paths. For SAF locations, use persisted document/tree URIs where appropriate. For remote storage, use provider IDs and remote object IDs.

## 6. Core file operations

Implement real operations:

- Browse folders.
- Create files and folders.
- Rename.
- Copy.
- Cut and paste.
- Move.
- Delete.
- Share.
- Open.
- Select multiple items.
- Select all and invert selection.
- Refresh.
- Search.
- View properties.
- Bookmark and favorite.
- Handle file conflicts.

Conflict choices should include replace, skip, rename and cancel where appropriate.

Support large files, progress reporting, safe cancellation, permission revocation, storage disconnection and insufficient-space errors. Do not block the UI thread. Avoid corrupting partially completed operations.

## 7. Critical feature: persistent manual file arrangement

This is a primary product differentiator and must not be treated as a cosmetic feature.

### 7.1 Required behaviour

Users must be able to drag files and folders up or down and place any item at any desired position. Files and folders may be mixed. Reordering must not rename files or change their physical filesystem order.

The custom arrangement must survive:

- Application restart.
- Device restart.
- Screen rotation.
- Theme changes.
- Switching list and grid views.
- Refreshing a folder.
- Opening and closing folders.
- Cloud refresh and reconnection.

### 7.2 Ordering modes

Implement three modes:

**Manual Order**
- Free drag-and-drop.
- Persistent user-defined positions.
- No automatic name, date, size or type sorting.
- Mixed files and folders.

**Automatic Sorting**
- Name ascending and descending.
- Modified date.
- Created date where available.
- Size ascending and descending.
- File type.

**Custom Grouping**
- User-created groups.
- User-defined group order.
- Manual ordering within each group.

Clearly show the active mode. Switching to automatic sorting must not destroy the saved manual order. Switching back to manual mode must restore it.

### 7.3 Persistent metadata

Use Room. Suggested `ManualOrderEntity` fields:

- `id`
- `storageProviderId`
- `accountId` (nullable for local storage)
- `parentFolderId`
- `childItemId`
- `orderIndex`
- `createdAt`
- `updatedAt`

Use a composite identity that distinguishes provider, account, parent directory and item. Use stable IDs where available.

### 7.4 Ordering rules

When manual mode is active:

- Never automatically sort by name, date, size or file type.
- Never use filesystem enumeration order as the manual order.
- Adding a new item must not disturb the relative positions of existing items.
- Append new unknown items according to a documented deterministic policy.
- Renaming an item must preserve its position.
- Moving an item must remove it from the old parent order and insert it at the requested position in the new parent.
- External deletion must clean stale metadata safely.
- External changes must not silently reset the folder's saved order.

Use database transactions for order changes. Implement visible drag handles, long-press drag, drop indicators, auto-scroll, smooth animations, correct selection behaviour and undo where feasible.

**Important:** This is application-managed presentation metadata. Do not claim to change the physical order of files on disk or in a cloud provider.

## 8. Advanced browser

Implement:

- List and grid views.
- Adjustable grid columns.
- File type icons and thumbnails.
- Extensions, sizes and modified dates where available.
- Breadcrumbs and back navigation.
- Search in current directory and across authorized locations.
- Hidden-file toggle where supported.
- Context menus.
- Multi-selection toolbar.
- Refresh.
- View-mode persistence.

Changing views must not lose manual ordering or selection unexpectedly.

## 9. Internal, SD card and USB OTG storage

Support:

- Internal shared storage.
- User-authorized SD card access.
- User-authorized USB OTG storage.
- External storage discovery.
- Storage availability monitoring.
- Persisted SAF URI permissions where available.
- Safe handling of removable-storage disconnection.

Use Android SAF and scoped-storage rules correctly. Request access only when needed. Do not request broad or unrestricted storage access without a legitimate feature requirement. Explain restrictions honestly.

## 10. ZIP and 7z archive engine

Implement real archive operations.

Required formats:

- ZIP.
- 7z.
- TAR.
- GZIP.
- BZIP2.
- XZ where supported.
- Other formats only when a reliable compatible library is available.

Operations:

- Create ZIP and 7z archives.
- Extract archives.
- Extract selected entries.
- Extract to a chosen destination.
- Browse archive contents.
- View archive properties.
- Rename supported entries.
- Add files to supported archives.
- Remove entries where supported.
- Test archive integrity.
- Password-protected archives where supported.
- Progress, cancellation and error reporting.

Security requirements:

- Prevent ZIP Slip and path traversal.
- Reject absolute paths and unsafe archive entries.
- Handle malicious symbolic links safely.
- Guard against decompression bombs and unexpected expanded sizes.
- Validate destination paths.
- Handle malformed archives, incorrect passwords and insufficient storage.
- Never extract outside the user-selected destination.
- Stream large files; do not load entire archives into memory.
- Do not claim unsupported archive modifications work.

Opening an archive should present its contents in a familiar file-browser layout.

## 11. Dual-pane file manager

Implement two independent browser panels.

Each panel has its own:

- Current directory.
- Navigation history.
- Selection.
- View mode.
- Ordering mode.
- Search state.
- Bookmarks.

Operations:

- Copy left to right and right to left.
- Move between panels.
- Compare selected files.
- Drag supported items between panels.
- Optional synchronized navigation.
- Swap panels.
- Change active panel.

On phones, provide a usable compact split view or quick panel switching. On larger screens, show both panels simultaneously where practical.

## 12. Built-in text and code editor

Support common text formats, including TXT, MD, JSON, XML, HTML, CSS, JavaScript, Kotlin, Java and Python.

Features:

- Open and edit.
- Syntax highlighting.
- Line numbers.
- Find and replace.
- Select all.
- Undo and redo.
- Save and Save As.
- Encoding detection where possible.
- Unsaved-changes warning.
- Read-only mode where modification is unavailable.
- Large-file safeguards.

Preserve contents if no edits are made. Do not silently change encoding or line endings. Do not load enormous files into memory without safeguards.

## 13. Image, PDF and video viewers

### Image viewer
- Preview.
- Pinch zoom and pan.
- Rotate.
- Full-screen.
- Image information.
- Share and open externally.
- Supported formats and thumbnails.
- Avoid unnecessary full-resolution decoding.

### PDF viewer
- Open PDFs.
- Page navigation.
- Zoom.
- Search and text selection where supported.
- Full-screen.
- Page count.
- Share and open externally.
- Graceful handling of encrypted or unsupported documents.

### Video viewer
- Play and pause.
- Seek and playback position.
- Duration and volume.
- Full-screen.
- Supported formats.
- Hardware decoding where available.
- Playback error handling.
- Do not assume every codec is supported.

## 14. Recycle bin

For eligible deletions initiated by the app, implement recoverable deletion rather than immediate permanent deletion.

Store:

- Original location.
- Original filename.
- Deletion time.
- File size.
- Storage identifier.
- Recovery information.

Features:

- Restore.
- Permanently delete.
- Empty bin.
- Multi-select restore and deletion.
- Optional retention policy.
- Recycle-bin storage information.

Handle restore-name conflicts. Require clear confirmation before permanent deletion.

Some protected, external or provider-managed locations may not support recovery. Files deleted outside the app may not be recoverable. Never promise universal recovery.

## 15. Duplicate finder

Implement real duplicate detection:

- Scan selected folders or authorized locations.
- Use file size as an initial filter.
- Stream file contents into SHA-256 or another appropriate strong hash.
- Group identical content.
- Display locations, sizes and estimated wasted space.
- Exclude folders and file types.
- Ignore protected/system locations where appropriate.

Same name or same size alone does not prove a duplicate.

Allow users to select which copy to keep and move selected duplicates to the recycle bin where supported. Never automatically delete duplicates.

## 16. File comparison

Support:

- Filename comparison.
- Size comparison.
- Modified-date comparison.
- Hash comparison.
- Text-content comparison.
- Line-level additions, removals and changes.
- Archive metadata comparison where supported.

For binary files, show meaningful metadata and hashes rather than meaningless text. Do not claim two files are identical based only on matching names.

## 17. Storage analyzer and search

Storage analyzer:

- Total, used and available storage where Android exposes it.
- Category breakdown where measurable.
- Large files and folders where accessible.
- File-type breakdown.
- Duplicate-space estimates.
- Refresh and rescan.
- Clearly label estimates.

Search:

- Filename and extension.
- Supported metadata.
- Current folder or authorized locations.
- File type, size and date filters.
- Provider-native cloud search where available.
- Progress and cancellation.

Do not block the main thread or perform expensive scans without user feedback. Do not claim full-text search where content access or provider support is absent.

## 18. Bookmarks and favorites

Allow users to:

- Bookmark folders.
- Favorite files.
- Organize and rename bookmarks.
- Remove bookmarks.
- Manually reorder bookmarks.
- Navigate directly to saved locations.

Persist in Room. Handle deleted, disconnected or unavailable targets gracefully.

## 19. Unified file operation manager

Use a common operation system for copy, move, delete, restore, extract, compress, hash, scan, upload and download.

Requirements:

- Progress.
- Cancellation where safe.
- Error reporting.
- Operation history.
- Conflict handling.
- Retry where safe.
- Background execution where appropriate.
- Resource cleanup.
- Bounded concurrency.
- Prevent conflicting concurrent writes to the same destination.

Use temporary output and atomic replacement where possible. Verify completed operations before reporting success.

---

# PART III — OPTIONAL ROOT ACCESS

## 20. Root functionality

Root access is optional. The application must work normally without root.

Implement root support as a separate module:

- Detect root availability.
- Never assume a device is rooted.
- Request authorization only after the user enables root features.
- Explain elevated permissions.
- Provide an independent root-mode toggle.
- Separate normal and privileged operations.
- Validate paths and command arguments.
- Avoid shell injection.
- Never execute arbitrary commands from untrusted input.
- Require explicit confirmation for sensitive system modifications.
- Do not silently overwrite protected system files.
- Log operations without exposing file contents.

If root is unavailable or denied, continue in normal mode and explain which operations are restricted. Root must not be required for ordinary file browsing.

---

# PART IV — CLOUD STORAGE AND REMOTE ACCESS

## 21. Cloud integration objective

Build a complete cloud storage and remote file access subsystem.

Cloud storage must behave like another storage location in the application, not merely open a provider website or external app.

Use real authenticated provider APIs and real remote operations. The same file-browser interface should work across supported local and remote storage.

## 22. Providers and implementation priority

Implement independent provider adapters for:

1. Google Drive.
2. Microsoft OneDrive.
3. Dropbox.
4. WebDAV.
5. Amazon S3.
6. SFTP.
7. SMB.
8. FTPS.
9. FTP, only with an explicit security warning for unencrypted connections.

Prioritize Google Drive first, then WebDAV and SFTP, followed by the remaining providers.

A provider is not complete until real authentication/connection and actual supported file operations have been tested.

Do not invent API capabilities or imply that every provider supports every operation.

## 23. Cloud account management

Create a Cloud Accounts section in Settings.

Features:

- Connect and disconnect.
- Reconnect.
- Multiple accounts from the same provider.
- Display provider and account identity where available.
- Connection and synchronization status.
- Default upload destination.
- Expired authorization handling.
- Remove authorization and credentials safely.

For OAuth providers, use official authorization flows and PKCE where supported. For Google Drive, use an appropriate native Android authorization flow and Drive API integration.

Never request a Google or Microsoft password directly. Use minimum necessary OAuth scopes. Store tokens securely using Android Keystore-backed encryption. Implement token expiry, refresh and revocation handling.

For server connections, store credentials securely and never put passwords in URLs, logs or plaintext preferences.

## 24. Cloud file browser

Add Cloud Storage to the main navigation.

Show configured connections such as Google Drive, OneDrive, Dropbox, WebDAV, SFTP, SMB and S3 only when configured and available.

Support, where the provider allows:

- Browse folders.
- Open and download files.
- Create folders.
- Rename.
- Delete.
- Upload.
- Copy and move.
- Search.
- Properties.
- Multi-selection.
- Refresh.
- Progress reporting.

Display only metadata actually supplied by the provider: name, type, size, modified date, remote location, provider and sync state where available.

Use stable remote item IDs. Do not manufacture local filesystem paths for remote objects.

## 25. Unified storage provider interface

Define a provider contract with operations conceptually equivalent to:

- `getRootLocations()`
- `listFiles()`
- `getMetadata()`
- `openInputStream()`
- `openOutputStream()`
- `createDirectory()`
- `rename()`
- `delete()`
- `copy()`
- `move()`
- `search()`
- `getCapabilities()`

Each provider must implement only the operations it genuinely supports.

Use structured results and typed errors. Keep provider-specific behavior separate from the common browser UI.

Represent remote identities using provider ID, account ID, remote directory ID and remote item ID. Handle providers that do not offer stable IDs with a documented fallback identity strategy.

## 26. Cross-storage transfers

Implement actual transfers between supported locations, including:

- Internal storage and cloud.
- SD card and cloud.
- USB OTG and cloud.
- One cloud provider and another.
- Remote servers and local storage.

Features:

- Upload.
- Download.
- Copy.
- Move where provider capabilities permit.
- Batch transfer.
- Queue.
- Progress.
- Cancellation.
- Retry.
- Conflict handling.
- Transfer history.

Use provider-side server transfer only when both providers and permissions support it. Otherwise use a safe streaming transfer through the device.

Never load large files entirely into memory. Use temporary files and atomic destination replacement where possible. Verify transferred size and integrity when supported. Do not report success until the destination operation has been confirmed.

## 27. Cloud manual ordering

The manual ordering system must work in cloud folders too.

Support application-managed manual ordering for Google Drive, OneDrive, Dropbox, WebDAV, SFTP, SMB, S3 and other compatible providers.

Store order metadata locally in Room, scoped by:

- Provider.
- Account.
- Remote parent directory.
- Remote item.

Do not rename remote files or attempt to alter the provider's physical/object order to implement presentation ordering.

Manual order must survive application restarts, cloud refreshes and reconnections.

If the user explicitly enables cross-device order synchronization, synchronize only the ordering metadata through a separate, documented, user-authorized mechanism. Do not silently upload metadata.

Unknown remote items must be appended deterministically without disturbing the relative order of known items. Deleted remote items must be reconciled safely. Temporary network failure must not be treated as remote deletion.

## 28. Cloud synchronization

Implement optional folder synchronization:

- Select local folder.
- Select remote folder.
- One-way upload.
- One-way download.
- Two-way synchronization.
- Manual synchronization.
- Scheduled synchronization.
- Pause and resume.
- History and status.

Use hashes, provider revision IDs, timestamps and metadata where available. Do not rely on filenames alone.

Conflict choices:

- Keep local.
- Keep remote.
- Keep both.
- Review manually.

Never silently overwrite newer content. Distinguish actual deletion from temporary network failure or inaccessible storage.

Use WorkManager for eligible background work and respect Android background execution, battery and network restrictions. Explain when the operating system may delay work.

## 29. Offline access and cache

Support optional offline access:

- Mark cloud files available offline.
- Downloaded-file cache.
- Cache-size management.
- Clear cache.
- Offline indicator.
- Cached previews.
- Offline access to downloaded copies.
- Reconnection and pending synchronization.

Clearly distinguish a cached local copy from the live remote item. Never report a pending upload as synchronized.

## 30. Cloud backup and restore

Provide user-controlled backup to a selected cloud provider.

Selectable backup content:

- Application settings.
- Bookmarks.
- Favorites.
- Manual ordering metadata.
- User-defined groups.
- Synchronization configuration.
- Selected files and folders.

Features:

- Create backup.
- Schedule backup.
- Restore.
- Backup history.
- Integrity verification.
- Delete backup.
- Exclude folders and file types.

Use versioned backup manifests and verify integrity before restore. Do not upload private files without explicit user authorization. Do not automatically back up the entire device. Never include reusable OAuth tokens, passwords or private credentials in backup archives.

## 31. Cloud search and archive workflows

Cloud search should use provider-native search APIs where available:

- Filename.
- Extension.
- Selected remote folder.
- Connected accounts where supported.

Do not claim full-text search where unsupported.

Cloud archive workflows:

- Download remote archive and extract locally.
- Browse supported archive contents through safe streaming or temporary caching.
- Compress selected local files and upload the resulting archive.
- Upload an existing archive.
- Download selected archive entries where technically supported.

Do not claim to modify a remote archive in place unless the provider and archive engine genuinely support it.

## 32. Remote connection security

For WebDAV, SFTP, SMB, FTPS and FTP:

- Secure credential storage.
- Encrypted transport wherever supported.
- Certificate verification.
- SSH host-key verification for SFTP.
- Connection timeouts.
- Safe retry policies.
- Credential deletion on disconnect.
- No passwords in logs.
- No credentials in URLs or plaintext preferences.
- Clear warning before unencrypted FTP.
- Safe handling of certificate or host-key changes.

Do not silently disable certificate or host-key validation.

## 33. Cloud user interface

Create a Cloud Storage dashboard showing:

- Connected accounts.
- Provider icons.
- Connection status.
- Recent cloud files.
- Pending uploads and downloads.
- Synchronization activity.
- Backup status.
- Remote storage shortcuts.

Use consistent file-browser controls.

Show clear indicators for:

- Local file.
- Cloud-only file.
- Downloaded cloud file.
- Pending upload.
- Pending download.
- Synchronization conflict.
- Offline cached file.
- Disconnected account.

## 34. Cloud error handling

Handle:

- Expired authorization.
- Revoked permissions.
- Network unavailable.
- Rate limits.
- Provider API errors.
- Missing or deleted remote files.
- Disconnected accounts.
- Insufficient cloud quota.
- Interrupted uploads and downloads.
- Conflicting modifications.
- Unsupported operations.
- Invalid server credentials.
- Certificate and host-key errors.

Use useful provider-aware error messages. Do not turn errors into false success states.

---

# PART V — DATA, SECURITY AND QUALITY

## 35. Database design

Use Room for application-managed metadata.

Suggested entities:

- `ManualOrderEntity`
- `BookmarkEntity`
- `FavoriteEntity`
- `RecycleBinEntity`
- `OperationHistoryEntity`
- `ArchiveHistoryEntity`
- `UserPreferencesEntity`
- `ScanHistoryEntity`
- `ExcludedFolderEntity`
- `CloudAccountEntity` (non-secret account metadata only)
- `CloudItemCacheEntity`
- `TransferTaskEntity`
- `SyncPairEntity`
- `SyncHistoryEntity`
- `OfflineCacheEntity`
- `BackupHistoryEntity`

Use indexes, transactions and safe migrations.

Do not store plaintext tokens or passwords in Room. Do not treat the database as the source of truth for actual file contents. The filesystem or remote provider remains authoritative for existence, permissions and content.

## 36. Security and privacy

- No unnecessary internet access.
- No uploading private files without user authorization.
- No hidden background file collection.
- No hardcoded credentials.
- No unsafe shell execution.
- No arbitrary path traversal.
- No unsafe archive extraction.
- No unauthorized filesystem access.
- No silent destructive operations.
- No sensitive content or credentials in logs.
- Clear permission explanations.
- Secure token and credential storage.
- Least-privilege OAuth scopes.
- Validate provider responses and remote paths.
- Treat remote filenames and metadata as untrusted input.

Keep file processing local unless the user explicitly authorizes a cloud or remote operation.

## 37. Performance

Optimize for:

- Large directories.
- Thousands of files.
- Large files and archives.
- Slow SD cards.
- USB OTG.
- Remote storage latency.
- Interrupted networks.
- Large text documents.
- Low-memory devices.

Use lazy lists and grids, streaming I/O, bounded concurrency, cancellation, efficient thumbnails and correct resource cleanup. Avoid blocking the UI thread or retaining unnecessary bitmaps and file descriptors.

## 38. User experience and errors

Provide useful, actionable states for:

- Permission required.
- File not found.
- Destination unavailable.
- File already exists.
- Insufficient local storage.
- Insufficient cloud quota.
- Unsupported format or operation.
- Corrupt archive.
- Incorrect archive password.
- Operation cancelled.
- Storage disconnected.
- Cloud account disconnected.
- Network unavailable.
- Authorization expired.
- Synchronization conflict.
- Read-only file.

Never display a generic success message when an operation fails or remains pending.

---

# PART VI — TESTING AND ACCEPTANCE

## 39. Automated and device testing

Create automated tests for each major subsystem. Use mock providers only for tests and clearly labelled development scenarios.

### Manual ordering tests

- Move first item to last.
- Move last item to first.
- Mix files and folders.
- Restart application.
- Restart device where practical.
- Rename ordered file.
- Move file between folders.
- Add a new file.
- Externally delete an ordered file.
- Change list to grid.
- Switch sorting modes and return to manual.
- Refresh local folder.
- Refresh cloud folder.
- Disconnect and reconnect cloud account.
- Verify persistence and relative order.

### Filesystem tests

- Create, copy, move, rename and delete.
- Restore from recycle bin.
- Conflict handling.
- Large-file handling.
- Permission failures.
- SD card and USB disconnection.

### Archive tests

- Create and extract ZIP.
- Create and extract 7z.
- Password-protected archives where supported.
- Invalid and malformed archives.
- Path traversal attempts.
- Large archive processing.
- Insufficient destination space.

### Duplicate and comparison tests

- Same content with different names.
- Same name with different content.
- Same size with different content.
- Binary files.
- Text differences.
- Duplicate detection across folders.

### Cloud tests

- OAuth authorization and token refresh.
- Multiple accounts.
- Folder browsing.
- Upload and download.
- Folder creation.
- Rename and delete where supported.
- Cross-storage transfers.
- Interrupted transfer and retry.
- Conflict resolution.
- Manual order persistence.
- Offline cache.
- Backup and restore.
- Provider disconnection and reconnection.
- Credential security.
- Rate-limit and network error handling.

### UI tests

- Navigation.
- Selection and context menus.
- Manual drag-and-drop.
- Dual-pane operations.
- Editor save.
- Viewer navigation.
- Cloud account connection states.
- Transfer queue and progress.
- Offline and error states.

Do not mark tests as passed unless they were actually executed. Clearly label tests that require a real account, physical device, rooted device or external server.

## 40. Implementation phases

Execute in dependency order. Do not spend excessive time planning.

### Phase 0 — Repository audit
- Inspect branch, project structure and existing implementation.
- Identify working, incomplete, broken, dummy and missing functionality.
- Check dependencies and build state.
- Record a concise baseline.

### Phase 1 — Android foundation
- Establish or repair native Android architecture.
- Navigation and Material 3 design system.
- Permission management.
- Database and migrations.
- Filesystem/storage abstractions.

### Phase 2 — Core file manager
- Real directory browsing.
- File operations.
- List and grid.
- Search.
- Properties.
- Bookmarks and favorites.

### Phase 3 — Manual ordering
- Persistent ordering database.
- Drag-and-drop.
- Manual, automatic and custom grouping modes.
- Reconciliation and persistence tests.
- Verify no accidental reordering.

### Phase 4 — Local storage integration
- Internal storage.
- SD card.
- USB OTG.
- SAF permission persistence.
- Storage availability monitoring.

### Phase 5 — Archive engine
- ZIP and 7z first.
- Other supported formats.
- Compression, extraction, browsing and archive security.

### Phase 6 — Dual-pane
- Independent panels.
- Cross-panel copy and move.
- Panel switching and comparison integration.

### Phase 7 — Editors and viewers
- Text/code editor.
- Image viewer.
- PDF viewer.
- Video player.

### Phase 8 — Advanced file management
- Recycle bin.
- Duplicate finder.
- File comparison.
- Storage analyzer.

### Phase 9 — Optional root
- Detection and authorization.
- Separate privileged operation layer.
- Validation and non-root fallback.

### Phase 10 — Cloud provider foundation
- Provider interfaces.
- Secure account and credential model.
- Cloud account management UI.
- Transfer queue foundation.

### Phase 11 — Google Drive
- Real authentication.
- Multiple accounts.
- Folder browsing.
- Upload and download.
- Create folders and other supported operations.
- Cloud manual ordering.
- Cross-storage transfers.

### Phase 12 — WebDAV and SFTP
- Secure connection setup.
- Certificate and host-key verification.
- Browsing and supported file operations.
- Transfer testing.

### Phase 13 — Remaining providers
- OneDrive.
- Dropbox.
- Amazon S3.
- SMB.
- FTPS and FTP with explicit security warnings.
- Verify each provider independently.

### Phase 14 — Synchronization and offline
- One-way and two-way sync.
- Conflict resolution.
- Offline cache.
- WorkManager scheduling.
- Network interruption recovery.

### Phase 15 — Cloud backup and restore
- Versioned backup manifests.
- Selective backup.
- Integrity checks.
- Restore verification.

### Phase 16 — Optimization and release
- Performance tests.
- Security tests.
- Regression tests.
- UI refinement.
- Crash handling.
- Release build and APK verification.

A provider or feature may be marked complete only after its actual functionality and relevant tests have been verified.

## 41. Definition of done

The app is not complete merely because screens exist.

A feature is complete only when:

1. Actual functionality is implemented.
2. It is connected to the real filesystem, provider or subsystem.
3. Permissions and security are handled correctly.
4. Error and unavailable states are implemented.
5. Relevant tests pass.
6. It works on a real Android device or appropriate emulator.
7. It does not depend on dummy data.
8. It does not break existing functionality.

### Core acceptance criteria

- Manual ordering survives app restarts and preserves existing item positions.
- Files and folders can be freely rearranged.
- New files do not unexpectedly reorder existing items.
- ZIP and 7z operations perform real compression and extraction.
- Internal storage and authorized SD/USB storage work.
- Dual-pane operations work on real files.
- Editor changes save to the intended file.
- Viewers open supported files.
- Recycle bin restores eligible deleted files.
- Duplicate detection uses actual content hashes.
- File comparison examines actual content where supported.
- Root functionality is optional and isolated.

### Cloud acceptance criteria

- Real provider authentication works.
- Actual cloud folders can be browsed.
- Actual files can be uploaded and downloaded.
- Cross-storage transfers work.
- Multiple accounts work where supported.
- Credentials are securely stored.
- Cloud manual ordering survives refresh and reconnection.
- Synchronization detects changes and conflicts.
- Offline behavior is accurate.
- Backup and restore are verified.
- Provider errors and unsupported operations are handled honestly.

---

# PART VII — CODEX EXECUTION AND DELIVERY

## 42. Required working method

Work directly in the existing repository.

1. Inspect the current branch and project.
2. Complete Phase 0 quickly.
3. Start implementation immediately.
4. Make actual code changes in each phase.
5. Run relevant tests.
6. Build the Android application.
7. Fix discovered failures.
8. Commit coherent completed work using meaningful commit messages.
9. Update implementation documentation.
10. Continue to the next phase without waiting for ordinary approval.

Do not repeatedly rewrite the roadmap. Do not stop after architecture or provider interfaces. Do not report unimplemented work as complete.

If execution budget is limited, finish and verify a coherent implementation stage before stopping. Record the exact next implementation task.

## 43. Required project documentation

Maintain these files:

- `README.md`
- `IMPLEMENTATION_STATUS.md`
- `ARCHITECTURE.md`
- `TEST_REPORT.md`
- `KNOWN_LIMITATIONS.md`

Update `IMPLEMENTATION_STATUS.md` after every meaningful implementation stage. Include:

- Completed features.
- Partially completed features.
- Missing features.
- Broken features.
- Tests actually executed.
- Build results.
- Remaining blockers.
- Next concrete implementation task.

Keep architecture and limitations documentation consistent with the actual code.

## 44. Final delivery report

At the end, provide:

1. Repository and branch information.
2. Implemented features.
3. Features still incomplete.
4. Important architecture decisions.
5. Database and manual-order implementation details.
6. Android permission and storage-access details.
7. Archive libraries and actual format support.
8. Root-access implementation status.
9. Cloud providers actually integrated.
10. Authentication and credential-storage details.
11. Transfer and synchronization implementation status.
12. Test results, including tests not run.
13. Build results.
14. APK output location, if generated.
15. Known limitations.
16. Remaining production-readiness work.

Be honest about every result. Never label an untested feature as verified.

## 45. Start now

Read this entire specification and inspect the existing repository and current branch.

Begin repository inspection and implementation immediately. Do not respond with only a plan.

Prioritize the real filesystem foundation and persistent manual-ordering engine. Then implement archives and the other local features. Build the cloud provider architecture and integrate Google Drive first, followed by the other providers and synchronization features.

Preserve all working functionality. Implement, test, build, fix and continue until all achievable requirements are complete.

**The objective is a genuinely working, reliable, premium Android file manager for local and cloud storage — not a collection of attractive but nonfunctional screens.**

---

# 46. APP ASSOCIATION AND SELECTIVE “OPEN WITH” MANAGER

## 46.1 Objective

Implement a complete in-app App Association system that lets users choose which installed Android application should open each file type when the file is opened from this file manager.

Examples:
- PDF → Adobe Acrobat
- DOCX → Microsoft Word
- XLSX → Microsoft Excel
- PPTX → PowerPoint
- TXT → QuickEdit or another text editor
- MP4 → VLC
- JPG/PNG → a selected image viewer

The user must be able to assign different applications to different file types. These preferences must be independent and persistent.

**Scope clarification:** These are preferences inside this file manager only. Do not claim to change Android's system-wide default-app associations. Do not attempt to silently override Android's system defaults.

## 46.2 Entry points

Provide the relevant actions wherever a file can be opened:
- Tap/open action in the file browser.
- File long-press/context menu.
- File details or information screen.
- Built-in preview screen, where applicable.
- Search results.
- Recent files and favorites.
- Archive contents, where opening an extracted or virtual file is supported.

Add an **Open with** action to the file context menu. The normal tap action must follow the saved association when one exists.

## 46.3 User experience and preference modes

For each supported file type, provide these modes:

1. **Always use this app** — save the selected compatible app as the preferred handler for that type.
2. **Ask every time** — show the compatible-app chooser each time.
3. **Use built-in viewer/editor** — use the file manager's own viewer or editor when one supports the file.
4. **Reset preference** — remove the saved association and return to the configured default behavior.

The chooser should:
- Show only installed applications that can actually handle the file's MIME type and required intent.
- Display the app's real label and icon obtained from Android's package/application metadata.
- Clearly distinguish the one-time action from saving a permanent in-app preference.
- Offer a clear cancellation path.
- Handle there being no compatible external application.
- Avoid fabricated or hard-coded app lists.

Add a settings page named **App Associations** or **Default Apps**. It should list file types that have saved preferences and allow the user to change, clear, or reset each association. Provide a way to inspect or configure associations by extension or MIME type.

## 46.4 Association identity and matching

Use Android MIME types and file extensions together, with a deterministic matching policy.

Requirements:
- Normalize extensions consistently, including case-insensitive matching.
- Prefer a reliable MIME type when available.
- Use a safe extension-to-MIME mapping for known types.
- Handle files with missing, generic, or unknown MIME types.
- Do not treat every file with the same generic MIME type as the same file type if their extensions identify distinct formats and the product design expects separate preferences.
- Avoid ambiguous or unsafe wildcard matching.
- Define and test precedence when both MIME type and extension associations exist.
- Ensure one file type's saved preference does not accidentally affect another type.

Store enough information to identify the selected package and activity safely, but do not rely on an activity component remaining installed forever. Revalidate the target application before launching it.

## 46.5 Android implementation requirements

Use Android's supported intent-resolution and package-visibility mechanisms.

Implementation must:
- Build an appropriate `ACTION_VIEW` intent for read-only viewing.
- Use the correct MIME type and a content URI, not a raw filesystem path.
- Query compatible handlers through Android package-manager APIs where permitted by the app's target SDK and package-visibility rules.
- Declare only the package visibility configuration genuinely required for the supported discovery workflow. Do not request broad package visibility without a clear technical need.
- Use `FileProvider`, Storage Access Framework document URIs, or another supported content-URI mechanism as appropriate.
- Grant temporary URI read permission, and write permission only when genuinely required and supported.
- Set the correct intent flags and clip data where required for URI permission propagation.
- Never expose private app filesystem paths to external applications.
- Never disable Android security protections to make an external app launch.
- Handle Android versions and target-SDK behavior correctly.

For files that support editing, use an appropriate edit/open intent only when the receiving application advertises compatible handling. Do not assume every viewer supports editing.

## 46.6 Database and persistence

Persist associations in the app's database, preferably Room, using a versioned entity and migration.

The saved record should contain only the information needed to restore the user's in-app preference, such as:
- Stable file-type key (normalized extension and/or MIME type).
- Selected package name.
- Selected activity identifier if required by the implementation.
- Preference mode.
- Created/updated timestamps, if useful for diagnostics or settings display.
- Schema/version information where needed.

Do not persist transient content URIs as the file-type association. Do not store unnecessary personal file contents or sensitive metadata.

Add repository and DAO methods to:
- Read the preference for a file type.
- Save or replace a preference.
- Change the preference mode.
- Remove one association.
- Reset all associations, with an explicit confirmation for destructive bulk reset.
- Detect and report stale associations when the selected app is no longer installed or no longer compatible.

Database migrations must preserve existing user data.

## 46.7 Open workflow

Implement a single, centralized file-opening coordinator so all app entry points behave consistently.

Expected flow:
1. Identify the file's extension and MIME type.
2. Determine whether the file is local, on removable storage, inside an archive, or in cloud storage.
3. Resolve the effective file-type preference.
4. If the preference is **Use built-in viewer/editor**, open the internal viewer/editor if supported.
5. If the preference is **Ask every time**, show the compatible-app chooser.
6. If an **Always use this app** preference exists, verify that the app remains installed and compatible, then launch it.
7. If the saved app is missing or no longer compatible, do not crash or silently open an unrelated app. Explain the issue and offer the chooser or built-in viewer where supported.
8. If no compatible external app exists, offer the built-in viewer/editor where supported and explain when no handler is available.
9. Record useful non-sensitive diagnostics for failures without logging file contents, access tokens, or private paths.

Avoid duplicating intent construction and association lookup logic across screens.

## 46.8 Cloud and virtual files

Cloud-backed files must work without assuming that another app can access the file manager's private cache path or a cloud provider's internal URI.

For external opening:
- Download or stream the cloud file to a controlled temporary cache when necessary.
- Enforce size limits, available-space checks, and cancellation.
- Expose the cached file through a secure content URI.
- Grant temporary access only to the receiving application.
- Clean up temporary files according to a documented lifecycle that does not delete a file while an external app may still be reading it.
- Do not expose cloud credentials, refresh tokens, provider URLs containing secrets, or private cache paths.
- For very large files, use a streaming or provider-supported approach when feasible; do not blindly load the entire file into memory.
- Explain clearly when a file must be downloaded before it can be opened externally.

For archive entries and other virtual files, materialize the entry safely to a temporary location before external opening when direct URI access is not supported. Apply archive path-traversal and decompression safety protections already required elsewhere in this specification.

## 46.9 Failure handling and edge cases

Handle at least:
- Selected application uninstalled.
- Selected application disabled.
- Selected activity removed or changed after an app update.
- App installed but no longer handles the file type.
- No compatible application installed.
- Unknown or incorrect MIME type.
- File extension and detected content type disagree.
- File missing, unreadable, or permission revoked.
- URI grant failure.
- External app launch failure.
- Cloud download failure, cancellation, or insufficient storage.
- Unsupported or oversized file.
- User cancels the chooser.
- Android package-visibility restrictions prevent discovery.

Never silently route a file to an incompatible app. For extension/content mismatches, use a safe policy and warn the user when appropriate; do not trust an extension alone for security-sensitive parsing.

## 46.10 Security and privacy

- Use content URIs and narrowly scoped temporary grants.
- Do not expose raw filesystem paths.
- Do not grant write access unless necessary.
- Do not export private files or cloud credentials.
- Validate file access and permissions immediately before opening.
- Do not bypass Android's package, storage, or URI permission model.
- Avoid logging filenames, document contents, private paths, or cloud identifiers unless strictly necessary; redact sensitive values.
- Ensure temporary cached files are protected and cleaned up safely.
- Treat files from cloud providers, removable media, archives, and other apps as untrusted input.

## 46.11 Tests and acceptance criteria

Add automated tests for:
- Separate PDF, DOCX, XLSX, PPTX, image, video, and text associations.
- Saving and restoring an association after app restart.
- **Ask every time** behavior.
- **Use built-in viewer/editor** behavior.
- Changing and resetting one association without affecting others.
- Resetting all associations.
- Case-insensitive extension matching.
- MIME type and extension precedence.
- Unknown and generic MIME types.
- Missing, disabled, and incompatible target applications.
- No compatible handler.
- Secure content URI creation and permission grants.
- Permission revocation and inaccessible files.
- Cloud file download/cache/open/cleanup behavior.
- Archive-entry external opening.
- Cancellation and launch failures.
- Database migration and persistence.

Where device-dependent intent resolution cannot be fully covered by local unit tests, provide instrumented tests or a clearly documented manual test matrix.

Acceptance criteria:
- The user can assign different installed apps to different file types.
- The saved preference is applied only when opening files from this file manager.
- Preferences survive app restarts and app updates.
- The user can choose **Ask every time**, **Always use this app**, or the built-in viewer/editor where supported.
- The user can change and reset associations from settings.
- Missing or incompatible apps are handled gracefully.
- Local, removable-storage, archive, and cloud workflows use secure URI access.
- No fake installed-app lists, placeholder buttons, or nonfunctional settings are present.
- The UI does not claim to change Android-wide defaults.

## 46.12 Implementation and delivery

Integrate this feature into the existing architecture rather than creating a disconnected demo screen.

Before implementation:
- Inspect the existing file-opening flow, MIME detection, storage abstraction, Room schema, settings navigation, and cloud cache implementation.
- Reuse existing components and repositories where appropriate.
- Identify and fix any existing file-opening defects that would prevent this feature from working.

After implementation:
- Run relevant unit and instrumented tests.
- Run the Android build and static checks.
- Report exact files changed, database migrations, tests run, build result, and any device-only tests not executed.
- Update `IMPLEMENTATION_STATUS.md`, `ARCHITECTURE.md`, and `TEST_REPORT.md`.
- Do not mark the feature complete unless the actual open workflow, persistence, chooser, settings, and secure URI handling work.

