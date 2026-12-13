# Tools & Utilities Architecture — Manager v2.2.0 (`versionCode 16`)

## Architectural Overview

The Tools & Utilities subsystem follows a 5-layer modular architecture designed for strict separation of concerns, testability, security confinement, and honest cross-platform (Web + Local Express + Android Capacitor) execution.

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ 1. Registry & Discovery Layer (src/lib/toolsRegistry.ts)               │
│    - Single source of truth for all 70 tools across 8 categories        │
│    - Dynamic counts (getRegistryCounts), search/filter, runtime         │
│      availability evaluation, favorites/recents/order normalization     │
├─────────────────────────────────────────────────────────────────────────┤
│ 2. Pure Client Engines (unit-tested with node:test)                     │
│    - src/lib/batchRenameEngine.ts   (regex, numbering, collision plan)  │
│    - src/lib/textCodeToolsEngine.ts (JSON/XML/CSV/AST MD/Regex/Diff/Hex)│
│    - src/lib/exifAndMediaEngine.ts  (EXIF/PNG/WAV trim/offline QR)      │
├─────────────────────────────────────────────────────────────────────────┤
│ 3. Modular UI Workspaces (src/components/ToolsHubView.tsx + tools/*)    │
│    - ToolsHubView: Hero, search/filters, 8 category tiles, favorites,   │
│      recent history, discovery, ToolsCustomizeModal                     │
│    - 8 focused workspaces: FileTools, ApkTools, ArchivePro, MediaTools, │
│      NetworkTools, SecurityTools, CodeTools, StorageTools               │
│    - Shared ToolIconResolver + WorkspaceFilePicker (interactive tree)   │
├─────────────────────────────────────────────────────────────────────────┤
│ 4. Authenticated Express Backend Services (/api/tools/*)                │
│    - server/lib/toolsService.ts      (file, archive, crypto, vault, X509)│
│    - server/lib/apkAnalyzerService.ts (APK/XAPK/APKS AXML/DEX/ABI/cert) │
│    - server/lib/lanShareService.ts   (hardened RFC1918 LAN HTTP server) │
│    - SQLite persistence via user_preferences.toolboxPreferences         │
├─────────────────────────────────────────────────────────────────────────┤
│ 5. Native Android Capacitor Bridge (android/app/src/main/java/...)      │
│    - OriginValidator.java       (strict (scheme, host, port) allowlist) │
│    - LanShareServer.java        (hardened native Wi-Fi LAN HTTP server) │
│    - ApkInspector.java          (PackageManager.getPackageArchiveInfo)  │
│    - InstalledAppsManager.java  (Android 11+ <queries>, launch, share)  │
│    - MainActivity.java          (origin-locked @JavascriptInterface)    │
│    - src/lib/capacitorNative.ts (typed WebView-to-Java bridge)          │
└─────────────────────────────────────────────────────────────────────────┘
```

## Key Design Decisions

1. **Dynamic Registry-Driven UI**: `ToolsHubView` never hardcodes tool counts, categories, or popularity metrics. Adding or updating a tool in `TOOL_REGISTRY` automatically updates the hero pill (`70 Tools`), category badges (`12 Tools >`, `10 Tools >`, etc.), search index, and `ToolsCustomizeModal`.
2. **Real Persistence (`toolboxPreferences`)**: Favorites, recent usage counts/timestamps, category order, hidden tool IDs, and recent search queries persist inside SQLite `user_preferences.toolboxPreferences` via `GET`/`PUT /api/preferences` (and `standaloneStorage.ts` when running offline on native Android).
3. **Pure Engine Separation**: Batch rename planning, JSON/XML/CSV/Markdown AST/Regex/Diff/Hex/Magic detection, EXIF binary parsing, PCM WAV lossless trimming, and ISO/IEC 18004 QR matrix generation are pure TypeScript modules with zero DOM dependencies so they execute identically in Node unit tests, browsers, and backend services.
4. **Safe Markdown Rendering**: `parseMarkdownSafe` converts Markdown into typed AST blocks rendered strictly as React elements — zero `dangerouslySetInnerHTML` and zero raw HTML injection.
5. **Two-Phase Atomic Batch Rename**: Backend batch rename stages items through collision-free temporary filenames before moving to final targets, rolling back on any failure and returning an exact `undoOperations` payload for 1-click reversal.
6. **Upload-Free & Upload-Capable APK Inspection**: Users can inspect APKs directly from workspace storage (`POST /api/tools/apk/analyze`) or upload an `.apk`/`.xapk`/`.apks` from their computer/device (`POST /api/tools/apk/upload-analyze`, streaming to disk via `multer.diskStorage` and deleting temporary upload files in `finally`).
