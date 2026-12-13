# Tools & Utilities Architecture — Manager v2.4.0 (`versionCode 19`)

## Architectural Overview

The Tools & Utilities subsystem follows a 5-layer modular architecture designed for strict separation of concerns, testability, security confinement, and honest cross-platform (Web + Local Express + Android Capacitor) execution.

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ 1. Registry & Discovery Layer (src/lib/toolsRegistry.ts)               │
│    - Single source of truth for all 76 tools across 9 categories        │
│    - Dynamic counts (getRegistryCounts), search/status filter, honest   │
│      availability states (available / limited_support / android_only)   │
├─────────────────────────────────────────────────────────────────────────┤
│ 2. Pure Client Engines (unit-tested with node:test)                     │
│    - src/lib/batchRenameEngine.ts   (regex, numbering, collision plan)  │
│    - src/lib/pdfStudioEngine.ts     (pdf-lib inspect/merge/split/rot)   │
│    - src/lib/textCodeToolsEngine.ts (JSON/XML/CSV/AST MD/Regex/Diff/Hex)│
│    - src/lib/exifAndMediaEngine.ts  (EXIF/PNG/WAV trim/offline QR)      │
├─────────────────────────────────────────────────────────────────────────┤
│ 3. Modular UI Workspaces (src/components/ToolsHubView.tsx + tools/*)    │
│    - ToolsHubView: Hero, search/status filters, 9 category tiles,       │
│      favorites, recent history, discovery, ToolsCustomizeModal          │
│    - 9 focused workspaces: FileTools (+ Version History), PdfStudio,    │
│      ApkTools, ArchivePro, MediaTools, NetworkTools, SecurityTools,     │
│      CodeTools, StorageTools                                            │
│    - Shared ToolIconResolver + WorkspaceFilePicker (interactive tree)   │
├─────────────────────────────────────────────────────────────────────────┤
│ 4. Authenticated Express Backend Services (/api/tools/*, /api/versions) │
│    - server/lib/toolsService.ts         (file, crypto, vault, sensitive)│
│    - server/lib/versionHistoryService.ts(local SHA-256 version history) │
│    - server/lib/apkAnalyzerService.ts   (AXML/DEX/ELF/3-stage certs)    │
│    - server/lib/lanShareService.ts      (RFC1918 LAN + opt-in Receive)  │
│    - SQLite persistence via user_preferences.toolboxPreferences         │
├─────────────────────────────────────────────────────────────────────────┤
│ 5. Native Android Capacitor Bridge (android/app/src/main/java/...)      │
│    - OriginValidator.java       (strict (scheme, host, port) allowlist) │
│    - BiometricVaultManager.java (Keyguard + AndroidKeyStore status)     │
│    - LanShareServer.java        (hardened native Wi-Fi LAN HTTP server) │
│    - ApkInspector.java          (PackageManager.getPackageArchiveInfo)  │
│    - InstalledAppsManager.java  (Android 11+ <queries>, launch, share)  │
│    - MainActivity.java          (origin-locked @JavascriptInterface)    │
│    - src/lib/capacitorNative.ts (typed WebView-to-Java bridge)          │
└─────────────────────────────────────────────────────────────────────────┘
```

## Key Design Decisions

1. **Dynamic Registry-Driven UI**: `ToolsHubView` never hardcodes tool counts, categories, or popularity metrics. Adding or updating a tool in `TOOL_REGISTRY` automatically updates the hero pill (`76 Tools`), category badges (`13 Tools >`, `5 Tools >`, etc.), search/status filters, and `ToolsCustomizeModal`.
2. **Real Persistence (`toolboxPreferences`)**: Favorites, recent usage counts/timestamps, category order, hidden tool IDs, and recent search queries persist inside SQLite `user_preferences.toolboxPreferences` via `GET`/`PUT /api/preferences` (and `standaloneStorage.ts` when running offline on native Android).
3. **Pure Engine Separation**: Batch rename planning, PDF inspection/merge/split/rotate (`pdf-lib`), JSON/XML/CSV/Markdown AST/Regex/Diff/Hex/Magic detection, EXIF binary parsing, PCM WAV lossless trimming, and ISO/IEC 18004 QR matrix generation are pure TypeScript modules with zero DOM dependencies so they execute identically in Node unit tests, browsers, and backend services.
4. **Safe Markdown Rendering**: `parseMarkdownSafe` converts Markdown into typed AST blocks rendered strictly as React elements — zero `dangerouslySetInnerHTML` and zero raw HTML injection.
5. **Two-Phase Atomic Batch Rename & Safe Version Restore**: Batch rename stages items through collision-free temporary filenames; File Version History auto-snapshots the current file before any in-place restore and writes atomically via temp file + rename.
6. **Upload-Free & Upload-Capable Inspection**: Both APK Studio and PDF Studio support selecting workspace files or loading directly from the user's device, keeping originals untouched.
