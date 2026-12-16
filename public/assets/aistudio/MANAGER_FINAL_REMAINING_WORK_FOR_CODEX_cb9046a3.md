# MANAGER — FINAL REMAINING WORK
## Consolidated implementation, completion, security, release-correction and device-verification specification for Codex

**Repository:** `Shubham312600/Manager`  
**Audited baseline:** `main` — `v2.9.2`, versionCode `27`  
**Baseline commit:** `8baad33b736e2989c2c7f375575cdea6d3e73d5b`  
**Purpose:** Complete only genuinely unfinished, partially supported, incorrectly released, or not-yet-verified work. Do not rebuild already-working features.

> **Important baseline note:** These findings reflect the repository evidence inspected for this audit. Codex MUST fetch the latest `main` branch and verify the current release, commit, files, workflows, tests, and status documents before making changes. If the repository has advanced, use the newer state as the baseline. Do not assume these findings are still current without rechecking them.

---

# 1. Mission — implementation, not another planning exercise

You are the senior Android, Capacitor, React, TypeScript, native Android, security, cloud, DevOps, and QA engineer responsible for completing the remaining work in the existing Manager application.

Your task is to:

1. Inspect the latest repository and compare it with this document.
2. Identify which listed items are already fully implemented and verified in the latest code.
3. Implement the genuinely missing or incomplete items directly.
4. Correct release workflow behavior.
5. Add regression and integration tests.
6. Run all applicable builds and tests.
7. Produce an evidence-based completion report and an actionable list of anything that truly requires a physical device, account, provider credentials, or unavailable hardware.

**Do not stop after creating a plan, audit, checklist, or report. Make code changes and verify them.**

## Non-negotiable rules

- Do not recreate or rewrite features already working correctly.
- Do not remove existing functionality to make implementation easier.
- Do not add fake buttons, placeholder screens, mock results, simulated progress, or fake provider responses to production flows.
- Do not mark a feature complete just because a tool registry says `implemented`.
- Do not claim real-device testing from CI or JVM tests.
- Do not claim a provider works unless its real request/response, authentication, error handling, and transfer behavior are implemented and tested.
- Preserve existing user data, settings, permissions, vault data, sync history, and operation records.
- Never silently overwrite or delete user files.
- Never put secrets, provider tokens, OAuth client secrets, signing credentials, or private keys in the frontend or APK.
- Do not deploy the backend.
- Do not publish a stable release, upload a public production APK, create a production tag, or distribute an APK.
- Do not push or force-push.
- Do not commit unless explicitly authorized.
- Make normal engineering decisions without repeatedly asking the user to approve ordinary code edits.
- If a requirement is blocked by missing credentials or physical hardware, finish the code and automated tests that can be completed, then document the exact external verification needed.

# 2. Mandatory latest-state inspection

Before editing, fetch the latest repository state.

Record:

- Current branch and full commit SHA.
- Working tree state if available.
- Latest app version and Android versionCode.
- Latest stable and prerelease/debug releases and their asset names.
- Latest CI runs and job results.
- Current package scripts and lockfile.
- Current implementation status, tool status, known limitations, security audit, and test report.
- Current code for each item in Sections 3–10.

Relevant locations previously identified include:

- `src/lib/toolsRegistry.ts`
- `src/lib/standaloneCloudEngine.ts`
- `src/lib/standaloneToolsEngine.ts`
- `src/lib/storagePermissionManager.ts`
- `android/app/src/main/java/com/nexus/filemanager/MainActivity.java`
- `android/app/src/main/java/com/nexus/filemanager/BackgroundSyncWorker.java`
- `android/app/src/main/java/com/nexus/filemanager/LanShareServer.java`
- `android/app/src/main/java/com/nexus/filemanager/SafStorageManager.java`
- `android/app/src/main/java/com/nexus/filemanager/OriginValidator.java`
- `.github/workflows/android-apk-release.yml`
- `.github/workflows/android-debug-prerelease.yml`
- CI workflows under `.github/workflows/`
- `IMPLEMENTATION_STATUS.md`
- `TOOL_IMPLEMENTATION_STATUS.md`
- `KNOWN_LIMITATIONS.md`
- `MISSING_FEATURES.md`
- `TEST_REPORT.md`
- `BUG_AND_SECURITY_AUDIT.md`
- `README.md` and changelog.

These are investigation targets. Paths may have changed; locate the current implementation if necessary.

Create a requirement-to-code matrix with these statuses:

- `Already implemented and verified`
- `Implemented in this task`
- `Partially implemented`
- `Requires physical-device verification`
- `Requires external account/credentials`
- `Unsupported with reason`

Only change a feature when the latest source confirms work is needed.

# 3. Fix debug-versus-production release publishing

## 3.1 Audited problem to recheck

The audited `v2.9.2` release used:

- Tag: `debug-v2.9.2`
- APK asset: `zmanager-2.9.2-debug.apk`
- Debug signing
- GitHub release setting `prerelease: false`
- GitHub release setting `make_latest: true`

This can cause a debug APK to appear as the latest non-prerelease release. Recheck the current workflow and release metadata before editing.

## 3.2 Required behavior

Separate these channels:

**Debug/preview channel**
- Debug APKs are allowed only as development/preview artifacts.
- Release must be explicitly marked as a prerelease.
- It must never be designated as GitHub's latest stable release.
- Asset filename must clearly include `debug` or `preview`.
- Release title and notes must clearly say it is not a production/stable build.
- It must not replace or modify stable release assets.

**Production/stable channel**
- Production build variant only.
- Production signing configuration is mandatory.
- Missing signing credentials must fail closed.
- No silent fallback to debug signing.
- Verify package/application ID.
- Verify version name and versionCode.
- Verify APK signing certificate SHA-256 against the configured expected certificate.
- Reject debug certificates, unsigned APKs, mismatched certificates, wrong package IDs, and invalid version metadata.
- Generate SHA-256 checksum and attach it with the APK.
- Use an explicit stable release tag policy.
- Only the production workflow may mark a release as latest stable.

## 3.3 Workflow protections

- Ensure the debug workflow cannot create a non-prerelease release.
- Ensure the debug workflow cannot set `make_latest: true`.
- Ensure production workflow cannot publish a debug variant.
- Restrict workflow permissions to the minimum required.
- Do not expose signing secrets in logs.
- Avoid ambiguous triggers that allow the wrong workflow to publish the wrong channel.
- Add automated/static tests for release metadata and variant selection where feasible.
- Add a safe dry-run validation that never creates a release or uploads an APK.

## 3.4 Acceptance criteria

- A debug workflow run creates only a clearly labelled prerelease or CI artifact.
- A debug release cannot become the latest stable release.
- Stable publishing fails when production signing secrets are missing.
- Stable publishing rejects a debug-signed APK.
- Certificate mismatch causes failure.
- Package/version mismatch causes failure.
- Checksum is generated and verified.
- No release is actually published during this task.

# 4. Finish partially supported tools

The previous tool-status document described 79 registered tools: 72 marked implemented, 6 partially supported, and 1 requiring Android device testing. Recalculate from the current registry and source. Do not blindly preserve these counts.

## 4.1 APK signature verification

Previously identified limitation: APK inspection existed, but complete cryptographic verification of APK Signature Schemes v2/v3/v4 had not been established.

Implement:

- Correct certificate extraction.
- Cryptographic verification using a maintained Android-compatible verifier or reliable platform tooling.
- Verification of supported APK signature schemes.
- Correct handling of multiple signers and signer rotation where supported.
- Verification of APK integrity and signed content.
- Clear distinction between signature present, certificate extracted, cryptographic signature verified, signature invalid, scheme unsupported, and verification unavailable.
- Do not describe certificate extraction alone as signature verification.
- Do not trust filename or displayed certificate subject as proof of integrity.
- Add known-good, tampered, unsigned, malformed, and unsupported-scheme test fixtures.
- Never execute inspected APK files.

If a scheme cannot be verified by the chosen library/platform, report it as unsupported instead of returning a false pass.

## 4.2 DEX Inspector and decompilation

Previously identified limitation: DEX header and count inspection existed, but full decompilation did not.

Implement a genuine DEX analysis workflow:

- Validate DEX magic, version, file size, header offsets, map list, and section boundaries.
- Detect malformed or truncated files safely.
- Parse strings, types, prototypes, fields, methods, classes, and code items.
- Provide class/method navigation and cross-reference information where supported.
- Add Smali disassembly or integrate a maintained compatible engine if feasible.
- If Java-like decompilation is offered, use a real decompiler and clearly identify approximate/reconstructed output.
- Do not label header inspection as decompilation.
- Bound CPU, memory, recursion, and file size.
- Treat DEX input as untrusted.
- Add valid, malformed, truncated, oversized, and adversarial fixtures.

If a full decompiler is not viable in the current app architecture, complete the safe structural inspector and expose decompilation as unsupported rather than faking it.

## 4.3 Extended archive support: RAR/RAR5

Previously identified limitation: RAR/RAR5 was not supported.

- Investigate maintained libraries and Android compatibility.
- Review licensing and redistribution restrictions before bundling any engine.
- Support listing, metadata, extraction, and password-protected archives only to the extent the selected engine genuinely supports them.
- If creation is unsupported, label it accurately.
- Preserve Unicode names and timestamps where supported.
- Protect against traversal, absolute paths, symlink escape, archive bombs, excessive nesting, and resource exhaustion.
- Never extract outside the user-selected destination.
- Do not delete an archive after a partial extraction.
- Add encrypted, corrupt, multi-volume, malformed, and traversal test archives.
- If licensing prevents bundling, document the limitation and do not bypass it.

## 4.4 Video Inspector and transcoding

Previously identified limitation: metadata and thumbnail support existed, but general video re-encoding was not implemented.

- Probe media metadata using a maintained compatible engine or Android media APIs.
- Support genuine conversion/transcoding only for formats/codecs verified on the target platform.
- Provide input/output format validation.
- Show output settings only when meaningful and honored by the encoder.
- Support cancellation and cleanup.
- Stream or process media without loading entire files into memory.
- Preserve source until output has been verified.
- Handle unsupported codecs, DRM content, invalid files, and insufficient storage.
- Do not claim general conversion if only metadata extraction is available.
- Review FFmpeg/library licensing and distribution obligations before adding dependencies.
- Add short sample media fixtures and codec capability tests.

## 4.5 Audio Inspector and transcoding

Previously identified limitation: metadata and limited WAV editing existed, but general MP3/AAC/Opus transcoding was not implemented.

- Implement real codec-backed conversion only where supported.
- Validate input and output codec/container combinations.
- Provide bitrate/sample-rate/channel controls only when honored by the encoder.
- Support trim/export only when the resulting audio is genuinely encoded and verified.
- Preserve source until output validation succeeds.
- Support cancellation, progress, and temporary-file cleanup.
- Handle malformed files, unsupported codecs, and storage limits.
- Review codec/library licensing.
- Do not label metadata extraction or WAV-only operations as general audio transcoding.

## 4.6 Network protocols: SMB, FTP, FTPS

Previously identified limitation: SFTP and WebDAV implementations existed, but SMB, FTP and FTPS drivers were missing or incomplete.

**SMB**
- Use a maintained Android-compatible SMB2/SMB3 implementation.
- Prefer SMB2/SMB3; do not silently downgrade to insecure SMB1.
- Support authentication, directory listing, read/write, rename, delete and metadata only where implemented.
- Handle server security, timeouts, disconnects, share permissions and file-size limits.

**FTP**
- Clearly explain that standard FTP is unencrypted.
- Require explicit user acknowledgement before using plain FTP.
- Do not send credentials over an untrusted network without warning.
- Support passive mode and safe connection timeouts.
- Do not claim secure transport.

**FTPS**
- Implement explicit or implicit FTPS only if the selected library supports it.
- Validate certificates and hostnames.
- Never trust all certificates or bypass TLS validation.
- Handle secure data-channel configuration correctly.

**Common protocol requirements**
- Secure credential storage.
- Never log passwords or tokens.
- Bounded retries and cancellation.
- Streaming large files.
- Destination verification.
- Never delete source before verified transfer completion.
- Local mock-server integration tests and failure fixtures.
- Unsupported protocol choices must not appear as working.

# 5. Complete missing cloud-provider integrations

The audited provider set included Google Drive, WebDAV and SFTP. Recheck current source before implementing remaining providers.

## 5.1 OneDrive

Implement a genuine Microsoft Graph provider:

- OAuth Authorization Code with PKCE.
- State and redirect validation.
- Secure token storage and refresh.
- Account and drive selection.
- File/folder listing with pagination.
- Download and upload with supported large-file upload sessions.
- Rename, move, copy and delete where API permissions permit.
- Conflict handling and version/ETag awareness.
- Rate-limit handling and Retry-After.
- Revocation, sign-out and expired-token handling.
- Accurate provider capability reporting.

Do not embed a client secret in the APK.

## 5.2 Dropbox

Implement a genuine Dropbox API provider:

- OAuth PKCE.
- Secure token storage and refresh where supported.
- File listing and pagination.
- Download and upload, including supported large-file sessions.
- Rename, move, copy and delete.
- Revision metadata and conflict handling.
- Rate limits and retry behavior.
- Account switching and disconnect.

Do not simulate cloud records.

## 5.3 S3-compatible object storage

Implement only with a maintained compatible SDK:

- Configurable endpoint, region, bucket and prefix.
- Secure credential storage.
- Least-privilege credential guidance.
- List objects with pagination.
- Upload/download and multipart operations where supported.
- Delete/copy semantics documented correctly.
- ETag/checksum behavior must not be assumed to be a content hash for multipart uploads.
- TLS certificate validation.
- Endpoint and bucket validation.
- Avoid exposing credentials in logs or URLs.
- Support cancellation and transfer verification.

## 5.4 Unified provider architecture

- Keep provider implementations behind a shared typed interface.
- Expose actual capabilities per provider.
- Do not display unsupported operations as enabled.
- Keep OAuth and provider tokens isolated by account/provider.
- Avoid silently switching accounts.
- Make error categories actionable.
- Support account disconnect and credential revocation/cleanup.
- Add deterministic tests and documented manual credential tests.

If credentials or developer-console setup are unavailable, complete implementation and tests with safe local fixtures, then mark live-account verification as required. Do not claim a live provider integration has been tested.

# 6. Expand persistent background synchronization

The audited `BackgroundSyncWorker.java` accepted `cloud_webdav` and `local_index`, and rejected other provider IDs. SAF tree URI handling and streaming code had been added, but full provider coverage and lifecycle verification remained incomplete.

Recheck the latest implementation.

Implement:

- A provider adapter contract shared with foreground transfer logic.
- Background support only for providers whose adapters are genuinely safe for worker execution.
- SAF `content://` URI support without converting arbitrary content URIs into filesystem paths.
- Persisted permission validation before and during work.
- Unique work scheduling and deduplication.
- Persistent operation journal and resumable state.
- Process-death and device-restart recovery.
- Cancellation and stop-signal handling.
- Network/battery constraints.
- Retry only transient errors.
- No infinite retry for invalid credentials, unsupported operations or permission denial.
- Accurate progress and notifications.
- Source/destination identity revalidation before resume.
- Integrity verification before marking success.
- Cleanup of partial output without destroying the only valid source.

A provider must not appear as background-sync capable until the native worker and adapter actually support it.

Add tests for each supported target, unsupported target, permission revocation, app process death, duplicate schedule, retry, cancellation, partial transfer, and verified completion.

# 7. Physical Android device verification

This section is mandatory. CI and JVM tests cannot replace real Android testing.

Do not claim physical-device verification unless a real device was connected and the test was actually performed.

## 7.1 Test matrix

Record exact device model, Android version, app build/version, date, and result.

**Storage and SAF**
- First-run permission selection.
- Internal shared storage and Android media access.
- User-selected arbitrary folder.
- Persisted folder access after app restart.
- Revoked grant behavior.
- Renamed/moved folder behavior.
- SD card and USB OTG.
- Read-only storage.
- Storage removal during copy/move.
- Insufficient storage.
- Large file transfer.

**File operations**
- Copy, move, rename and delete.
- Collision prompts.
- Cancel midway.
- Process termination during operation.
- Destination verification.
- Recycle-bin delete and restore.
- Cross-volume move.
- Refresh search, recents, favorites and storage analysis.

**Secure Vault**
- Create vault, lock and unlock.
- Wrong credential.
- Biometric success/failure/cancel.
- App restart and device restart.
- Keystore invalidation handling.
- Low storage during lock/unlock.
- Interrupted operation recovery.
- Corrupted encrypted data.

**LAN sharing**
- Android-to-Android download.
- Android-to-desktop download.
- Upload if enabled.
- Invalid/expired token.
- Stop sharing.
- Wi-Fi change/disconnect.
- Large file, name collision and concurrent clients.
- Verify server is no longer reachable after stop/expiry.

**Background work**
- Schedule on Wi-Fi and mobile data if permitted.
- Switch network.
- Enable battery saver.
- Test process death/restart where Android permits.
- Restart device.
- Revoke storage permission during queued work.
- Cancel work.
- Verify notification and final state.

**Documents and archives**
- Open real DOCX/XLSX/PPTX/PDF files.
- Open corrupt and password-protected files.
- Save edited files and reopen them in another app.
- Extract archives with Unicode paths.
- Test traversal and archive-bomb fixtures in a safe test environment.
- Verify output and source preservation.

**Installed-app and Open With**
- Discover installed apps subject to Android package visibility.
- Open PDF with a selected app.
- Open DOCX with a different selected app.
- Set and change default preferences.
- Remove/uninstall a selected handler.
- Recover when the selected app is unavailable.

## 7.2 Device test evidence

Create a device-test report with:

- Device manufacturer/model.
- Android version and API level.
- App version/versionCode and APK SHA-256.
- Test case ID.
- Exact steps.
- Expected result.
- Actual result.
- Pass/fail/not tested.
- Relevant redacted logs or screenshots if available.
- Defect reference and reproduction steps.

If no physical device is available, create the test plan and automated coverage now, and mark hardware-dependent tests `NOT TESTED — physical device required`.

# 8. PDF OCR and other explicitly optional gaps

Do not expand scope with unrelated redesigns. Address these only after critical sections above.

## PDF OCR

- Add OCR for scanned/image-only PDF pages using a maintained on-device or appropriately licensed engine.
- Detect absence of a text layer.
- Support page selection and cancellation.
- Keep processing on background threads.
- Do not upload document content without explicit consent.
- Preserve original PDF.
- Provide searchable output only if genuinely generated.
- Handle language packs and offline availability accurately.
- If OCR engine or language data is unavailable, expose a clear limitation.

## File version history

- Preserve documented local snapshot limits unless safely improved.
- Do not imply provider-native revision history is supported.
- If expanding history, use content hashes and storage quotas.
- Protect against snapshot recursion and duplicate storage.
- Restore through staging and verification.
- Never silently replace a newer file.

## Secure deletion

- Keep the limitation explicit: modern flash storage and Android filesystems do not guarantee physical erasure through ordinary overwrite passes.
- Do not market multi-pass overwrite as guaranteed secure erasure.
- If offering best-effort cleanup, explain exactly what it does and does not guarantee.

# 9. Release documentation and version status

Update technical status documents only after code and tests are checked.

Update relevant files:

- `IMPLEMENTATION_STATUS.md`
- `TOOL_IMPLEMENTATION_STATUS.md`
- `KNOWN_LIMITATIONS.md`
- `MISSING_FEATURES.md`
- `TEST_REPORT.md`
- `BUG_AND_SECURITY_AUDIT.md`
- `README.md`
- Changelog and release/setup documentation.

Requirements:

- Use actual current app version and versionCode.
- Do not merely replace version numbers.
- Preserve historical audit records where useful.
- Separate fully implemented, partially supported, device-test-required, credentials-required, and unsupported.
- Tool registry status must reflect real capability, not the presence of a UI entry.
- Include exact tests and evidence for status changes.
- Correct mismatch between release workflow behavior and documentation.
- Document debug versus production APK distribution clearly.

# 10. CI and automated verification

Run actual repository scripts and workflows. Discover command names from `package.json`, Gradle, and workflow files.

At minimum, run applicable:

1. Lockfile consistency/dependency installation.
2. Lint and formatting.
3. TypeScript checks.
4. Unit tests.
5. Integration tests.
6. Tool registry tests.
7. APK signature tests.
8. DEX parser/decompiler tests.
9. Archive safety tests.
10. Cloud provider tests.
11. Background worker tests.
12. Native Android JVM tests.
13. Android lint/static analysis.
14. Production frontend build.
15. Capacitor Android sync.
16. Debug APK compile for CI verification only.
17. Dependency/security audit.
18. Release workflow dry-run/static validation without publishing.

Ensure CI fails on real errors, does not hide exit codes, does not mark skipped tests as passed, uses least-privilege permissions, does not expose secrets, separates debug artifacts from production release, and does not publish or deploy.

# 11. Definition of done

This work is complete only when:

1. Latest repository state was inspected.
2. Every audit finding was rechecked against current code.
3. Debug and production release channels are correctly separated.
4. Debug releases cannot be marked latest stable.
5. Stable release requires valid production signing and certificate verification.
6. APK signature verification accurately verifies supported schemes.
7. DEX inspector accurately distinguishes structural analysis from decompilation.
8. RAR/RAR5 is implemented safely or explicitly remains unsupported for a documented licensing/technical reason.
9. Audio/video transcoding is genuinely implemented for documented formats or accurately marked unsupported.
10. SMB/FTP/FTPS support is genuinely implemented or accurately marked unsupported.
11. OneDrive, Dropbox and S3 integrations are implemented with real provider APIs or clearly marked as requiring external configuration/testing.
12. Background sync advertises only genuinely supported providers.
13. Physical-device tests are performed where hardware is available; otherwise clearly marked not tested.
14. PDF OCR and other optional gaps are accurately reported.
15. Documentation matches current code and evidence.
16. All applicable automated tests/builds are run and results recorded.
17. No backend deployment, production release, public APK distribution, push, force-push, or unauthorized commit occurs.

# 12. Required final Codex report

Return a concise but complete report with these headings:

1. **Latest repository baseline** — branch, full commit SHA, version and versionCode.
2. **Already complete — left unchanged** — features inspected and not unnecessarily rebuilt.
3. **Release workflow correction** — exact behavior before/after and tests; confirm no release published.
4. **APK signature verification** — schemes supported and tests.
5. **DEX inspector/decompilation** — actual capabilities and limitations.
6. **RAR/RAR5** — implementation and licensing decision.
7. **Audio/video** — codecs and operations genuinely supported.
8. **SMB/FTP/FTPS** — supported operations and security.
9. **OneDrive/Dropbox/S3** — implemented providers, API setup and live-test status.
10. **Background sync** — providers and destinations genuinely supported.
11. **Physical-device verification** — device details and test matrix; clearly identify not-tested cases.
12. **PDF OCR and optional items** — status and remaining limitations.
13. **Files changed** — source, native, tests, workflows and docs.
14. **Exact commands and test results** — counts, failures and skipped tests.
15. **Remaining blockers** — credentials, hardware, licensing, or technical limits.
16. **Final feature status matrix** — complete, partial, device-test-required, credentials-required, unsupported.
17. **Final repository state** — branch, commit, uncommitted changes; explicitly confirm no push, deployment, or release.

Do not report a percentage of completion unless it is calculated from a defined and verified feature checklist. Do not claim the application is production-ready while critical device tests or security work remain unresolved.

---

# FINAL EXECUTION INSTRUCTION

Fetch the latest `main` branch. Reconcile this specification with the current source. Skip everything already implemented and verified. Implement the remaining work directly, starting with release-channel correction and security-sensitive functionality, then finish the incomplete tools, cloud providers, background sync, device-test preparation, and documentation.

**Do not waste time rewriting completed features. Do not stop at planning. Make code changes, run tests, and report evidence. Do not deploy the backend, publish a release, distribute a public APK, commit, or push.**
