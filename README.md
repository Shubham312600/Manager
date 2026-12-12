# Nexus File Manager

A Material 3 full-stack file manager built from `MASTER_SPECIFICATION_Android_File_Manager_Complete.md`, featuring persistent user-controlled manual ordering, a real ZIP/TAR/TAR.GZ archive engine with ZIP Slip protection, dual-pane cross-storage operations, built-in text/code editor and media viewers, a recoverable Recycle Bin, SHA-256 duplicate finder, line-level file comparison, selective App Associations ("Open With"), and encrypted-vault Cloud Storage with real WebDAV support, synchronization, offline cache, and verified backups.

## Running Locally

```bash
npm install
npm run dev
```

The server listens on `http://localhost:3000`.

## Testing & Verification

```bash
npm test
npm run lint
npm run build
```

## Documentation

- `IMPLEMENTATION_STATUS.md` — Honest breakdown of implemented, partially implemented, and runtime-blocked features.
- `ARCHITECTURE.md` — Module layout, SQLite schema, security guards, and API overview.
- `TEST_REPORT.md` — Automated unit test results and browser verification evidence.
- `KNOWN_LIMITATIONS.md` — Explicit platform differences between this Node.js/Web runtime and native Android APIs (SAF, OTG, PackageManager, Root, 7z native codecs, OAuth client secrets).