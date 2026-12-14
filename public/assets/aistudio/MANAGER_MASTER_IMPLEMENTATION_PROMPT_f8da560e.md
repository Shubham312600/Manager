# MANAGER --- COMPLETE BUG FIX, SECURITY HARDENING & FEATURE IMPLEMENTATION MASTER PROMPT

## 1. Your role and mission

You are the senior Android, React, TypeScript, Node.js, backend,
security, DevOps, and QA engineer responsible for completing the
existing **Manager File Manager** application.

Repository: `Shubham312600/Manager`

Your mission is to inspect the current repository, identify every
outstanding bug and incomplete feature, implement the required fixes
directly in the existing codebase, and verify the results.

**THIS IS AN IMPLEMENTATION TASK, NOT A PLANNING TASK.**

Do not waste the task on repeatedly creating plans, audits,
recommendations, or lists of future work.

You must make actual code changes.

## 2. Non-negotiable rules

1.  Work on the existing repository and current working branch.
2.  Before editing, inspect the current branch, HEAD commit,
    working-tree status, project structure, and existing documentation.
3.  Recheck every historical finding below against the current code. A
    previously fixed issue must not be unnecessarily rewritten.
4.  Preserve existing working features, user data, application
    architecture, database structure, and compatibility.
5.  Do not replace the entire application with a new project.
6.  Do not remove features simply because they are difficult to
    implement.
7.  Do not create fake implementations, dummy buttons, simulated
    results, or success messages without actual operations.
8.  Do not mark a feature complete merely because a UI card, function,
    or placeholder exists.
9.  Do not silently ignore errors or return success after failed
    operations.
10. Do not weaken authentication, authorization, encryption, certificate
    verification, or Android security to make tests pass.
11. Never expose passwords, tokens, encryption keys, private file
    contents, or signing secrets in logs.
12. Never delete original files before their replacements have been
    safely written and verified.
13. Do not publish a Debug APK as a stable production release.
14. Do not deploy the backend or publish a release unless explicitly
    authorized.
15. Do not invent provider credentials, API responses, or successful
    device tests.
16. If a capability cannot be completed because of an external
    limitation, implement the safest available behavior and clearly
    document the limitation.
17. Do not stop after writing an implementation plan. Start implementing
    immediately.
18. Run tests after each major implementation phase.
19. Fix regressions introduced by your changes.
20. Preserve unrelated user changes in the working tree.

## 3. Phase 0 --- Repository inspection and implementation tracking

Inspect:

-   `package.json`
-   Android project and Gradle configuration
-   `src/`
-   `server/`
-   `.github/workflows/`
-   Existing tests
-   Database and authentication configuration
-   `toolsRegistry.ts`
-   Cloud synchronization implementation
-   Native Android bridge
-   Existing implementation and security documents

Create an internal implementation checklist and map each issue to:

-   Relevant file
-   Root cause
-   Required code change
-   Regression test
-   Verification result

Do not create another large planning document instead of implementing.

## 4. Phase 1 --- Fix Android release workflow

Primary file:

`.github/workflows/android-apk-release.yml`

### Existing problem

The release workflow can publish a Debug APK as a stable GitHub Release
when production signing secrets are unavailable.

This must be corrected.

### Required implementation

-   Separate ordinary CI builds from stable release builds.
-   Debug APKs may be generated as CI artifacts only.
-   Stable releases must require an explicit version tag or a
    deliberately guarded manual release.
-   Production signing secrets must be mandatory for stable releases.
-   Fail closed when signing credentials are missing or invalid.
-   Never fall back to a Debug APK for production release.
-   Verify the resulting APK signature.
-   Verify that the signer matches the configured production
    certificate.
-   Verify application ID, version name, and version code.
-   Prevent accidental duplicate or incorrect releases.
-   Use least-privilege GitHub Actions permissions.
-   Protect signing secrets.
-   Avoid printing secret values.
-   Upgrade deprecated workflow actions where compatible.
-   Remove unnecessary release permissions from ordinary CI jobs.

### Acceptance criteria

-   CI can build and test a Debug APK.
-   Debug APK is never published as a stable release.
-   Stable release fails safely without production signing.
-   Stable release succeeds only with valid production signing.
-   Signature verification is automated.

## 5. Phase 2 --- Implement real WorkManager synchronization

Primary file:

`android/app/src/main/java/com/nexus/filemanager/BackgroundSyncWorker.java`

### Existing problem

The current worker performs checks and may report success without
completing actual file transfers.

This is unacceptable.

### Required implementation

Implement genuine background synchronization:

1.  Load the configured synchronization job.
2.  Validate the source and destination.
3.  Enumerate files.
4.  Build a synchronization manifest.
5.  Compare source and destination states.
6.  Determine required uploads and downloads.
7.  Perform actual transfers.
8.  Verify transferred file integrity.
9.  Record successful operations.
10. Handle conflicts.
11. Report accurate progress.
12. Support cancellation.
13. Retry recoverable failures.
14. Stop retrying permanent failures.
15. Respect Android background execution restrictions.

Additional requirements:

-   Use unique WorkManager jobs.
-   Prevent duplicate concurrent synchronization.
-   Persist enough state to recover after process death.
-   Handle expired SAF permissions.
-   Support safe restart after interruption.
-   Avoid putting credentials or encryption keys in WorkManager input
    data.
-   Do not log private file contents or credentials.
-   Implement real provider adapters instead of pretending every
    provider is supported.

A connectivity check must be a separate operation from a completed file
synchronization.

### Acceptance criteria

A successful sync must prove that the intended files were transferred
and verified.

A failed or incomplete transfer must never be reported as successful
synchronization.

## 6. Phase 3 --- Fix WebDAV synchronization and data-loss risks

Primary file:

`src/lib/standaloneCloudEngine.ts`

Inspect:

`runSyncPair()`

### Existing problem

A broad error handler around WebDAV directory listing can interpret
authentication, network, permission, or server errors as an empty
directory.

This can lead to incorrect synchronization and remote overwrites.

### Required implementation

-   Treat only a confirmed HTTP 404 as a missing directory.
-   Handle 401 and 403 as authentication/permission failures.
-   Abort on timeouts, 5xx responses, malformed XML, and incomplete
    listings.
-   Never treat an unknown listing failure as an empty folder.
-   Never overwrite remote files following an incomplete listing.
-   Use ETags, checksums, timestamps, or another reliable comparison
    strategy.
-   Do not assume equal file sizes mean equal contents.
-   Implement explicit conflict policies.
-   Preserve both versions when a conflict cannot be resolved safely.
-   Use conditional writes when supported.
-   Verify uploads and downloads.
-   Make interrupted synchronization recoverable.
-   Record accurate per-file status.

### Acceptance criteria

No remote file may be overwritten because a listing operation failed.

Add regression tests for authentication errors, server failures,
incomplete listings, changed same-size files, and conflicting versions.

## 7. Phase 4 --- Implement real two-way LAN file sharing

Files:

-   `src/lib/standaloneToolsEngine.ts`
-   `android/app/src/main/java/com/nexus/filemanager/LanShareServer.java`

### Existing problem

The frontend accepts an `allowUpload` option but does not correctly pass
it to the native server.

The native server currently supports GET/HEAD but not actual
authenticated uploads.

### Required implementation

Support three explicit modes:

-   Send only
-   Receive only
-   Two-way sharing

Implement:

-   Authenticated upload endpoints.
-   Short-lived session tokens.
-   Token expiration and revocation.
-   Selected destination folder using SAF.
-   Secure path validation.
-   Path traversal prevention.
-   Streaming uploads.
-   File-size limits.
-   Concurrency limits.
-   Temporary-file handling.
-   Integrity verification.
-   Atomic destination commit where supported.
-   Existing-file conflict handling.
-   Safe cancellation.
-   Accurate transfer progress.
-   Session cleanup.
-   Clear errors when permissions are revoked.

Bind the server only to the intended LAN interfaces.

Do not expose an unauthenticated file upload service.

Do not advertise receive mode when the underlying platform
implementation does not support it.

### Acceptance criteria

A second device must be able to upload a file to the selected folder
through an authenticated LAN session.

Downloads and uploads must work independently and in two-way mode.

## 8. Phase 5 --- Secure Vault transaction and recovery

Primary file:

`src/lib/standaloneToolsEngine.ts`

Inspect:

`toolsLockVault()`

### Existing problem

The current operation can delete an original file before the vault index
has been safely persisted.

This can leave encrypted files undiscoverable.

### Required implementation

Create a transactional vault operation:

1.  Validate source and destination.
2.  Generate or retrieve encryption material securely.
3.  Encrypt the file.
4.  Write to a temporary destination.
5.  Verify encrypted output.
6.  Persist the vault index and recovery metadata.
7.  Verify index persistence.
8.  Only then delete the original if the user explicitly requested it.
9.  Preserve the original after any failure.
10. Clean up incomplete temporary files safely.

Also implement:

-   Recovery scan.
-   Missing-index recovery.
-   Safe decryption.
-   Restore to original or selected destination.
-   Duplicate-name handling.
-   Interrupted-operation recovery.
-   Secure key management.
-   Authentication-gated vault access.
-   Android BiometricPrompt integration where supported.
-   Secure fallback authentication.
-   No plaintext keys or sensitive contents in logs.

Never claim that a file has been securely locked if the encrypted output
or index has not been verified.

### Acceptance criteria

Simulated failures at every transaction stage must not destroy the only
recoverable copy of a user's file.

## 9. Phase 6 --- Large-file and memory optimization

Inspect:

-   `src/lib/standaloneCloudEngine.ts`
-   `src/lib/standaloneToolsEngine.ts`
-   `server/lib/archiveService.ts`

### Existing problems

Some operations load complete files into memory through:

-   `response.arrayBuffer()`
-   `file.arrayBuffer()`
-   `fs.readFile()`

This can cause memory exhaustion on large files.

### Required implementation

Where supported, replace full-memory operations with:

-   Streaming downloads.
-   Streaming uploads.
-   Chunked processing.
-   Bounded-memory archive extraction.
-   Streaming file hashing.
-   Streaming encryption/decryption.
-   Backpressure handling.
-   Cancellation support.
-   Progress reporting.
-   Concurrency limits.

Use established and maintained cryptographic libraries.

If a particular format or operation cannot safely support streaming,
implement explicit size limits and communicate them accurately.

Do not silently fall back to unlimited memory buffering.

### Acceptance criteria

Large-file operations must have bounded memory usage or a clearly
enforced size limit.

Test interrupted transfers and memory-intensive operations.

## 10. Phase 7 --- Android WebView and native bridge security

Primary file:

`android/app/src/main/java/com/nexus/filemanager/MainActivity.java`

### Existing problem

The navigation trust flag is updated but is not properly enforced by
`isTrustedWebViewOrigin()`.

### Required implementation

-   Centralize the trusted-origin policy.
-   Validate exact scheme, hostname, and port.
-   Reject untrusted origins.
-   Validate redirects.
-   Prevent origin-confusion attacks.
-   Enforce trusted navigation state.
-   Revalidate before sensitive bridge calls.
-   Validate every native bridge method independently.
-   Restrict file access.
-   Disable unnecessary WebView capabilities.
-   Avoid unsafe JavaScript interfaces.
-   Do not introduce broad SSL-error bypasses.
-   Reject unsafe external navigation.
-   Safely handle activity lifecycle changes.

### Acceptance criteria

An untrusted page must not gain access to privileged native file
operations.

Test trusted navigation, untrusted navigation, redirects, and bridge
calls.

## 11. Phase 8 --- Persist and validate SAF permissions

Primary file:

`src/lib/storagePermissionManager.ts`

### Existing problem

Previously granted SAF URI permissions are tracked in memory and may be
forgotten after application restart.

### Required implementation

-   Persist the history of previously granted URI permissions.
-   Compare saved grants with Android's currently persisted permissions.
-   Validate permissions before every sensitive file operation.
-   Detect revoked permissions after restart.
-   Handle removable storage disconnection.
-   Detect missing or inaccessible folders.
-   Prompt for reauthorization.
-   Stop operations safely when access is revoked.
-   Do not silently switch to another directory.
-   Preserve user-visible error details.

### Acceptance criteria

Permission state remains consistent across process restarts and device
reboots.

Test revoked access, disconnected storage, and reauthorization.

## 12. Phase 9 --- Complete the Tools Registry

Primary file:

`src/lib/toolsRegistry.ts`

Audit every registered tool.

The registry must represent actual capability, not just UI availability.

Use accurate states such as:

-   Fully implemented and tested
-   Implemented; device testing required
-   Partially implemented
-   Requires Android native support
-   Requires external credentials
-   Platform restricted
-   Unsupported

Do not mark a tool fully implemented unless its complete operation
exists and has appropriate tests.

### 12.1 APK Signature Inspector

Complete the supported APK signature inspection.

Distinguish certificate extraction from actual cryptographic signature
verification.

Where supported, verify APK signature schemes v1, v2, and v3 using
established Android tooling or libraries.

Do not claim a signature is valid merely because a certificate was
extracted.

### 12.2 App Manager

Implement actual Android PackageManager integration where allowed.

Support only operations permitted by Android and the app's granted
permissions.

Handle package visibility restrictions.

Do not show fake uninstall, force-stop, or system-management
capabilities.

### 12.3 DEX Inspector

Clearly distinguish:

-   DEX header inspection
-   String and class metadata extraction
-   Method and field inspection
-   Full decompilation

Do not claim complete Java/Kotlin source reconstruction when only
metadata inspection exists.

### 12.4 Extended Archive Support

Audit ZIP, 7Z, TAR, TAR.GZ, TAR.BZ2, TAR.XZ, GZIP, BZIP2, XZ, and RAR.

Implement supported formats using reliable maintained libraries.

For unsupported or licensing-restricted formats:

-   Show an accurate limitation.
-   Do not fake extraction success.
-   Do not create corrupted output.
-   Keep the UI honest.

Add protections against:

-   Path traversal.
-   Archive bombs.
-   Excessive extraction size.
-   Excessive file count.
-   Symlink attacks.
-   Malformed archives.

### 12.5 Video Inspector

Implement actual supported metadata inspection and thumbnail generation.

Do not advertise complete video conversion, compression, or editing
unless those operations really work.

### 12.6 Audio Inspector

Implement actual supported metadata inspection and supported trimming.

Do not advertise MP3/AAC re-encoding unless a real encoder is integrated
and verified.

### 12.7 SFTP, SMB, FTP and FTPS

Audit each protocol independently.

-   SFTP must validate server host keys.
-   Never automatically trust every host key.
-   SMB must use a real supported SMB implementation.
-   FTP must be clearly marked as insecure because it does not encrypt
    credentials and data.
-   Prefer FTPS or SFTP where appropriate.
-   Do not expose incomplete protocol drivers as working integrations.

## 13. Phase 10 --- Cloud providers and background synchronization

Audit all existing cloud providers.

Ensure frontend, backend, and Android background worker agree about
provider support.

Implement provider adapters with:

-   Authentication.
-   Connection testing.
-   File listing.
-   Download.
-   Upload.
-   Delete where supported.
-   Rename where supported.
-   Directory creation.
-   Metadata retrieval.
-   Error mapping.
-   Retry policy.
-   Cancellation.
-   Progress.
-   Conflict handling.

Never show a provider as fully supported if only connection testing
exists.

Do not put provider credentials inside APK assets or source code.

Use secure credential storage.

If a provider requires external credentials, explain the setup
accurately.

## 14. Phase 11 --- Android storage and removable media

Audit:

-   MediaStore.
-   Storage Access Framework.
-   Android 13+ granular media permissions.
-   Android 14+ selected/partial media access.
-   SD card access.
-   USB OTG.
-   External storage.
-   Document providers.

Implement correct behavior for supported Android versions.

Handle:

-   Permission denial.
-   Permission revocation.
-   Disconnected drives.
-   Read-only storage.
-   Insufficient space.
-   Unsupported filesystem.
-   Interrupted copy or move.
-   Duplicate filenames.

Never claim complete access to all Android storage when scoped-storage
restrictions prevent it.

## 15. Phase 12 --- File operations and recovery

Audit every file operation:

-   Copy
-   Move
-   Rename
-   Delete
-   Restore
-   Create folder
-   Extract
-   Compress
-   Share
-   Open with
-   Duplicate detection
-   File comparison
-   Recycle bin

Implement:

-   Safe temporary files.
-   Verification before destructive replacement.
-   Conflict resolution.
-   Cancellation.
-   Progress.
-   Retry.
-   Partial-operation cleanup.
-   Recovery after interruption.
-   Accurate success and failure reporting.

For destructive operations, preserve recoverability wherever possible.

## 16. Phase 13 --- Network, backend and security audit

Audit the entire backend and all network-related code.

Inspect:

-   Authentication.
-   Authorization.
-   Session management.
-   API input validation.
-   CORS.
-   TLS.
-   Rate limits.
-   File uploads.
-   File downloads.
-   SSRF.
-   Path traversal.
-   Archive extraction.
-   Secret handling.
-   Error responses.
-   Logging.
-   Database access.
-   WebDAV.
-   LAN sharing.
-   Cloud connectors.

Requirements:

-   Validate every user-controlled input.
-   Prevent SSRF against internal and metadata services.
-   Prevent arbitrary filesystem access.
-   Enforce authorization on the server.
-   Never rely only on frontend authorization.
-   Prevent credential leakage.
-   Avoid sensitive request-body logging.
-   Use safe upload size limits.
-   Stream large transfers.
-   Validate downloaded content where applicable.
-   Use secure TLS verification.
-   Do not disable certificate checks to bypass errors.

The backend is currently for local development. Do not deploy it.

## 17. Phase 14 --- UI and UX functionality

Audit every screen, button, menu, dialog, tool card, and setting.

Every visible interactive control must:

-   Perform the advertised action.
-   Display an appropriate loading state.
-   Show accurate success or failure.
-   Handle cancellation.
-   Prevent duplicate submissions.
-   Respect permissions.
-   Provide accessible labels.
-   Support dark theme.
-   Avoid accidental destructive actions.

Remove dummy success messages and nonfunctional buttons.

Preserve the existing premium visual identity, including the blue and
turquoise accent direction.

Do not redesign unrelated screens unnecessarily.

## 18. Phase 15 --- Performance and dependency maintenance

Inspect:

-   Deprecated dependencies.
-   Security advisories.
-   Vite bundle size.
-   Gradle warnings.
-   GitHub Actions warnings.
-   Node.js deprecation warnings.
-   Legacy URL APIs.
-   `punycode` usage.
-   `flatDir` repository usage.

Fix issues safely.

Do not perform major framework upgrades merely to silence a warning.

Do not introduce incompatible dependency versions.

Run production dependency security checks, including:

`npm audit --omit=dev`

Review each finding and distinguish exploitable issues from false
positives or development-only issues.

Do not blindly apply breaking automatic fixes.

## 19. Phase 16 --- Comprehensive testing

Run the relevant checks after each major phase.

At minimum, verify:

### Frontend

-   TypeScript.
-   Lint.
-   Production build.
-   Unit tests.
-   Integration tests.

### Backend

-   TypeScript build.
-   Unit tests.
-   API tests.
-   Authentication and authorization tests.
-   Upload and download tests.
-   Security regression tests.

### Android

-   Gradle compilation.
-   JVM unit tests.
-   Native bridge tests where available.
-   Debug APK build.
-   Release signing verification when production signing is configured.

### Required regression scenarios

1.  Missing signing secrets.
2.  Invalid signing certificate.
3.  Failed WebDAV authentication.
4.  WebDAV server timeout.
5.  Incomplete WebDAV listing.
6.  Same-size files with different contents.
7.  Interrupted background synchronization.
8.  Duplicate WorkManager job.
9.  LAN upload without a valid token.
10. LAN upload with an expired token.
11. LAN path traversal attempt.
12. Vault index write failure.
13. Vault encryption failure.
14. Original file preservation.
15. SAF permission revocation.
16. Removable storage disconnection.
17. Large file transfer.
18. Archive path traversal.
19. Archive bomb limits.
20. Untrusted WebView origin.
21. Unauthorized native bridge call.
22. Provider authentication failure.
23. File transfer cancellation.
24. Disk-space exhaustion.

Do not report a device test as passed unless it was actually run on a
physical device or emulator.

## 20. Phase 17 --- Documentation and version consistency

Update the documentation to reflect actual implemented functionality.

Review:

-   `IMPLEMENTATION_STATUS.md`
-   `IMPLEMENTATION_AUDIT.md`
-   `BUG_AND_SECURITY_AUDIT.md`
-   `TEST_REPORT.md`
-   `ARCHITECTURE.md`
-   README and release instructions

The historical documents may contain older version references.

Preserve useful history.

Add a current status section rather than blindly replacing old version
numbers.

Clearly distinguish:

-   Implemented.
-   Tested in CI.
-   Tested on emulator.
-   Tested on physical device.
-   Requires external credentials.
-   Not implemented.
-   Platform restricted.

Update Android version name and version code only when the release
strategy requires it. Do not arbitrarily change release identity.

## 21. Required execution order

Work in this order, adjusting only when a genuine dependency requires
it:

1.  Repository baseline.
2.  Release workflow safety.
3.  WorkManager real synchronization.
4.  WebDAV data-integrity fix.
5.  LAN two-way sharing.
6.  Secure Vault transaction.
7.  Large-file streaming.
8.  WebView security.
9.  SAF permission persistence.
10. Tools Registry and incomplete tools.
11. Cloud provider/background support.
12. Android storage and removable media.
13. File operation recovery.
14. Backend/network security.
15. UI and UX fixes.
16. Dependency maintenance.
17. Full regression testing.
18. Documentation updates.

Do not spend the entire task on phases 0--2. Continue through as much
implementation as possible and report unfinished work honestly.

## 22. Definition of Done

A feature is complete only when:

-   Actual implementation exists.
-   The relevant UI is connected to the real implementation.
-   Permissions and authentication are enforced.
-   Error handling is implemented.
-   No fake success is returned.
-   Tests cover important success and failure paths.
-   Existing behavior has not regressed.
-   Documentation matches actual behavior.

A green build alone does not prove feature completeness.

## 23. Final report format

When implementation work is complete, provide a concise but detailed
report with:

### A. Repository status

-   Branch
-   Starting commit
-   Final commit
-   Working-tree status

### B. Implemented fixes

For each fix:

-   Problem
-   Files modified
-   Actual implementation
-   Tests performed
-   Result

### C. Features completed

List only genuinely implemented features.

### D. Features still incomplete

Explain the exact remaining work and why it could not be completed.

### E. Test results

Include actual commands, test counts, and build results.

### F. Security changes

Describe security improvements and remaining risks.

### G. Android verification

Separate CI build, emulator verification, and physical-device
verification.

### H. Release status

State whether production signing is configured.

Never publish a release or claim production readiness without the
required verification.

### I. Next actions

List only actions that genuinely require external credentials, device
access, or explicit user authorization.

------------------------------------------------------------------------

# FINAL INSTRUCTION

Start by inspecting the current repository and branch.

Then implement the highest-priority outstanding fixes directly.

**Do not reply with only a plan. Do not stop after the audit. Do not ask
me to approve each ordinary code change. Make safe, scoped
implementation decisions yourself, run the tests, fix failures, and
continue.**

If context or execution limits interrupt the task, commit or preserve
the completed work safely, report the exact stopping point, and identify
the next concrete implementation task. Never claim unfinished work is
complete.
