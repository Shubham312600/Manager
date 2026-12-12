# Test Report

## Automated Unit Tests (`npx --yes tsx --test`)

Executed 20 automated tests across 4 suites — **20 passed, 0 failed**:

1. `src/lib/manualOrdering.test.ts` (7 tests)
   - Mixing files and folders in manual order without auto-sorting
   - Moving first item to last and last item to first with contiguous indices
   - Deterministic appending of new unknown items without disturbing existing order
   - Preserving exact position on rename
   - Reconciling stale deleted entries without disturbing surviving relative order
   - Switching to Auto Sort and restoring Manual Order intact
   - Custom Grouping mode with ordered groups and manual ordering inside groups
2. `src/lib/appAssociationEngine.test.ts` (4 tests)
   - Case-insensitive extension normalization and isolated per-type preferences (PDF, TXT, DOCX, XLSX)
   - Graceful stale/uninstalled handler detection
   - Incompatible handler rejection
   - Clean `no_handler` fallback
3. `src/lib/diffEngine.test.ts` (2 tests)
   - Identical text detection (0 added, 0 removed)
   - Line additions, removals, and modifications with accurate line numbers
4. `server/lib/security.test.ts` (7 tests)
   - Path traversal and null-byte blocking
   - ZIP Slip, absolute path, and Windows drive prefix blocking
   - Decompression bomb limits (entry count, expanded bytes, ratio)
   - Credential/token log redaction
   - AES-256-GCM vault encryption round-trip
   - Real ZIP creation, listing, integrity verification, extraction, and malicious ZIP Slip archive rejection
   - SQLite manual ordering persistence and rename position preservation

## Build & Type Check

- `npm run lint` (`tsc --noEmit`): Passed with 0 errors.
- `npm run build` (`vite build`): Passed cleanly.

## Browser End-to-End Verification (Headless Chromium via Playwright)

- **Desktop (`1440x900`) & Mobile (`390x844`)**: 0 console errors, 0 warnings, 0 horizontal overflow.
- **Persistent Manual Ordering**: Verified reordering `Report_v2.md` above `Report_v1.md` in `Documents`, switching `Auto Sort` -> `Manual Order`, and surviving a full page reload (`page.reload()`) backed by SQLite.
- **Archive Engine**: Verified opening `Archives/Release_Bundle.zip` in the Archive Explorer and running `Test Integrity` (5 entries verified, no ZIP Slip or corruption).
- **Duplicate Finder & File Comparison**: Verified SHA-256 duplicate scanning (silent on mount, explicit scan toast on click) and side-by-side metadata + LCS line-level diff.
- **Responsive Theme & Notifications**: Verified Light and Dark Material 3 theme toggling and mobile toast bounding-box containment inside the 390px viewport.

## Not Run (Device / External Service Required)

- Android Instrumented / Espresso / Compose UI tests (requires Android SDK + emulator/device).
- Live Google Drive / OneDrive / Dropbox OAuth 2.0 PKCE flows (requires registered cloud OAuth client credentials).
- Physical SD Card / USB OTG disconnection tests (requires physical Android hardware).
- Rooted device `su` tests (requires rooted Android hardware).
