# MANAGER — PART 5
# ADVANCED TOOLS, UTILITIES, AND POWER-USER FEATURES

**Repository:** `Shubham312600/Manager`  
**Part:** 5 of 6  
**Scope:** Storage analysis, duplicate detection, comparison, checksums, batch operations, metadata inspection, APK/DEX/binary inspection, device/network diagnostics, file-safety checks, backup verification, and tool-registry reliability.

## 1. Mission — implement, do not merely plan

Act as the senior Android, Capacitor, TypeScript, React, native integration, security, and QA engineer responsible for completing Part 5 in the existing Manager application.

Inspect the latest repository state, current branch and commit, working tree, architecture, native Android bridge, tool registry, existing services, tests, master specification, and implementation/limitations reports before editing.

Map every requirement below to existing code. Reuse working implementations and fix only missing, incomplete, or broken behavior. Do not duplicate working features or regress Parts 2–4.

**This is an implementation task, not an audit-only task.** Do not stop after a report, plan, checklist, or architecture proposal. Make the code changes, add tests, run verification, and document evidence.

Non-negotiable rules:

- Use real filesystem, provider, parser, and Android API results. No dummy screens, fake statistics, simulated progress, hard-coded scan results, or placeholder success.
- Keep heavy work off the UI thread. Use streaming/chunked I/O and bounded memory for large files.
- Make long-running tasks cancellable and report truthful progress and per-item outcomes.
- Revalidate permissions, SAF grants, file existence, and destination state before modifying data.
- Never silently overwrite, delete, or report success for an incomplete operation.
- Do not fabricate device, security, signature, metadata, or benchmark results.
- Never claim antivirus protection unless a real maintained malware engine and current signatures are integrated. Heuristic checks are not antivirus.
- Do not execute inspected APKs, DEX, scripts, macros, binaries, or file contents.
- Keep tokens, passwords, private keys, file contents, sensitive paths, and personal metadata out of logs and analytics.
- Do not weaken Android permissions, WebView origin restrictions, provider authentication, or existing security controls.
- Do not deploy any backend, publish a release, upload a public APK, or start Part 6.
- Do not ask the user to approve ordinary engineering decisions. Make safe decisions and continue.

If a feature requires Android-native functionality unavailable in the current architecture, implement the correct native bridge and permission/error handling. If a feature is technically or legally unsupported, expose an honest limitation and safe disabled state instead of faking it.

## 2. Tool registry and capability truthfulness

Inspect `src/lib/toolsRegistry.ts` and every related tool navigation, screen, service, and execution handler.

Create or enforce a consistent capability status model, such as:

- `implemented`: real implementation exists and supported workflows pass automated tests.
- `device_test_required`: implementation exists but requires real Android/OEM/hardware verification.
- `partially_supported`: only a documented subset works.
- `permission_required`: a required permission or SAF grant is missing.
- `credentials_required`: user configuration or provider credentials are required.
- `unsupported`: not safely or technically supported.
- `unavailable`: current runtime/platform cannot provide the capability.

Every registry entry should accurately describe stable ID, name, category, supported inputs/outputs, platform requirements, permissions, credentials, supported formats, limitations, read-only/destructive behavior, cancellation support, and actual execution handler.

Requirements:

- Every visible tool routes to a real handler or an honest unavailable state.
- No dead buttons, fake output, duplicate IDs, or unreachable routes.
- Do not mark a tool complete because its screen exists.
- Registry, tool card, detail page, and result state must agree.
- Add tests for missing handlers, duplicate IDs, invalid categories, and inaccurate status/handler combinations.

Implement a shared operation lifecycle:

1. Validate inputs and platform capability.
2. Check permissions and persisted URI grants.
3. Confirm destructive/privacy-sensitive operations.
4. Start with a stable operation ID.
5. Report measurable progress.
6. Support cancellation.
7. Persist recoverable state for work that may outlive the screen.
8. Return completed, skipped, failed, and cancelled item details.
9. Clean temporary data safely.
10. Refresh affected indexes and listings.

Distinguish queued, running, completed, partially completed, failed, and cancelled. Queued does not mean completed.

## 3. Storage analyzer

Implement a real storage analyzer using accessible Android storage and filesystem data.

### Overview and category totals

Where actually available, show:

- Total, used, and free capacity for each accessible volume.
- Internal/shared storage, removable SD card, and mounted USB OTG storage.
- Volume name/identifier where exposed.
- Whole-volume statistics separately from app-accessible scan totals.
- Images, videos, audio, documents, archives, APKs, other, unknown, and inaccessible entries.

Do not imply access to Android private/restricted folders. Do not claim category totals equal whole-volume used space. Avoid double counting and clearly report scan coverage, inaccessible/skipped locations, and last scan time.

### Largest files and folders

- List largest accessible files and folders.
- Sort by size, name, and modified time.
- Navigate to the containing folder and select items for supported actions.
- Show unknown/incomplete folder size if traversal was partial.
- Never label a partial total as exact.

### Visualization and performance

- Use actual scan results; never use sample values in production.
- Provide accessible text equivalents and loading, empty, partial, permission-denied, and error states.
- Traverse directories incrementally; avoid collecting the entire filesystem in memory.
- Run long scans in background execution where appropriate.
- Support cancellation and safe restart/recovery.
- Use bounded concurrency and invalidate cached data after file changes or permission changes.
- Do not assume modification time alone proves content unchanged.

## 4. Duplicate and similar-file finder

### Exact duplicates

Use a staged process:

1. Group candidates by size as an optimization only.
2. Handle zero-byte files explicitly.
3. Optionally use partial fingerprints as candidate filters.
4. Confirm equality using SHA-256 over the full content, read in bounded chunks.
5. Treat provider checksums/metadata as hints unless their semantics are guaranteed.
6. Treat read failures, incomplete reads, and revoked permissions as unknown—not as proof of difference or equality.

Never declare duplicates using only filename, extension, size, or timestamp.

### Similar media

Only implement perceptual similarity if a real algorithm is integrated, documented, tested, and bounded in memory. Clearly distinguish similarity from byte equality. Show the reason for grouping and let users review results. Never automatically delete similar images. If no reliable engine exists, mark this feature unsupported rather than simulating it.

### Review and cleanup

- Group duplicate sets and show original locations and metadata.
- Allow preview and explicit keep/delete selection.
- Do not preselect every candidate for deletion.
- Protect inaccessible, app-private, cloud-placeholder, and restricted paths.
- Calculate reclaimable size without double counting and only for a verified deletion set.
- Use Part 2 recycle-bin/trash behavior where supported.
- Require confirmation for permanent deletion.
- Revalidate files immediately before modification.
- Handle files changed after scanning.
- Report per-item results and recovery options.

Test same bytes/different names, same size/different bytes, same name/different bytes, empty files, large files, read errors, permission revocation, mutation during scan, cancellation, and duplicate groups across storage roots.

## 5. File comparison

Support:

- Binary equality using cryptographic hashes.
- Text diff for supported encodings.
- Metadata comparison.
- Image dimensions/metadata comparison where available.

Text diff requirements:

- Detect UTF-8 BOM and supported encodings safely.
- Preserve/display line endings accurately.
- Show added, removed, and changed lines.
- Set documented large-file limits or implement streaming/chunked comparison.
- Never load arbitrary huge files fully into memory.
- Treat binary files as binary.
- Show both source locations and a clear equal/different/unable-to-compare result.
- Never report equality if either read was incomplete.
- Do not modify source files.

Add tests for equal/different binary files, text changes, BOM, line endings, large-file limits, malformed text, and incomplete reads.

## 6. Checksums and integrity manifests

At minimum support SHA-256. MD5 and SHA-1 may be supported only for compatibility, with a warning that they are not suitable for modern security guarantees.

- Calculate checksums using bounded-memory reads.
- Validate algorithm and expected-hash format/length.
- Compare with pasted/imported expected values.
- Support batch generation with cancellation and per-file outcomes.
- Clearly identify file and algorithm.
- Allow copy/export of results.
- Do not imply a checksum proves safety or authenticity unless compared with a trusted expected value.

If manifests are supported:

- Document the manifest format.
- Reject path traversal and resolve entries only within the chosen root.
- Report verified, changed, missing, unreadable, and malformed entries separately.
- Never treat missing/unreadable entries as verified.
- Test malformed manifests and traversal attempts.

## 7. Batch operations and bulk rename

Reuse Part 2 file operation services.

### Selection

- Support multiple files/folders and show count and total known size.
- Support mixed local/cloud selections only where the operation truly supports them.
- Reject unsupported mixed-provider operations clearly.
- Revalidate permissions, existence, and destination state before execution.

### Bulk rename

Provide preview-before-apply for:

- Prefix/suffix.
- Replace text.
- Sequential numbering with start and zero-padding.
- Date/time pattern only when timestamps are genuinely available.
- Extension preservation by default.
- Case conversion and whitespace cleanup.
- Safe custom patterns only if parsed without executing user code.

Reject empty names, path separators, traversal, invalid/reserved characters, duplicate targets, case-insensitive collisions where applicable, provider name-length violations, and unsupported destinations. Preview every resulting name before commit.

### Safe transaction and recovery

- Detect all collisions before changing anything.
- Use temporary-name staging when safe and supported.
- Never silently overwrite.
- If atomic rename is unavailable, maintain a recovery journal and report exact completed/failed entries.
- Allow cancellation only at safe item boundaries.
- Offer undo only when restoration is safe and verifiable.
- Never claim rollback succeeded without checking.

For batch copy/move/delete:

- Preserve metadata only where supported.
- Verify copied content before deleting the source during move.
- If destination verification fails, retain the source.
- Use recycle bin where supported.
- Report skipped/failed/completed items.
- Do not retry destructive actions blindly.

## 8. Metadata and media inspector

Use real parsers and platform APIs. Display only available values.

Common metadata may include name, user-appropriate URI/path, MIME type, extension, size, created/modified timestamps when actually exposed, provider/volume, read/write capability, and local/removable/remote identity. Do not invent physical paths or creation dates for content URIs.

Image metadata may include dimensions, format, orientation, color profile, and EXIF fields. Treat GPS metadata as sensitive. Only offer EXIF removal if a real writer exists. Write to a new temporary/output file, verify metadata removal, and preserve the original until verification succeeds.

Audio/video metadata may include duration, container, codec, dimensions, frame rate, audio channels, sample rate, bitrate, file size, and available thumbnail/cover art. Do not claim transcoding or editing if only metadata extraction is implemented.

All parsers must treat input as untrusted, enforce time/memory/size limits, and handle malformed metadata without crashing. Never automatically open URLs embedded in metadata.

## 9. APK and Android package inspector

### APK parsing

For a selected APK, display only values actually parsed:

- Package ID and label.
- Version name/code.
- Min/target SDK.
- Requested permissions.
- Declared components where supported.
- Supported ABIs.
- File size.
- Split APK status when detectable.
- Signing certificate and signature status only when correctly verified.
- Compatibility warnings based on available device data.

### Signature verification

Certificate extraction is not the same as cryptographic signature verification.

- Use Android PackageManager or a maintained, correctly implemented APK signature verification library.
- State exactly which signature schemes (v1/v2/v3/v4) are verified.
- Unsupported schemes must be reported as unknown/unverified, never valid.
- Do not call an APK safe because it is signed.
- Do not infer publisher identity from certificate display name alone.
- Compare against a trusted publisher certificate only when the trusted reference is actually configured.

### Installation and installed apps

- Use Android PackageInstaller/system installer flows and user confirmation.
- Never bypass platform security or silently install/uninstall.
- Confirm installation result with PackageManager.
- Handle split APKs and incompatibility.
- Respect package visibility and declare only necessary `<queries>`.
- List only packages the app is allowed to discover.
- Distinguish launchable packages from packages without launcher activities.
- Avoid collecting installed-app inventories for analytics.

## 10. DEX, binary, and file-format inspection

### DEX inspector

A basic DEX header inspector may show magic/version, header size, endianness, file size, declared section sizes/offsets, and structural validation.

Validate every offset/count against file bounds before reading. Do not describe header inspection as decompilation or source reconstruction. If full parsing/decompilation is absent, state so explicitly.

### Hex/binary viewer

- Bounded hex reads and offset navigation.
- Printable text interpretation only as a convenience.
- Safe search for byte patterns/text.
- Maximum visible range and bounded memory.
- Never execute inspected content.

### Format identification

- Use magic bytes/signatures where possible.
- Compare extension, MIME type, and detected format.
- Report mismatches; do not automatically rename.
- Handle truncated, malformed, and polyglot files conservatively.
- A recognized signature does not prove safety.

## 11. Device and system information

Use supported Android APIs and display only relevant, privacy-conscious information:

- Android version/API level.
- Manufacturer/model.
- App version/build.
- CPU ABIs.
- Available memory only where exposed and correctly labelled.
- Accessible storage volumes.
- App-specific storage usage where available.
- Permission status.
- Network connectivity type/state where available.

Do not collect serial numbers, IMEI, advertising IDs, persistent hardware identifiers, contacts, phone data, or location for unrelated diagnostics. Do not transmit device information unless a separately authorized feature requires it and the user is informed. Clearly distinguish app-process metrics from whole-device metrics.

## 12. Network and LAN diagnostics

Build on existing LAN sharing and cloud provider architecture. Do not create a second insecure network server.

- Report connectivity state and type using Android APIs.
- Do not expose nearby network names or scan networks without an explicit, justified feature and required permissions.
- Test configured endpoints only when the user invokes a diagnostic.
- Show LAN server state, bound interface/address, sharing scope, and active sessions only when genuinely available.
- Do not expose tokens in UI, logs, QR payloads, or exports.
- Diagnostics must not start a server unexpectedly.
- Test provider authentication using non-destructive reads only.
- Distinguish 401, 403, 429, 5xx, timeout, TLS, malformed response, and connectivity failures.
- Redact credentials, cookies, authorization headers, and signed URLs.
- A failed or incomplete listing must not be treated as a successful empty folder.
- Never test by uploading, overwriting, or deleting user files.

## 13. File safety checks — no fake antivirus

Implement accurately named risk checks such as:

- Extension/MIME/magic-byte mismatch.
- Suspicious double extensions.
- Executable/installable file types.
- Archive traversal indicators.
- Excessive archive expansion ratios and entry counts.
- Malformed metadata/parser failures.
- Unexpected declared sizes.
- Embedded active content/links where supported.

These are indicators, not proof of malware.

Do not show “virus-free”, “100% safe”, or antivirus claims without a real maintained scanning engine and current signatures. If no malware engine exists, use a truthful name such as **File Safety Check**. Never upload private files to external scanning services without explicit informed consent. Never execute inspected files.

## 14. Backup verification and recovery

Integrate with Part 3 backup/restore. Do not invent a second incompatible backup format.

- Validate manifest structure and schema/version.
- Verify expected files and checksums.
- Detect missing, truncated, changed, unreadable, and unsupported content.
- Never call a backup valid if required content could not be checked.
- Before restore, preview destination, creates/replacements/skips/conflicts, estimated space, permissions, and destructive changes.
- Reject traversal paths.
- Require confirmation before overwrite.
- Restore to staging where possible.
- Verify restored content before replacing existing files.
- Preserve originals until replacements are verified.
- Maintain recovery state for interrupted restore.
- Never delete the only valid copy during failed restore.

## 15. Cross-tool integration and indexing

Integrate with the existing file browser, search, and Parts 2–4 services:

- Search results can open the appropriate inspector, viewer, comparator, or checksum tool.
- Storage analyzer results navigate to source folders.
- Duplicate groups open comparison and safe cleanup.
- APK results open package details.
- Archive inspection reuses Part 4 preview and extraction safeguards.
- Batch actions reuse Part 2 operation services.
- Cloud items appear only in tools supporting remote streams and provider permissions.
- Never silently download cloud files; explain local-copy requirements and check space.
- Preserve source provider identity and URI.
- Invalidate indexes after rename, move, delete, restore, or content modification.
- Do not present stale cached metadata as current.

## 16. UX requirements

Use the existing Manager design system; do not redesign unrelated screens.

Every tool must have a clear purpose, supported input types, permission/configuration explanation, truthful loading/progress, empty/partial/error states, actionable recovery guidance, cancellation where applicable, result summary, accessible labels, usable touch targets, and destructive confirmation.

No fake sample output in production, dead buttons, misleading switches, or success messages for skipped work.

## 17. Security, privacy, and reliability

- Request only permissions required for the chosen operation.
- Prefer SAF over broad storage permissions where appropriate.
- Revalidate persisted URI grants before each operation.
- Protect sensitive caches and temporary files.
- Clean temporary data after success, failure, and cancellation.
- Keep filenames, paths, hashes, EXIF GPS, device details, and file contents out of telemetry unless explicitly necessary and consented.
- Redact tokens, passwords, cookies, signed URLs, and authorization headers.
- Validate all native bridge/IPC inputs.
- Keep WebView bridge methods restricted to trusted origins and independently validate each operation.
- Use maintained parser dependencies.
- Bound memory, concurrency, parser time, and temporary disk usage.
- Handle low storage/memory, process death, permission revocation, removable-volume disconnection, and network changes.
- Keep UI thread free of traversal and heavy parsing.

## 18. Required automated tests

Add deterministic tests for every implemented tool. At minimum:

**Storage analyzer:** category totals, no double counting, inaccessible folders, partial scans, large directories, cancellation, cache invalidation.

**Duplicate finder:** exact duplicates, same-size different content, zero-byte files, large streaming hashes, read/permission failures, mutation during scan, cancellation, safe cleanup, reclaimable-size calculation.

**Comparison:** binary equality/difference, text diff, BOM, line endings, large-file limits, malformed text, incomplete reads.

**Checksums:** known vectors, invalid expected hash, batch cancellation, malformed/traversal manifest, unreadable file is not verified.

**Batch operations:** collision detection, invalid names, case-insensitive collisions, numbering/padding, partial failure, recovery, cancellation, no overwrite, copy verification before source deletion.

**Metadata:** valid/malformed/truncated files, parser limits, EXIF sanitization verification where supported.

**APK/DEX/binary:** valid/invalid APK, unsupported signature scheme unknown, signature test vectors, DEX bounds validation, malformed offsets/counts, bounded hex reads.

**Network:** authenticated endpoint success, 401/403/429/5xx, timeout/TLS failure, token redaction, no destructive diagnostic requests.

**Backup:** valid/malformed manifest, missing/changed/truncated files, unsupported schema, interrupted restore recovery, no deletion of only valid copy.

**Registry/UI:** every visible tool has handler or unavailable state, unique IDs, truthful status, no fake success, permission denial, cancellation, destructive confirmation.

Do not make normal CI depend on live cloud credentials or external network services. Mock transport boundaries, not the business logic. Identify real-device tests separately.

## 19. Android device verification

Provide a repeatable device checklist for behavior not provable in CI. Where available, test supported Android versions, Android 13+ media permissions, Android 14+ selected media access, internal storage, SD, USB OTG, large files, permission revocation, process death, low storage, network changes, package visibility, APK install confirmation, and OEM document providers.

Do not report emulator or physical-device tests as passed unless actually performed. Separate CI, emulator, and physical-device evidence.

## 20. Documentation and implementation report

Update relevant documentation based on evidence, including as applicable:

- `IMPLEMENTATION_STATUS.md`
- `TOOL_IMPLEMENTATION_STATUS.md`
- `KNOWN_LIMITATIONS.md`
- `MISSING_FEATURES.md`
- `TEST_REPORT.md`
- `BUG_AND_SECURITY_AUDIT.md`
- Tool-specific documentation/help.

Do not merely replace version strings or mark everything complete. Preserve useful history.

For each tool, document implementation, important files, supported platforms/formats, permissions, limitations, tests, exact commands/results, and whether verification was CI, emulator, or physical device. Registry status must match evidence.

## 21. Definition of done

Part 5 is complete only when:

1. Every in-scope tool has been compared against current code.
2. Missing/broken functionality has been implemented, not just planned.
3. Every visible action has a real handler or honest unavailable state.
4. Storage analysis uses real accessible data and reports coverage.
5. Duplicate detection confirms content equality.
6. Comparison and checksums are safe for large files.
7. Batch operations preview changes and prevent silent overwrites.
8. Metadata/APK/DEX inspection accurately states verification limits.
9. Device/network diagnostics use actual platform/provider data.
10. Security heuristics are not misrepresented as antivirus.
11. Backup verification and restore preview are safe.
12. Tests cover normal, failure, malformed input, permissions, cancellation, and recovery.
13. Type checks, lint, tests, production build, Android sync/build, and available native tests pass—or pre-existing unrelated failures are evidenced.
14. Documentation and registry statuses match actual implementation.
15. No deployment, public release, or Part 6 work has occurred.

## 22. Required final Codex report

Return an evidence-based report with:

1. Repository baseline: branch, starting commit, working-tree state.
2. Implemented: each tool and real workflow completed.
3. Files changed: source, native, tests, documentation.
4. Tests executed: exact commands and pass/fail counts.
5. Android verification: CI, emulator, physical device separately.
6. Tool registry status counts.
7. Known limitations and blockers.
8. Security/privacy safeguards and tests.
9. Part 5 completion matrix: requirement, status, evidence.
10. Part 6 handoff: remaining work only.

Do not claim completion from code generation alone. Do not hide failed tests. Do not claim physical-device verification unless actually performed.

---

## FINAL EXECUTION INSTRUCTION

Inspect the latest repository state, compare it against this complete specification, and then implement the missing and broken Part 5 functionality directly in dependency order. Keep moving through implementation and verification; do not stop after an audit or plan. Make safe engineering decisions without asking the user to approve ordinary changes. Preserve working features and report genuine blockers.

**Complete Part 5 only. Do not start Part 6. Do not deploy the backend. Do not publish a release or public APK.**
