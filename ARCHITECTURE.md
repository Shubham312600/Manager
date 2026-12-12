# Architecture Overview

## Layered Structure

- **Backend (`server.ts`, `server/lib/`)**:
  - `server/lib/database.ts`: SQLite (`node:sqlite` WAL mode) with schema versioning and DAOs for `manual_order`, `custom_groups`, `folder_view_config`, `bookmarks`, `favorites`, `recycle_bin`, `operation_history`, `user_preferences`, `excluded_folders`, `cloud_accounts`, `credential_vault`, `sync_pairs`, `sync_history`, `offline_cache`, `backup_history`, and `app_associations`. Includes AES-256-GCM encryption for `credential_vault`.
  - `server/lib/security.ts`: Path-traversal guard (`resolveSafeSubpath`), ZIP Slip guard (`validateArchiveEntryPath`), decompression bomb limits (`checkDecompressionBomb`), filename validator, and sensitive-log redactor.
  - `server/lib/storageService.ts`: Real filesystem operations over `workspace_storage/internal`, `recycle_bin`, `backups`, `offline_cache`, and `dev_cloud`, plus streaming SHA-256 duplicate scanning, file comparison, storage analysis, and search.
  - `server/lib/archiveService.ts`: Real ZIP (`jszip`) and TAR/TAR.GZ (`tar`) compression, listing, extraction, integrity checks, and ZIP entry modification.
  - `server/lib/cloudAndBackupService.ts`: Provider catalog, real HTTP WebDAV client, SHA-256 two-way folder synchronization engine, offline caching, and versioned SHA-256 backup/restore manifests.
- **Pure Frontend Domain Engines (`src/lib/`)**:
  - `src/lib/manualOrdering.ts`: Pure deterministic ordering, drag-and-drop reindexing, auto sorting, custom grouping, rename position preservation, and stale-entry reconciliation.
  - `src/lib/appAssociationEngine.ts`: Deterministic extension/MIME precedence matching, compatibility checks, and centralized open-action resolution.
  - `src/lib/diffEngine.ts`: Longest Common Subsequence (LCS) line-level text diff engine.
  - `src/lib/api.ts`: Typed REST client for all `/api/*` endpoints.
- **Material 3 UI (`src/components/`, `src/App.tsx`)**:
  - `HomeView`, `FileBrowserPane`, `DualPaneView`, `BuiltInViewersModal`, `ArchiveTools`, `AdvancedToolsViews`, `OpenWithModal`, `PropertiesModal`, `CloudStorageView`, and `SettingsView`.

## Security Invariants

1. All filesystem paths are resolved strictly inside their storage root via `resolveSafeSubpath`.
2. Archive extraction validates raw entry headers (`unsafeOriginalName` for ZIP, symlink rejection for TAR) and enforces entry count, expanded size, and compression ratio caps.
3. Cloud credentials are stored only in `credential_vault` encrypted with AES-256-GCM and are explicitly excluded from backups and redacted from error logs.
4. No silent destructive operations: deletions default to the recoverable Recycle Bin, permanent deletions and bulk resets require explicit confirmation, and sync conflicts default to manual review.
