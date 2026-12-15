# MANAGER — PART 6
# SECURITY, INTEGRATION, PERFORMANCE & FINAL VERIFICATION
## Final implementation specification for Codex

**Repository:** `Shubham312600/Manager`  
**Product:** Manager — Android file manager  
**Part:** 6 of 6 — Final part  
**Scope:** Security hardening, cross-feature integration, reliability, performance, CI, documentation, release readiness, and final evidence-based verification.

---

# 1. Mission and execution rules

You are the senior Android, Capacitor, React, TypeScript, backend, application-security, DevOps, and QA engineer responsible for completing the final part of the existing Manager application.

Your mission is to inspect the latest repository state and finish the remaining security, integration, reliability, performance, and verification work across the entire application. This part closes gaps left by Parts 1–5 and by the current repository implementation.

**This is an implementation and verification task, not a planning-only task.** Do not stop after an audit, report, checklist, or proposed architecture. Fix actual defects directly, add regression tests, run the available verification commands, and document evidence.

Before editing:

1. Inspect the latest branch, commit, working tree, tags, release workflows, CI workflows, package scripts, Android project, Capacitor configuration, native bridge, frontend, backend, storage services, cloud providers, tool registry, and tests.
2. Read all current master specifications, implementation status files, known limitations, audit reports, and Parts 1–5 documents available in the repository.
3. Identify what is already implemented and verified. Do not repeat completed work or overwrite newer valid implementation.
4. Compare the current code with the requirements in this document and create a requirement-to-code map.
5. Identify the security and data-loss risks that must be fixed before lower-priority cleanup.
6. Preserve the existing architecture unless a concrete defect requires a targeted architectural correction.

During implementation:

- Make safe engineering decisions without asking the user to approve ordinary code changes.
- Do not replace real functionality with mock data, placeholder screens, simulated progress, or fake success.
- Never weaken security controls to make tests pass.
- Do not silently delete, overwrite, move, or expose user files.
- Use least privilege and explicit user consent for sensitive operations.
- Treat all external input, file content, filenames, metadata, archive entries, provider responses, and deep links as untrusted.
- Do not place secrets, private keys, OAuth client secrets, signing credentials, tokens, or passwords in frontend bundles, APK assets, source control, or logs.
- Do not deploy any backend, publish a GitHub release, upload a public APK, or change production infrastructure.
- Do not start another development part. This is the final part.
- Separate code implementation, automated test evidence, emulator evidence, and physical-device evidence. Never claim a test was run when it was not.

# 2. Priority order

Work in this order. A critical security/data-loss issue takes priority over cosmetic work.

1. WebView and native bridge security.
2. Authentication, authorization, secret handling, and local service exposure.
3. File-operation safety, Secure Vault integrity, and recovery.
4. SAF permissions, storage boundaries, and removable media.
5. Cloud provider and synchronization correctness.
6. LAN sharing security and transfer integrity.
7. Background worker reliability and process-death recovery.
8. Cross-feature integration and state consistency.
9. Performance, memory, and battery optimization.
10. CI, dependency health, documentation, and final release-readiness verification.

Do not leave a known critical security or data-loss defect unresolved merely to finish lower-priority tasks.

# 3. WebView and native bridge security

Inspect `android/app/src/main/java/com/nexus/filemanager/MainActivity.java`, all Capacitor plugins, bridge interfaces, WebView configuration, navigation handlers, and frontend-to-native calls.

## 3.1 Trusted-origin enforcement

- Define the exact trusted application origins, including scheme, host, and port.
- Reject lookalike domains, unexpected ports, untrusted schemes, malformed URLs, and origin-confusion cases.
- Enforce trusted-origin checks at the point of every privileged bridge call, not merely when navigation begins.
- Do not rely on a mutable navigation flag unless it is securely bound to the current committed origin.
- Revalidate origin after redirects and navigation changes.
- Block untrusted pages from accessing privileged native interfaces.
- Do not allow `javascript:`, `file:`, `content:`, arbitrary intent, or unexpected custom schemes to bypass origin checks.
- Handle back navigation, external links, deep links, and redirects safely.
- Do not use broad suffix matching such as `endsWith("trusted.com")` as origin validation.

## 3.2 WebView hardening

Review and set secure WebView defaults appropriate to the app:

- Disable file access and universal file access unless a narrowly scoped feature requires them.
- Disable content access unless needed.
- Restrict mixed content.
- Disable cleartext traffic except for a deliberately configured development-only environment.
- Do not bypass SSL certificate errors.
- Restrict navigation and external intent handling.
- Prevent untrusted content from opening privileged local resources.
- Avoid exposing debugging in production builds.
- Review JavaScript enablement and bridge exposure; enable only what the app requires.
- Ensure file chooser and download flows cannot expose arbitrary local paths.
- Avoid leaking cookies, WebView storage, authorization headers, or user data to untrusted origins.

## 3.3 Native bridge method validation

For every bridge method:

- Validate arguments, types, lengths, URI schemes, file paths, operation names, and requested destinations.
- Enforce authorization and permission checks independently in the native method.
- Do not trust frontend-only validation.
- Restrict file operations to user-granted or app-owned scopes.
- Prevent path traversal, symlink escape, and URI confusion.
- Return structured errors without leaking sensitive internal paths or secrets.
- Apply safe size and time limits.
- Ensure callbacks/promises resolve or reject exactly once.
- Add tests for invalid arguments, untrusted origin, revoked permission, traversal, and unauthorized calls.

# 4. Authentication, authorization, and secrets

Inspect all authentication, OAuth, account, admin, backend, and provider-configuration flows.

## 4.1 Authentication

- Use established, maintained authentication libraries and secure platform flows.
- Use Authorization Code with PKCE for supported native OAuth flows.
- Validate state, redirect URI, issuer, audience, expiry, nonce where applicable, and token signature according to the identity provider's protocol.
- Do not embed client secrets in the APK.
- Do not treat a frontend route guard as server-side authorization.
- Handle sign-out, token expiry, refresh failure, account switching, and revoked credentials.
- Avoid logging tokens or authorization responses.

## 4.2 Authorization

- Enforce roles and ownership on the server for every privileged operation.
- Validate authorization on every request; do not trust a role or owner ID supplied by the client.
- Apply deny-by-default behavior.
- Prevent horizontal and vertical privilege escalation.
- Ensure admin-only provider configuration and operational controls cannot be invoked by ordinary users.
- Verify resource ownership for file, workspace, backup, and account operations.
- Add negative tests for missing, expired, invalid, and insufficiently privileged tokens.

## 4.3 Secret and credential storage

- Store refresh tokens and provider credentials using platform-backed secure storage where appropriate.
- Keep signing keys and server secrets outside the repository and frontend.
- Use environment variables or a managed secret store for server-side secrets.
- Redact tokens, passwords, cookies, signed URLs, private keys, and authorization headers from logs.
- Avoid writing secrets into crash reports, analytics, clipboard, or exported diagnostics.
- Ensure logout and account removal clear credentials and revoke tokens where supported.
- Never include production credentials in sample `.env` files or test fixtures.

## 4.4 Backend exposure

If a backend or local service exists:

- Inspect its bind address, firewall assumptions, authentication, CORS, rate limits, request size limits, and exposed routes.
- Bind development-only services to loopback unless a documented local-network feature requires a different interface.
- Do not expose privileged terminal, arbitrary file read/write, shell execution, or unrestricted workspace operations to unauthenticated clients.
- Do not run untrusted commands in a privileged server process.
- Require server-side authentication and authorization for sensitive endpoints.
- Ensure health endpoints reveal no secrets or sensitive infrastructure details.
- Do not deploy the backend as part of this task.

# 5. Secure Vault and sensitive-file transaction safety

Inspect `src/lib/standaloneToolsEngine.ts`, Secure Vault implementation, encryption service, vault index/database, and all lock/unlock/recovery flows.

Fix transaction ordering and orphaned-file risks.

Required safe lock workflow:

1. Validate source access and destination capacity.
2. Generate or retrieve encryption material using the established secure key-management design.
3. Encrypt to a temporary destination.
4. Flush/close output and verify the encrypted result.
5. Persist the vault metadata/index using a recoverable transaction.
6. Verify the index points to a valid encrypted object.
7. Only then remove or move the original, if the user requested that behavior.
8. Record recovery state and clean temporary data safely.

Required unlock workflow:

- Authenticate/decrypt using secure key handling.
- Write to a temporary destination.
- Verify decrypted output.
- Check destination collision and permission.
- Commit safely without overwriting silently.
- Preserve encrypted original until the restored file is verified and the user-approved action completes.

Additional requirements:

- Use authenticated encryption such as a correctly configured AEAD mode.
- Use a unique nonce/IV per encryption under a key.
- Store no plaintext key in ordinary preferences or logs.
- Use Android Keystore or an appropriate secure key-wrapping approach when supported.
- Handle key loss honestly; do not claim recoverability if it is impossible.
- Validate vault metadata and schema.
- Recover safely from app termination, storage-full conditions, index-write failure, and permission revocation.
- Add tests for corruption, wrong key, tampering, interrupted writes, index failure, duplicate names, and recovery scans.
- Never delete the only valid source copy before encrypted output and metadata are verified.

# 6. SAF, storage permissions, and removable-media correctness

Inspect `src/lib/storagePermissionManager.ts`, `SafStorageManager.java`, MediaStore integration, persisted URI grants, file operation services, and startup recovery.

## 6.1 Persisted grants

- Persist user-selected SAF tree/document URI grants where Android supports them.
- On startup and before each operation, compare expected grants with Android's actual persisted URI permissions.
- Detect revoked, missing, invalid, or stale grants.
- Do not rely solely on in-memory permission history.
- Handle grant replacement, app reinstall, document provider changes, and storage removal.
- Explain how users can reselect a folder when access is revoked.

## 6.2 Android storage behavior

- Respect scoped storage and Android version-specific permission rules.
- Request only required media permissions.
- Use SAF for arbitrary user-selected folders.
- Use MediaStore for supported shared media workflows.
- Avoid broad storage permissions unless the app's declared use case and platform policy genuinely require them.
- Do not assume a filesystem path exists for a content URI.
- Preserve URI identity and provider semantics.

## 6.3 SD card and USB OTG

- Detect mount/unmount and provider disconnection.
- Stop active operations safely when a volume disappears.
- Do not report success for partial writes.
- Avoid caching stale volume paths.
- Verify destination content before deleting a source during move.
- Handle read-only media, insufficient space, unsupported filesystem behavior, and permission loss.
- Test real devices where available and clearly label untested hardware behavior.

# 7. Cloud provider and synchronization correctness

Inspect `src/lib/standaloneCloudEngine.ts`, provider adapters, authentication, transfer queue, sync planner, conflict resolution, and Part 3 implementation.

## 7.1 Provider boundaries

- Ensure each provider uses a common typed interface with explicit capabilities.
- Keep provider credentials isolated and encrypted.
- Apply request timeouts, bounded retries, rate-limit handling, and cancellation.
- Use circuit breakers only where they preserve correct retry semantics.
- Normalize errors without discarding provider-specific diagnostic information needed for recovery.
- Do not fabricate records when a provider fails.
- Do not silently fall back to a different account or provider.

## 7.2 WebDAV correctness — critical

Inspect `webDavPropfind()` and `runSyncPair()`.

- A failed PROPFIND must never be interpreted as an empty directory.
- Only a confirmed resource-not-found response may be treated as missing, and only in the correct operation context.
- 401, 403, 429, 5xx, timeout, TLS failure, invalid XML, truncated response, incomplete pagination, and malformed multistatus responses must abort the affected sync safely.
- Do not delete or overwrite local files after an incomplete remote listing.
- Do not treat a successful empty listing and a failed listing as equivalent.
- Validate `href` values and ensure they remain within the intended WebDAV origin/path.
- Handle URL encoding, collection trailing slash, pagination/limits, and server-specific response behavior safely.
- Test all failure cases with deterministic fixtures.

## 7.3 Sync comparison and conflict safety

- Do not identify unchanged files using only filename and size.
- Use reliable checksums, ETags with documented semantics, version IDs, or other provider-supported validators.
- Treat missing metadata as unknown, not equal.
- Detect conflicts and show the user's available choices.
- Do not silently overwrite newer local or remote content.
- Do not delete source content until the destination upload/download is complete and verified.
- Ensure incomplete scans cannot trigger destructive synchronization.
- Maintain a recoverable sync journal.
- Make retry behavior idempotent where possible.

## 7.4 Transfer integrity

- Stream large files.
- Verify size and content using suitable hashes or provider checksums.
- Resume only when the provider protocol supports safe resume semantics.
- Revalidate source identity before resuming.
- Clean partial files safely.
- Report partial, cancelled, failed, and verified outcomes distinctly.
- Prevent duplicate transfer jobs from causing duplicate destructive actions.

# 8. Background work and WorkManager reliability

Inspect `android/app/src/main/java/com/nexus/filemanager/BackgroundSyncWorker.java`, scheduling code, notification handling, transfer queue, and persistent operation database.

- Ensure workers perform real work and do not return success for unsupported or skipped operations.
- Persist enough state to recover after process death and device restart.
- Use unique work names and appropriate conflict policies.
- Support cancellation and stop signals.
- Report accurate progress and notification state.
- Respect network constraints, battery constraints, and user settings.
- Use bounded retries and backoff for transient failures only.
- Do not retry permanent authorization, validation, or unsupported-operation failures indefinitely.
- Preserve idempotency across retries.
- Verify output before marking work complete.
- Clean temporary data after cancellation/failure.
- Handle app upgrade and worker schema changes.
- Do not claim a transfer is complete merely because it was scheduled.

Known integration gap to inspect: earlier implementation supported only `cloud_webdav` and `local_index`, and WebDAV sync to SAF tree URIs was unsupported. Recheck current HEAD. Implement SAF-compatible operations and additional providers only where the provider adapters and permissions genuinely support them. Otherwise expose a precise limitation; never pretend an unsupported target works.

# 9. LAN sharing security and transfer integrity

Inspect `android/app/src/main/java/com/nexus/filemanager/LanShareServer.java`, frontend start/stop bridge, QR/link generation, upload/download handlers, and session management.

Verify and fix:

- Authentication is mandatory for private sharing sessions.
- Tokens are cryptographically random, scoped, short-lived, and revocable.
- Tokens are not written to logs or diagnostics.
- Token comparison is timing-safe where appropriate.
- Server binds only to the intended network interface/address.
- Server does not expose app-private or arbitrary filesystem paths.
- Every requested path is resolved within the explicitly shared root.
- Path traversal, encoded traversal, symlink escape, and URI confusion are blocked.
- Upload size, request size, concurrency, and time limits are enforced.
- Upload destinations are user-selected and authorized.
- Uploads use temporary files and atomic commit where possible.
- Existing files are not overwritten without explicit policy/confirmation.
- Content is verified before finalization.
- Partial uploads are cleaned safely.
- Send-only, receive-only, and two-way modes behave exactly as their UI labels state.
- Frontend options such as `allowUpload` are passed and enforced correctly in native code.
- Server stops when the user stops sharing, session expires, or app lifecycle requires it.
- No server starts unexpectedly during diagnostics or app launch.
- Errors and active-session counts are truthful.

Test with multiple clients, invalid tokens, expired tokens, large files, interrupted transfers, traversal payloads, name collisions, concurrent uploads, and network changes. Use physical-device tests for real LAN interoperability where available.

# 10. File operations, recycle bin, and data-loss prevention

Audit all copy, move, rename, delete, restore, archive extraction, cloud transfer, and batch operation paths across Parts 2–5.

- Revalidate source and destination immediately before committing.
- Prevent path traversal and symlink escape.
- Detect destination collisions.
- Never overwrite silently.
- Prefer staging/temporary files and atomic rename when supported.
- Verify copied or extracted output before deleting/replacing source data.
- For moves across providers, copy and verify first, then delete source.
- Preserve source if destination verification fails.
- Keep a recoverable journal for multi-step operations.
- Distinguish permanent delete from trash/recycle-bin behavior.
- Do not promise restore when the provider cannot support it.
- Ensure recycle-bin metadata does not point to deleted or reused locations without validation.
- Handle partial failure and cancellation without losing the only valid copy.
- Refresh all relevant indexes, recents, favorites, search, and storage analysis after changes.

# 11. Cross-feature integration and consistency

Run an end-to-end integration audit across the complete application.

Ensure these features share the same underlying services and state:

- File browser and search.
- SAF permissions and removable storage.
- Copy/move/rename/delete and recycle bin.
- Archive viewer/extractor.
- Text editor and viewers.
- Cloud browser, sync, and transfer queue.
- LAN sharing.
- Secure Vault.
- Storage analyzer and duplicate finder.
- Checksums and file comparison.
- APK/DEX/metadata inspectors.
- Backup/restore.
- App associations and “Open With” preferences.
- Background operations and notifications.

Requirements:

- A successful file mutation updates all affected views and indexes.
- A revoked permission is reflected consistently across screens.
- Cloud and local file identities are not confused.
- A content URI is not treated as a normal filesystem path.
- No feature bypasses shared authorization or file-operation safeguards.
- Operation progress and result state are consistent across the screen, notification, and operation history.
- Avoid duplicate event listeners, stale React state, race conditions, and repeated operation submissions.
- Ensure app navigation does not cancel a background task unless the user explicitly cancels it.
- Preserve user preferences and settings across app restarts and upgrades.

# 12. Performance, memory, battery, and scalability

Profile actual application behavior and fix measured bottlenecks.

## 12.1 File and network I/O

- Stream large files instead of reading full content into memory.
- Remove unsafe `arrayBuffer()`/full-buffer patterns where large files can be processed incrementally.
- Review `fs.readFile()` in archive and file-processing paths; use bounded streaming where supported.
- Apply backpressure to uploads/downloads.
- Bound concurrent scans and transfers.
- Avoid unbounded queues and retained file descriptors.
- Close streams and descriptors in all success/failure/cancellation paths.

## 12.2 UI and rendering

- Keep filesystem traversal, hashing, archive parsing, and metadata parsing off the UI thread.
- Virtualize large file lists.
- Avoid repeated full-list re-renders.
- Debounce search input appropriately without delaying explicit user actions.
- Use stable keys and memoization only where beneficial.
- Avoid loading full-resolution images when thumbnails suffice.
- Prevent duplicate requests caused by component lifecycle changes.
- Provide responsive progress updates without excessive rendering.

## 12.3 Battery and background execution

- Avoid continuous polling when event-driven updates are available.
- Respect Android background execution limits.
- Use WorkManager for deferrable persistent work.
- Avoid keeping a foreground service alive without a user-visible ongoing task and valid justification.
- Stop unnecessary network activity when idle.
- Respect metered-network and battery preferences.
- Do not bypass Doze or OEM power management.

## 12.4 Performance evidence

- Add reproducible benchmarks or profiling notes for large directories, large files, hashing, archive listing/extraction, and cloud transfers where practical.
- Record test device/emulator details and dataset size.
- Do not invent performance numbers.
- Set realistic memory and concurrency limits.
- Verify low-memory and low-storage behavior.

# 13. Dependency, build, and supply-chain security

Inspect `package.json`, lockfiles, Gradle files, Android plugins, native dependencies, and CI configuration.

- Identify direct and transitive vulnerabilities.
- Review whether advisories affect production runtime or development tooling.
- Update dependencies in compatible, controlled groups.
- Avoid major framework downgrades or upgrades merely to silence warnings.
- Do not use force-resolution overrides without compatibility evidence.
- Remove abandoned, unused, duplicate, or unnecessary dependencies when safe.
- Verify license compatibility for archive, media, crypto, and parser libraries.
- Pin or constrain dependency versions appropriately.
- Commit the correct lockfile changes.
- Run tests and production builds after updates.
- Add dependency audit checks to CI where reliable.
- Do not suppress genuine high/critical findings without a documented reason and mitigation.
- Never commit secrets or signing material.

If a vulnerability cannot be fixed without a major migration, document the exact affected dependency, reachability, impact, workaround, and migration requirement.

# 14. CI, test automation, and build correctness

Inspect all workflows under `.github/workflows/` and existing scripts.

Create or improve a reliable CI pipeline that runs, as appropriate:

1. Dependency installation using the committed lockfile.
2. Formatting/lint.
3. TypeScript type checking.
4. Unit tests.
5. Integration tests with deterministic local fixtures.
6. Firestore/security rules validation if applicable.
7. Frontend production build.
8. Capacitor Android sync.
9. Android JVM unit tests.
10. Android lint/static checks where configured.
11. Debug APK compilation for CI verification.
12. Dependency/security audit.
13. Artifact upload for CI diagnostics, without treating a debug APK as a production release.

Requirements:

- Fail the workflow on actual test/build failures.
- Avoid commands that hide exit codes.
- Do not report a skipped job as passed.
- Use maintained action/runtime versions and address deprecation warnings where practical.
- Avoid exposing secrets in logs.
- Use least-privilege workflow permissions.
- Pin third-party actions to immutable commit SHAs where practical and maintainable.
- Use concurrency cancellation for superseded CI runs where appropriate.
- Cache dependencies safely without caching secrets.
- Separate pull-request verification from release publication.

# 15. Release workflow and signing safety — critical

Inspect `.github/workflows/android-apk-release.yml`, release/tag triggers, signing configuration, Gradle build types, artifact naming, and release history.

A previous repository audit found that release `v2.5.0` included `zmanager-2.5.0-debug.apk`. Recheck the latest HEAD and release workflow; do not assume this has been corrected.

## 15.1 Strict separation

- Debug APKs may be produced as CI test artifacts.
- Debug APKs must never be attached to a stable/production release.
- Stable release workflow must require production signing configuration.
- If required signing secrets are missing, stable release must fail closed.
- Never fall back silently to debug signing or a debug build variant.
- Verify the generated APK is signed with the expected production certificate before release publication.
- Ensure package ID, version name, and version code are correct.
- Ensure release artifacts are clearly named and checksummed.
- Keep signing keystore and passwords outside source control.
- Do not expose signing secrets in logs or build output.

## 15.2 Release workflow changes in this task

You may implement and test workflow safeguards, but **do not create a tag, publish a release, upload a production APK, or distribute an artifact**. Do not alter existing published release assets unless the user explicitly authorizes that action in a separate request.

Provide a safe dry-run or workflow validation path that does not publish anything.

# 16. Observability, diagnostics, and error handling

- Use structured error types across frontend, native, and backend boundaries.
- Preserve actionable error categories without exposing secrets or internal sensitive paths.
- Do not swallow errors and return empty success values.
- Add diagnostic IDs for multi-step operations where useful.
- Avoid logging file contents, tokens, private URLs, personal metadata, or sensitive device identifiers.
- Ensure user-facing errors explain what happened and what can be done next.
- Provide exportable diagnostics only with user consent and redaction.
- Ensure crash reporting, if present, follows privacy requirements and does not include sensitive file data.

# 17. Data migration and upgrade reliability

Inspect application database schemas, settings, persisted operation records, vault indexes, sync journals, and app upgrade behavior.

- Use versioned migrations.
- Make migrations transactional where supported.
- Preserve user data and settings.
- Handle interrupted migration and retry safely.
- Do not silently reset databases on schema errors.
- Back up critical metadata before destructive migrations where feasible.
- Validate migration results.
- Maintain compatibility with existing user data and older app versions where required.
- Add tests for fresh install, upgrade from supported prior schema, interrupted migration, and corrupt metadata recovery.

# 18. Accessibility, localization, and user-facing quality

- Ensure key actions have accessible labels and state descriptions.
- Support keyboard/switch navigation where relevant.
- Maintain readable contrast and scalable text.
- Keep touch targets usable.
- Avoid relying only on color to convey status.
- Ensure progress, errors, and confirmations are announced accessibly.
- Keep user-facing strings consistent and understandable.
- Do not hard-code technical errors into screens when localization resources exist.
- Verify layouts on narrow screens and larger font settings.
- Avoid unrelated visual redesign.

# 19. Required security and reliability test matrix

Add deterministic tests for the security and integration boundaries changed in this part.

### WebView/native bridge
- Trusted exact origin accepted.
- Lookalike host rejected.
- Wrong scheme/port rejected.
- Redirect to untrusted origin rejected.
- Untrusted page cannot call privileged bridge methods.
- Invalid bridge arguments rejected.
- Traversal and unauthorized URI rejected.
- SSL errors are not bypassed.

### Authentication/authorization
- Missing, expired, invalid, and wrong-audience token rejected.
- Insufficient role rejected server-side.
- Cross-user resource access rejected.
- OAuth state/redirect validation.
- Secret redaction.

### Secure Vault
- Correct key decrypts.
- Wrong key rejected.
- Tampered ciphertext rejected.
- Interrupted encryption recovery.
- Index-write failure preserves original.
- No orphaned encrypted file without recoverable metadata.
- No deletion before verification.

### SAF/storage
- Persisted grant restored after restart.
- Revoked grant detected.
- Invalid URI rejected.
- Removable storage removal during operation.
- No path/URI confusion.
- No success for partial write.

### Cloud/WebDAV
- 401/403/429/5xx/timeout/TLS/malformed XML/truncated response.
- Failed PROPFIND does not become empty directory.
- Incomplete listing cannot trigger delete/overwrite.
- Same-size different content detected.
- Conflict resolution and retry idempotency.
- Source preserved if destination verification fails.

### Background work
- Process death and restart.
- Duplicate scheduling.
- Cancellation.
- Permanent versus transient error retry behavior.
- Unsupported target does not report success.
- Output verification before completion.

### LAN sharing
- Invalid/expired token rejected.
- Token not logged.
- Traversal and symlink escape rejected.
- Upload size/concurrency limits.
- Interrupted upload cleanup.
- Collision protection.
- Upload option enforced natively.
- Server stops and session revokes correctly.

### File operations
- Collision and permission revocation.
- Copy verification before source deletion.
- Partial move recovery.
- Safe cancellation.
- Recycle-bin consistency.
- Index refresh after mutation.

### Performance
- Large-file streaming memory behavior.
- Large directory traversal.
- Bounded concurrency.
- Cancellation closes resources.
- Low-storage and low-memory failure paths.

### CI/release
- Stable release fails when signing secrets are absent.
- Debug variant cannot be published by stable release job.
- Certificate mismatch fails verification.
- CI test failure propagates to workflow failure.
- Workflow permissions are least privilege.

# 20. Documentation and repository hygiene

Update documentation based on actual verified code and test results, including relevant files such as:

- `README.md`
- `IMPLEMENTATION_STATUS.md`
- `TOOL_IMPLEMENTATION_STATUS.md`
- `KNOWN_LIMITATIONS.md`
- `MISSING_FEATURES.md`
- `TEST_REPORT.md`
- `BUG_AND_SECURITY_AUDIT.md`
- deployment/setup instructions
- release and signing instructions
- provider setup guides
- backup/restore and recovery guides

Do not merely replace version strings or mark every feature complete. Preserve useful historical findings and clearly identify superseded information.

Also:

- Remove generated build output and temporary files from source control unless intentionally required.
- Ensure `.gitignore` covers local secrets, keystores, build output, logs, caches, and local environment files.
- Provide safe example configuration without real secrets.
- Check for accidental credentials, private keys, tokens, and personal data in tracked files and Git history where feasible.
- Do not rewrite shared Git history or force-push.
- Do not commit changes unless the user explicitly asks for a commit.
- Do not push changes.

# 21. Final end-to-end verification

Run the repository's real commands. Discover the correct scripts rather than assuming command names.

At minimum, run applicable:

- Dependency install/lockfile consistency check.
- Lint and formatting checks.
- TypeScript checks.
- Unit tests.
- Integration tests.
- Security/rules tests.
- Production frontend build.
- Capacitor sync.
- Android JVM tests.
- Android lint/static analysis.
- Debug APK compilation as a CI build check only.
- Dependency audit.
- Release workflow static validation/dry-run without publishing.

Then perform an end-to-end walkthrough of the important workflows:

1. Browse local files using granted storage access.
2. Copy, move, rename, delete-to-trash, and restore.
3. Open supported file formats and use Part 4 viewers/editors.
4. Create/list/extract supported archives safely.
5. Connect and browse configured cloud providers.
6. Transfer and verify files between supported locations.
7. Run sync with success and failure conditions.
8. Start, use, and stop LAN sharing.
9. Lock and unlock a Secure Vault file.
10. Run storage analysis, duplicate scan, comparison, and checksum.
11. Inspect APK/DEX/metadata using accurate capability labels.
12. Schedule and recover background work.
13. Revoke a permission and verify safe error handling.
14. Test app restart and persisted state.

For workflows requiring real accounts, provider credentials, removable media, or physical hardware, record them as not tested if those resources are unavailable. Never substitute a mock and call it a real-world pass.

# 22. Known-risk checklist to explicitly re-inspect

Earlier audits identified the following areas. These are investigation targets, not assumptions that the defects still exist. Re-read current HEAD and verify each one before reporting it as open or fixed.

| Area | Files/locations to inspect | Required outcome |
|---|---|---|
| Stable release signing | `.github/workflows/android-apk-release.yml` | Stable release requires production signing; debug APK cannot be published as stable |
| WebView trust | `MainActivity.java` | Exact origin enforced for every privileged bridge call and redirect |
| Secure Vault transaction | `src/lib/standaloneToolsEngine.ts` and vault services | Verify encrypted output and index before deleting original; recover interrupted operations |
| SAF grants | `storagePermissionManager.ts`, `SafStorageManager.java` | Persisted grants revalidated at startup and before operations |
| WebDAV sync | `standaloneCloudEngine.ts`, `webDavPropfind()`, `runSyncPair()` | Failed/incomplete listing never becomes empty folder or destructive sync |
| Background sync | `BackgroundSyncWorker.java` | Real supported targets only, SAF handling, truthful completion, recovery |
| LAN sharing | `LanShareServer.java` and frontend bridge | Auth, scoped paths, upload limits, safe commit, option enforcement, token lifecycle |
| Large-file memory | cloud/tools/archive services | Streaming or documented hard limits; no unbounded full-file buffering |
| App/package inspection | APK and package services | Signature verification claims match actual cryptographic verification |
| Tool registry | `src/lib/toolsRegistry.ts` | Every tool status matches real implementation and tests |
| Documentation | status/audit/test markdown files | Version and feature status match evidence; stale claims corrected |

For each item, record one of: fixed in this task, already correct and verified, remains open with reason, or not verifiable in this environment.

# 23. Definition of done

Part 6 is complete only when:

1. Current repository state has been inspected and the prior audit targets rechecked.
2. Critical WebView/native bridge vulnerabilities are fixed and regression-tested.
3. Authentication, authorization, and secret handling are secure and tested.
4. Secure Vault cannot destroy the only valid copy during a failed transaction.
5. SAF grants and storage permissions are revalidated and recoverable.
6. Cloud sync cannot treat failed/incomplete listings as empty folders or trigger destructive changes.
7. Transfers verify destination content before source deletion.
8. Background work is recoverable, cancellable, and truthful.
9. LAN sharing enforces authentication, scope, limits, and integrity.
10. Cross-feature state and indexes remain consistent.
11. Large-file workflows use bounded resources.
12. Dependencies and CI have been reviewed and relevant issues addressed.
13. Stable release workflow fails closed without production signing and cannot publish debug APKs.
14. Tests cover the security and reliability matrix.
15. Documentation accurately reflects implementation and limitations.
16. Applicable builds and tests pass, or unrelated/pre-existing failures are evidenced clearly.
17. No backend deployment, public release, APK distribution, push, or force-push has occurred.

# 24. Required final Codex report

Provide a concise but evidence-based final report using these headings:

1. **Repository baseline** — branch, starting commit, working tree.
2. **Critical findings rechecked** — each prior risk and its verified status.
3. **Security fixes implemented** — WebView, bridge, auth, secrets, vault, storage, network.
4. **Integration fixes implemented** — cloud, sync, background work, LAN, file operations, indexes.
5. **Performance improvements** — measured changes or code-level improvements; do not invent benchmark values.
6. **CI and release safeguards** — workflows changed and dry-run evidence; confirm no release was published.
7. **Files changed** — important source/native/test/config/documentation files.
8. **Tests and builds** — exact commands, pass/fail counts, and failures.
9. **Device verification** — CI, emulator, and physical-device evidence separately.
10. **Remaining limitations** — specific and actionable.
11. **Final capability status** — implemented, partially supported, device-test-required, credentials-required, unsupported.
12. **Release readiness** — state whether code is ready for user-controlled release preparation; do not publish.
13. **Final repository state** — branch, commit, uncommitted changes; confirm no push/deployment/release occurred.

Do not claim the application is fully production-ready if critical items remain untested or unresolved. State precisely what is verified and what still needs a real device, account, provider, or production signing setup.

---

# FINAL EXECUTION INSTRUCTION

Inspect the latest repository and all available Parts 1–5 specifications. Reconcile this document against the actual code, then implement the remaining Part 6 work in the priority order above. Continue through code changes, regression tests, builds, and documentation. Do not stop after planning. Do not redo working features. Fix critical security and data-loss defects first.

**This is Part 6, the final part. Complete it only. Do not deploy the backend. Do not publish a release or upload a public APK. Do not push or force-push.**
