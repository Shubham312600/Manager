# Implementation Status

**Runtime Environment:** Node.js v22 + React 19 + Vite + Express + SQLite (`node:sqlite`) web application runtime (no Android SDK, JDK, or Gradle toolchain is present in this container).

## Completed & Verified Features

- **Material 3 Hybrid Interface**: Light & Dark theme toggle persisted in SQLite, responsive desktop sidebar + mobile bottom navigation bar, empty/loading/error states.
- **Real Local Filesystem Operations**: Browse, create folder, create file, upload files, rename, copy, cut/paste, move, conflict resolution (Keep Both / Replace / Skip / Cancel), search with category filters, hidden-file toggle, properties with server-computed SHA-256 digest.
- **Persistent Manual File Ordering (Primary Differentiator)**:
  - Three modes: **Manual Order** (free drag-and-drop + accessible Move Up/Down mixing files & folders), **Automatic Sorting** (Name, Modified, Created, Size, Type, Asc/Desc without destroying saved manual order), and **Custom Groups** (user-created colored groups with manual ordering inside each group).
  - SQLite persistence keyed by `(storage_provider_id, account_id, parent_folder_id, child_item_id)`.
  - Preserves exact position on rename, appends new items deterministically, and safely reconciles externally deleted items.
- **Real Archive Engine**:
  - Create, browse, test integrity, extract all, and extract selected entries for **ZIP**, **TAR**, and **TAR.GZ**.
  - In-place ZIP entry removal.
  - Strict ZIP Slip / path-traversal blocking (inspecting raw `unsafeOriginalName`), symlink rejection on TAR, and decompression bomb safeguards (entry count, max expanded bytes, compression ratio).
- **Dual-Pane Explorer**: Independent Left & Right panels (local or connected remote storage), Copy L→R / R→L, Move L→R, Swap Panes, Cross-Pane File Compare, and Synchronized Navigation toggle.
- **Built-in Editor & Viewers**:
  - Text & Code Editor with line numbers, Find & Replace, Undo/Redo, Save & Save As, UTF-8/line-ending display, unsaved-changes guard, and 5 MB safeguard.
  - Image Viewer with zoom, 90° rotation, dimensions, and fullscreen.
  - PDF Viewer with inline rendering and new-tab/download fallback.
  - Video & Audio Player with codec error fallback.
- **Recycle Bin**: Recoverable app deletions, conflict-aware Restore (Keep Both / Replace / Skip), multi-select permanent delete, Empty Bin with confirmation.
- **Duplicate Finder**: Real size pre-filter + streaming SHA-256 cryptographic hashing, exclusion rules, and safe Recycle Bin cleanup (never auto-deletes).
- **File Comparison**: Metadata, SHA-256 comparison, and LCS line-by-line text diff; honest binary SHA-256 comparison for binary files.
- **Storage Analyzer**: Real `fs.statfs` volume space + exact recursive managed storage breakdown by category, largest folders, largest files, duplicate waste, and Recycle Bin/Cache usage.
- **Bookmarks & Favorites**: SQLite-persisted bookmarks with manual reordering and favorites list.
- **Selective App Association & "Open With" Manager (Spec §46)**:
  - Centralized file-opening coordinator (`src/lib/appAssociationEngine.ts`).
  - Independent per-file-type preferences (`Always`, `Ask every time`, `Use built-in viewer/editor`, `Reset`) scoped strictly to this app.
  - Case-insensitive extension normalization, generic MIME isolation, stale/incompatible handler recovery, and Settings → App Associations management with bulk reset confirmation.
- **Cloud Storage, Sync, Offline Cache & Backup**:
  - AES-256-GCM encrypted credential vault (`workspace_data/.vault_key`).
  - Real HTTPS/HTTP WebDAV `PROPFIND` client + explicitly labelled **Local Cloud Sandbox (Dev Mode)** for end-to-end remote browsing, cross-storage transfers, cloud manual ordering, SHA-256 two-way folder synchronization with conflict policies, and offline caching.
  - Versioned ZIP Backup & Restore with SHA-256 manifest verification (strictly excluding credentials/tokens).
- **Optional Root Access Module**: Isolated toggle and honest non-rooted runtime reporting without affecting normal file browsing.

## Partially Implemented / Blocked by Runtime Constraints

- **Native Android APK / Jetpack Compose / Room / SAF / USB OTG / Android PackageManager**: Blocked because this container provides Node.js only (no Android SDK, JDK, or Gradle). All architectural patterns, database schemas, and UX workflows are implemented in full-stack TypeScript/React/SQLite instead.
- **7z / BZIP2 / XZ / RAR Native Codecs**: Blocked by absence of native 7z binaries in container; ZIP, TAR, and TAR.GZ are fully operational and unsupported formats are reported honestly.
- **Google Drive / OneDrive / Dropbox / S3 / SFTP / SMB / FTPS / FTP Live Remote Connections**: Configuration forms, encrypted credential vault storage, SFTP host-key field, and mandatory unencrypted FTP security warning are implemented; live OAuth 2.0 PKCE client credentials and native SSH/SMB/FTP protocol drivers are not provisioned in this sandbox and are honestly reported as `Not Authorized` / `External Creds` rather than simulated.
