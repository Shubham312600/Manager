# MANAGER — IMPLEMENTATION MASTER FILE 1
# Security, Native Android Hardening, Reliability, Documentation & Release Engineering

**Repository:** `Shubham312600/Manager`  
**Baseline inspected:** `main`, app version `2.1.0`, Android `versionCode 15`  
**Purpose:** Fix security, reliability, native-bridge, LAN-sharing, documentation and release-engineering gaps identified in the repository review.

## 0. Instructions and existing architecture

This is an implementation specification, not an audit-only request. Inspect the latest repository state first, confirm whether each finding still applies, implement the fixes, add regression tests, run checks, update documentation and report exact evidence.

Do not stop after planning. Do not create mock handlers or decorative UI. Do not claim a test was run unless it was executed.

Preserve the current React 19 / TypeScript / Vite frontend, Capacitor Android wrapper, native Android Java bridges, Express backend and existing standalone/local engines. Do not migrate Express to Fastify or rewrite the app in Kotlin/Compose. The backend is not deployed; local development must continue without hosted API URLs or hosting accounts.

---

# 1. P0 security work

## 1.1 Native JavaScript bridge origin validation

**Audit finding:** The inspected `MainActivity.java` trusted-origin comparison constructed an origin from scheme and host but did not consistently include the port. Development localhost origins were also present in trusted-origin configuration. The bridge exposes sensitive native functionality.

### Implement

1. Centralize origin normalization and validation.
2. Compare complete origin tuples: scheme, hostname and effective port.
3. Normalize default ports correctly (`https:443`, `http:80`).
4. Reject unexpected schemes, embedded URL credentials, malformed hosts, unexpected ports, lookalike hosts, `null` origins and unapproved file/content origins.
5. Separate development origins from production origins. Localhost trust must only be enabled in development builds.
6. Re-check trust on navigation and redirects, not only at initial load.
7. Audit every `@JavascriptInterface` method.
8. Validate arguments, URI scheme/authority, persisted Android grants, document-tree scope and operation-specific limits in every bridge method.
9. Return structured, non-sensitive errors. Do not expose stack traces or private filesystem paths.
10. Do not expose privileged native methods to arbitrary WebView content.

### Tests

- Correct production origin accepted.
- Same host with unexpected port rejected.
- HTTP production origin rejected where HTTPS is required.
- Lookalike hostname rejected.
- Untrusted redirect rejected.
- Localhost accepted only in development.
- Malformed URI/arguments rejected.
- Every exposed bridge method has validation coverage.
- Untrusted page cannot invoke sensitive native methods.

Do not call the bridge secure solely because the APK compiles.

## 1.2 Capacitor and Android network-security reconciliation

**Audit finding:** `capacitor.config.ts` had `cleartext: true` and `allowMixedContent: true`, while Android `network_security_config.xml` denied cleartext by default with local-development exceptions.

### Implement

1. Disable mixed content by default.
2. Disable cleartext in production.
3. Use HTTPS for remote APIs, authentication and cloud providers.
4. Keep local development working through an explicit development build/configuration that allows only required local development hosts/ports.
5. Do not trust arbitrary LAN hosts.
6. If HTTP WebDAV is supported, make it a per-connection opt-in with a clear warning; never silently downgrade HTTPS.
7. Verify OAuth callback and redirect behavior after hardening.
8. Add configuration tests preventing production mixed-content or unrestricted cleartext access.

### Tests

Production cleartext/mixed content disabled; local development works; HTTPS providers work; OAuth still works; HTTP WebDAV works only after explicit opt-in.

## 1.3 Harden the native LAN HTTP sharing server

**Existing protections observed:** `LanShareServer.java` already had a random session token, constant-time token comparison, read-only access, canonical path confinement, expiry and explicit start/stop controls. Re-check the latest source before applying the following.

### Interface and binding

- Avoid indiscriminate exposure on every network interface.
- Prefer intended Wi-Fi/LAN interface binding where Android permits.
- Do not advertise cellular, VPN, loopback or unrelated interfaces as LAN destinations.
- If wildcard binding is unavoidable, apply interface filtering and explain the exposure.
- Show the active network/interface and re-check network changes.

### HTTP/resource limits

- Maximum request-line length.
- Maximum header count and total header bytes.
- Header-read and idle socket timeouts.
- Reject malformed/ambiguous requests and unsupported methods.
- Bounded connection admission and bounded queue; a fixed thread pool with an unbounded queue is insufficient.
- Limit concurrent connections.
- Close sockets/streams on cancellation, timeout, stop and error.
- Bound or paginate directory listings; do not load arbitrary directory contents into memory.
- Stream downloads and enforce file/transfer limits.

### Session/token protection

- Avoid long-lived secrets in URLs where practical.
- If browser compatibility requires URL tokens, use short-lived session tokens and redact query strings from logs.
- Never log tokens, credentials or private filenames.
- Revoke on stop; rotate for every session.
- Expire inactive sessions and throttle failed-token attempts.

### Sharing behavior

- Read-only by default.
- Never expose the entire storage root by default.
- Let the user select files/folders and show the share scope before starting.
- Require explicit confirmation.
- Show a persistent active-sharing indicator and Stop action.
- Clearly warn that HTTP sharing is not encrypted and is only suitable for a trusted network.
- Test screen lock, app backgrounding, Activity recreation and network changes.
- Decide whether sharing stops with Activity destruction. If background sharing is required, use a correctly declared foreground service and visible notification; never run an invisible background server.

### Future receive/upload mode

Keep write access separate from read-only sharing. If added:
- require explicit pairing and separate write permission;
- write only to a user-selected destination;
- reject traversal and symlink escapes;
- enforce size/count/rate/disk limits;
- write temporary files and atomically finalize after validation;
- never overwrite silently;
- support cancellation and cleanup.

### Tests

Unauthenticated and expired-token requests rejected; traversal and symlink escapes rejected; oversized headers rejected; connection limits enforced; listing bounded; network changes handled; sockets released; token rotated/revoked; logs contain no token; read-only mode cannot mutate files.

## 1.4 Secure cloud credential persistence

**Audit finding:** The standalone cloud engine intentionally kept WebDAV passwords in runtime memory rather than localStorage. This avoids plaintext browser persistence but credentials are unavailable after app restart. The original requirements call for secure persistence.

### Implement

1. Add native secure credential storage backed by Android Keystore.
2. Store encrypted credential material in app-private storage, not plaintext.
3. Use authenticated encryption and unique nonces/IVs.
4. Bind credential retrieval to provider/account identity.
5. Support save, retrieve, update, revoke and delete.
6. Require device authentication for vault credentials if selected by product policy.
7. Never put passwords or refresh tokens in localStorage, ordinary Capacitor Preferences, plaintext SQLite columns, logs, analytics or crash reports.
8. Delete credentials when an account is removed.
9. Handle Keystore invalidation and device credential changes.
10. If decryption fails, require re-authentication; do not silently replace credentials.
11. Browser-only development must not persist real secrets in browser storage.
12. Document OAuth-token versus password/key storage.

### Tests

Credentials survive normal restart; no plaintext copy exists; account isolation works; deletion removes credentials; Keystore invalidation requires re-authentication; logs are secret-free.

## 1.5 Remove obsolete cloud sandbox references

**Audit finding:** A legacy `cloud_sandbox` provider reference remained in `firestore.rules` after the sandbox provider was removed from current runtime code.

### Implement

- Search current code/rules for `cloud_sandbox`, `DEV_CLOUD_ROOT` and fake-cloud behavior.
- Remove obsolete provider acceptance.
- Preserve legitimate offline native storage; do not confuse local storage with fake cloud.
- Add compatibility handling for existing stored legacy records.
- Do not silently map invalid legacy records to real providers.
- Test accepted provider IDs and rejected legacy IDs.

---

# 2. Native Android reliability

## 2.1 Storage permission refresh and cached directory invalidation

**Audit finding:** `standaloneStorage.ts` caches `resolvedNativeDirectory` and selects among ExternalStorage, Documents and Data. A clear invalidation path after permission grant/revocation was not found in the inspected source.

### Implement

1. Centralize permission state.
2. Re-check permissions when app resumes, after returning from Settings, after selecting a SAF tree and after permission errors.
3. Invalidate stale cached directory/provider handles when permission state changes.
4. Re-resolve storage roots safely.
5. Never automatically move user data when selected storage changes.
6. Persist SAF tree URI permission flags.
7. Detect revoked grants and provide a recovery prompt.
8. Provide a storage access screen showing location, read/write capability, permission state and re-grant action.
9. Avoid repeated permission prompts after denial.
10. Never present app-private Data as shared internal storage.

### Tests

Initial grant/denial; grant after denial; revoke in Settings; SAF grant after restart; revoked SAF grant; SD removal/reinsert; USB disconnect mid-operation; no data loss when directory selection changes.

## 2.2 Native operation safety

For all native operations:
- accept scoped content URIs or validated internal identifiers, not arbitrary absolute paths from JavaScript;
- verify URI access;
- validate operation type and source/destination scope;
- reject traversal and symlink escape;
- stream large files;
- report progress/cancellation;
- handle revoked grants;
- return structured errors;
- never silently overwrite.

Audit every `@JavascriptInterface` and native plugin method, not only LAN sharing.

---

# 3. Release engineering

## 3.1 Separate CI from stable releases

**Audit finding:** The inspected workflow included a `publish-branch-release` job that could publish a GitHub Release on `main`/`master` pushes. If production signing secrets were missing, a debug APK could be published and marked latest.

### Implement separate pipelines

**Branch/PR CI**
- install with lockfile;
- typecheck;
- run tests;
- frontend production build;
- Capacitor sync;
- Android debug compilation where available;
- upload debug artifact;
- never create a stable GitHub Release.

**Tag-based stable release**
- trigger only on explicit semantic version tag, e.g. `v2.2.0`;
- verify tag matches package and Android version;
- require production signing secrets;
- fail closed if secrets are missing;
- build signed release APK/AAB as configured;
- verify signature;
- generate SHA-256 checksum;
- attach release notes;
- publish stable release;
- never fall back silently to debug APK.

Optional development releases must be clearly labelled prereleases and must not become stable latest releases.

### Tests

No release on main push or PR; tag creates one release; missing signing secrets fails; debug artifacts labelled; version mismatch fails; signature verified; checksum generated.

## 3.2 Branch protection

The inspected repository reported `main` unprotected.

Enable rules requiring successful CI, preventing force pushes and branch deletion, and using pull requests for major changes. If permissions or plan restrictions prevent automation, document exact manual settings. Do not claim protection is enabled unless confirmed.

## 3.3 Version consistency

Validate one canonical version across:
- `package.json`;
- Android `versionName`;
- Android `versionCode`;
- changelog;
- README;
- release tag.

Do not overwrite historical changelog entries.

---

# 4. Documentation reconciliation

**Audit finding:** At review time, source config reported v2.1.0 / Android code 15 while status documents described older versions (v1.3.0–v1.6.0).

Re-audit and update:
- `IMPLEMENTATION_STATUS.md`
- `IMPLEMENTATION_AUDIT.md`
- `MISSING_FEATURES.md`
- `BUG_AND_SECURITY_AUDIT.md`
- `ARCHITECTURE.md`
- `TEST_REPORT.md`
- `KNOWN_LIMITATIONS.md`
- `TOOLS_CATALOG.md`
- `TOOL_IMPLEMENTATION_STATUS.md`
- `TOOL_ARCHITECTURE.md`
- `TOOL_SECURITY_AUDIT.md`
- `TOOL_TEST_REPORT.md`
- `README.md`
- `CHANGELOG.md`

Rules:
1. Do not just replace version strings.
2. Re-check each feature in current source.
3. Distinguish UI-only, partial native and complete implementations.
4. Distinguish static analysis, runtime verification, emulator/device tests and build success.
5. Record exact command and actual result.
6. Preserve historical version history.
7. Record inspected commit SHA.
8. Never invent test counts or claim unexecuted tests.

Maintain an implementation matrix with requirement, source files, UI status, implementation status, Android status, tests, limitations and evidence/commit.

---

# 5. Definition of done

Complete only when:
- native origin checks are strict and tested;
- production network policy is secure and development is isolated;
- LAN server limits, interface selection and lifecycle are hardened;
- cloud credentials persist securely through Keystore;
- obsolete sandbox identifiers are removed safely;
- storage permissions refresh correctly;
- native operations validate URI scope and stream data;
- CI and stable releases are separated;
- branch protection is enabled or blocker documented;
- documentation accurately describes current implementation;
- tests pass or failures are explicitly documented.

## Final report required

Exact files changed; security issues fixed; native methods changed; release workflow changes; documentation changes; test commands and actual results; Android build status; device/emulator test status; remaining blockers.

**Do not claim completion based on code presence alone.**
