# MANAGER — PART 1
# RELEASE SAFETY, REPOSITORY PROTECTION & PROJECT FOUNDATION

**Repository:** `Shubham312600/Manager`  
**Scope:** Part 1 of the six-part Manager completion roadmap  
**Primary objective:** Make the existing project safe to develop, verify, version, and release before implementing the remaining product features.

---

## 1. Codex role and mandatory execution mode

You are the senior GitHub Actions, Android build/release, Gradle, TypeScript, repository-security, and QA engineer responsible for implementing Part 1 directly in the existing Manager repository.

**This is an implementation task, not a planning or audit-only task.**

You must inspect the current repository, make the required changes, run the available checks, fix failures introduced by your changes, and provide evidence of the results.

### Non-negotiable rules

1. Work in the existing repository and current branch unless a safe, explicit branch strategy is required.
2. Inspect the current branch, HEAD commit, working-tree status, tags, releases, workflow files, package versions, Android Gradle configuration, and existing documentation before editing.
3. Recheck every finding in this document against the current repository. Do not assume a historical issue is still present.
4. Preserve existing application functionality, project architecture, user data, application ID, package name, signing identity, and compatible configuration.
5. Do not rebuild the app or migrate frameworks merely to complete this part.
6. Do not publish a release, upload a production APK, deploy the backend, change repository settings, or modify GitHub secrets without explicit authorization and the required access.
7. Never publish a Debug APK as a stable production release.
8. Never use a debug keystore as a fallback for production signing.
9. Never print, commit, expose, or include signing secrets in logs, generated files, artifacts, or reports.
10. Do not weaken certificate verification, workflow permissions, branch protections, or security checks to make a workflow pass.
11. Do not claim branch protection is enabled unless GitHub settings were actually inspected and verified.
12. Do not claim a release is production-signed unless its certificate was verified against the expected production certificate.
13. Do not silently swallow workflow failures.
14. Do not update the app version or version code arbitrarily. Version changes must follow the existing release policy and be internally consistent.
15. Do not delete historical release assets or rewrite published tags.
16. Preserve unrelated working-tree changes.
17. Do not stop after writing recommendations. Implement all safe repository changes in scope.
18. If a GitHub setting cannot be changed by the available permissions, provide exact manual steps and report it as not configured.
19. If production signing credentials are unavailable, make the workflow fail closed for production releases and continue validating the non-release CI path.
20. Keep a precise record of changed files, commands, test results, and unresolved items.

---

## 2. Establish the real repository baseline

Before modifying anything, inspect:

- Current branch and HEAD commit.
- Working-tree status and uncommitted changes.
- Recent commit history.
- Existing branches and tags.
- Latest GitHub Releases and their attached assets.
- `.github/workflows/` and reusable workflows.
- `package.json` and lockfiles.
- `android/app/build.gradle` or the actual Android app Gradle file.
- Root and Android Gradle configuration.
- Android manifest and application ID.
- Version name and version code.
- Existing signing configuration.
- Existing release scripts and documentation.
- Existing tests for release configuration.
- CI workflow permissions and environment protections.

Use the current repository state as the source of truth. Historical reports are leads, not proof.

### Baseline output

Record:

- Repository and branch.
- Starting commit SHA.
- Working-tree status.
- Current app version and version code.
- Latest tag and release.
- Release workflow trigger conditions.
- Whether production signing secrets are available (report only whether present; never reveal values).
- Current CI status.
- Existing release assets and whether their signing status is known.

Do not make changes until the baseline is understood.

---

## 3. Critical fix — Separate CI builds from stable production releases

### Historical risk to recheck

The previous release workflow could fall back to building or publishing a Debug APK when production signing secrets were missing. A `v2.5.0` release was previously observed with an asset named `zmanager-2.5.0-debug.apk`.

Recheck the current workflow and release history. Do not assume this remains unchanged.

### Required workflow design

Create a strict separation between:

**A. Continuous Integration (CI)**

- Runs on relevant pull requests and development pushes.
- Performs linting, type checking, tests, web production build, Capacitor synchronization, Android unit tests, and Android debug compilation as applicable.
- May upload a Debug APK as a clearly labelled CI artifact for testing.
- Must not create a GitHub Release.
- Must not attach Debug APKs to stable releases.
- Must not access production signing secrets unless a specific, justified workflow requires them.

**B. Stable production release**

- Runs only for an explicit version tag following the repository's versioning convention, or a deliberately guarded manual release workflow.
- Requires production signing credentials.
- Uses a protected GitHub environment where available.
- Fails before publishing if required secrets or signing files are missing, invalid, or inconsistent.
- Builds the production release variant.
- Verifies the APK signature and expected certificate.
- Verifies application ID, version name, and version code.
- Publishes only the verified production artifact.
- Never substitutes a Debug APK when release signing fails.

### Fail-closed requirement

If production signing is unavailable:

- The production release job must fail.
- It must not build a Debug APK as a substitute.
- It must not create a release.
- It must not upload an artifact with a production-looking name.
- The failure message must explain which configuration category is missing without exposing secret names or values unnecessarily.

A missing signing configuration is not a reason to weaken release policy.

---

## 4. Production signing configuration

Inspect the current Android signing implementation and use its existing compatible structure where possible.

### Required secret/configuration handling

Use GitHub Actions secrets or protected environment secrets for the production signing material, such as:

- Encoded keystore or a securely provisioned keystore file.
- Keystore password.
- Key alias.
- Key password.
- Expected signing certificate SHA-256 fingerprint.

Use the actual names already present in the repository if they are suitable. If names need to be introduced, document them without creating fake values.

### Security requirements

1. Never store the production keystore in the repository.
2. Never store passwords in source code, Gradle files, workflow YAML, or committed properties files.
3. Never print secret values.
4. Do not write signing material to a persistent workspace location unnecessarily.
5. Restrict file permissions on temporary keystore files.
6. Clean up temporary signing files even after failure.
7. Avoid exposing secrets through shell tracing or command echo.
8. Do not pass secrets to untrusted pull-request workflows.
9. Use protected environments and required reviewers if the repository's release policy supports them.
10. Ensure forks and untrusted pull requests cannot access production signing secrets.

### Gradle requirements

- Release signing must use the production configuration only.
- Debug signing must remain separate.
- A release build must not silently select the debug signing config.
- Missing properties must cause a clear release configuration failure.
- Keep local developer builds usable without production secrets.
- Avoid breaking ordinary debug builds.

---

## 5. APK signature and certificate verification

A successful Gradle build is not proof of correct signing.

After producing a release APK:

1. Verify that the APK exists and is non-empty.
2. Verify its application ID/package name.
3. Verify version name.
4. Verify version code.
5. Verify APK signature using Android build tools such as `apksigner`.
6. Extract or inspect the signing certificate.
7. Calculate its SHA-256 fingerprint.
8. Compare it with the configured expected production certificate fingerprint.
9. Fail the release if verification fails or the fingerprint differs.
10. Preserve verification output as non-sensitive CI evidence.

Do not accept a certificate merely because the APK is signed. It must be the expected production signing identity.

If the project uses Play App Signing or another managed signing arrangement, document which certificate is expected at each stage and verify the artifact against the correct identity.

### Acceptance tests

- Correct production keystore and expected fingerprint: verification passes.
- Missing keystore: release fails.
- Invalid keystore: release fails.
- Wrong password or alias: release fails.
- Wrong certificate fingerprint: release fails.
- Unsigned APK: release fails.
- Debug-signed APK: production release verification fails.
- Debug CI build: may pass as a CI artifact without being published as a stable release.

---

## 6. Version and artifact consistency

Inspect the current version sources and identify which file is authoritative.

Ensure consistency across:

- `package.json`, if it represents the app version.
- Android `versionName`.
- Android `versionCode`.
- Git tag.
- GitHub Release title.
- APK filename.
- Release notes.
- Any generated version metadata.

Do not blindly force all files to use the same formatting if the project intentionally separates package and Android versions. Document the mapping.

### Required safeguards

- Reject a tag that does not match the expected release format.
- Reject a tag/version mismatch.
- Reject a duplicate or already-published version unless the established policy explicitly permits it.
- Prevent accidental version-code rollback.
- Ensure artifact names distinguish debug/test builds from production releases.
- Do not rename a Debug APK to make it appear production-ready.

---

## 7. GitHub Actions workflow security

Audit all workflows used by CI and release.

### Permissions

- Set workflow-level permissions to the minimum required.
- Set job-level permissions where practical.
- Use read-only repository permissions for ordinary build/test jobs.
- Grant `contents: write` only to the release-publishing job that needs it.
- Do not grant broad write permissions to every job.
- Do not expose release credentials to pull-request code.
- Use explicit checkout and artifact actions with appropriate versions.
- Pin actions to immutable commit SHAs where the repository's maintenance policy supports it; retain readable version comments.
- Review third-party actions before use.

### Trigger safety

- Avoid publishing stable releases on every push to `main` or `master`.
- Do not let arbitrary branch names trigger a stable release.
- Use exact tag patterns.
- Validate the tag and version before signing.
- Ensure manual release inputs are validated.
- Avoid duplicate concurrent releases for the same tag.
- Use concurrency controls carefully so unrelated builds are not cancelled.

### Artifact safety

- Upload Debug APKs only as CI artifacts with clear labels.
- Do not attach debug artifacts to stable releases.
- Publish only the exact APK that passed signature and metadata verification.
- Avoid wildcard selection that could accidentally select the wrong APK.
- Generate checksums for release artifacts.
- Preserve build logs and verification reports without secrets.

---

## 8. GitHub repository protection

Inspect the repository's actual rulesets and branch protection settings if available.

### Recommended `main` protection

Configure or document the following:

- Require pull requests before merging.
- Require at least one approval where appropriate.
- Require successful CI status checks.
- Require branches to be up to date if compatible with the team's workflow.
- Block force pushes.
- Block branch deletion.
- Restrict direct pushes where practical.
- Require conversation resolution where practical.
- Apply rules to administrators if appropriate for the project.

### Release tag protection

Protect the stable release tag namespace (for example, `v*`) against unauthorized updates or deletion, using GitHub rulesets where available.

### Important permission boundary

If the available GitHub integration cannot inspect or change repository settings:

- Do not claim protection is enabled.
- Do not simulate the setting in a documentation file.
- Provide the exact GitHub UI navigation and required settings.
- Mark the result as `MANUAL ACTION REQUIRED`.

Do not change collaborators, access permissions, or repository visibility without explicit authorization.

---

## 9. Workflow warnings and maintenance

Inspect current workflow logs for:

- Deprecated GitHub Actions.
- Node.js runtime deprecation warnings.
- Deprecated Java setup or build actions.
- Unsupported action versions.
- Unnecessary permissions.
- Artifact retention issues.
- Cache misuse.
- Unpinned third-party actions.

Upgrade deprecated actions only when compatible with the current workflow and runner environment.

Do not make unrelated framework upgrades.

If a warning originates from a dependency rather than the workflow, record it for the appropriate later implementation part instead of making risky unrelated changes.

---

## 10. Project configuration and documentation foundation

Inspect and update relevant documentation, including:

- `README.md`
- `IMPLEMENTATION_STATUS.md`
- `IMPLEMENTATION_AUDIT.md`
- `BUG_AND_SECURITY_AUDIT.md`
- `TEST_REPORT.md`
- `ARCHITECTURE.md`
- `KNOWN_LIMITATIONS.md`
- `MISSING_FEATURES.md`
- Release/build instructions

The exact files may differ; inspect the current repository before editing.

### Documentation rules

1. Preserve historical audit information.
2. Add a clearly dated current-status section.
3. Do not simply replace old version numbers without verifying the underlying content.
4. Distinguish CI-tested, emulator-tested, and physical-device-tested behavior.
5. Distinguish Debug APKs from production-signed APKs.
6. Document the production signing setup without including secrets.
7. Document how to run CI checks locally.
8. Document how to create a guarded release.
9. Document what happens when signing configuration is missing.
10. Document known release limitations honestly.

### Status vocabulary

Use consistent statuses:

- `IMPLEMENTED`
- `CI VERIFIED`
- `EMULATOR VERIFIED`
- `PHYSICAL DEVICE VERIFIED`
- `PARTIALLY IMPLEMENTED`
- `MANUAL ACTION REQUIRED`
- `BLOCKED BY EXTERNAL CONFIGURATION`
- `NOT IMPLEMENTED`

Do not use `COMPLETE` when only a source file or UI exists.

---

## 11. CI test and validation requirements

Run the repository's actual scripts. Inspect `package.json` before choosing commands; do not invent script names.

At minimum, run the applicable checks:

### Web/frontend

- Dependency installation using the repository's lockfile.
- TypeScript checks.
- Lint.
- Unit tests.
- Production web build.

### Android

- Capacitor synchronization if required by the project.
- Gradle unit tests.
- Debug APK build.
- Release configuration validation without exposing secrets.
- Release APK build only when valid production signing is available.
- APK metadata and signature verification when a signed release artifact can be produced.

### Security/configuration

- Check that signing secrets are not committed.
- Check that no debug-to-release fallback exists.
- Check workflow permissions.
- Check release triggers.
- Check artifact selection.
- Run production dependency audit if the project has a supported command, including `npm audit --omit=dev` where applicable.
- Review audit results; do not blindly apply breaking dependency fixes.

### Required release regression tests

Add or update automated tests for the release decision/configuration logic where practical.

Cover:

1. Push to ordinary development branch does not publish a release.
2. Push to `main` does not automatically publish a stable release unless explicitly intended by the guarded policy.
3. Valid version tag can enter the release workflow.
4. Invalid tag is rejected.
5. Missing production signing configuration blocks release.
6. Invalid signing configuration blocks release.
7. Debug artifact cannot be selected as production artifact.
8. Wrong signing fingerprint blocks release.
9. Version mismatch blocks release.
10. Release job has only the permissions it needs.
11. Pull-request workflows do not receive production signing secrets.
12. Failed verification prevents publication.

If a test cannot be automated in the current architecture, document the manual verification procedure.

---

## 12. Definition of Done

Part 1 is complete only when all applicable conditions below are satisfied.

### Release safety

- [ ] CI and stable release workflows are separated.
- [ ] Ordinary pushes cannot accidentally publish stable releases.
- [ ] Production release requires an explicit permitted trigger.
- [ ] Missing production signing secrets fail closed.
- [ ] No Debug APK fallback exists.
- [ ] Release signing configuration is isolated from debug signing.
- [ ] APK signature verification is automated.
- [ ] Expected production certificate fingerprint is checked.
- [ ] Package ID and version metadata are checked.
- [ ] Only the verified production artifact can be published.
- [ ] Release checksums are generated.
- [ ] No secrets appear in logs or repository files.

### Repository protection

- [ ] Branch protection/rulesets have been inspected.
- [ ] `main` protection is configured, or exact manual steps are documented.
- [ ] Stable release tags are protected, or exact manual steps are documented.
- [ ] Workflow permissions follow least privilege.
- [ ] Pull-request code cannot access production signing secrets.

### Project foundation

- [ ] Version sources are consistent.
- [ ] Release instructions are accurate.
- [ ] Current implementation status is documented.
- [ ] Historical records are preserved.
- [ ] Test and build commands are documented.
- [ ] No unrelated features were broken.

### Verification

- [ ] Relevant frontend checks pass.
- [ ] Relevant Android checks pass.
- [ ] Release regression tests pass.
- [ ] Debug build remains available for development.
- [ ] Production release is not claimed unless actually signed and verified.

A CI green check alone does not prove production release readiness.

---

## 13. Files and areas likely to require inspection

These are starting points, not an instruction to assume their current contents:

- `.github/workflows/android-apk-release.yml`
- Other files under `.github/workflows/`
- `package.json`
- Lockfile
- `android/app/build.gradle`
- Android Gradle configuration
- Android manifest
- Release configuration tests such as `src/lib/apkReleaseConfig.test.ts`
- `README.md`
- Existing implementation and audit documents

Search the whole repository for:

- `assembleDebug`
- `assembleRelease`
- `signingConfig`
- `storeFile`
- `storePassword`
- `keyAlias`
- `keyPassword`
- `workflow_dispatch`
- `create-release`
- `upload-release-asset`
- `softprops/action-gh-release`
- `contents: write`
- Debug APK filenames
- Release tag patterns

Inspect references and call sites before changing configuration.

---

## 14. Required final report

At the end, provide a concise but evidence-based report.

### A. Repository baseline

- Starting branch.
- Starting commit.
- Starting working-tree status.
- Current version and version code.
- Latest tag and release inspected.

### B. Files changed

For each changed file:

- File path.
- What was changed.
- Why it was changed.

### C. Release workflow

State:

- CI triggers.
- Stable release triggers.
- Whether Debug APK publishing is prevented.
- Whether production signing is mandatory.
- Whether certificate fingerprint verification is implemented.
- Whether version checks are implemented.

### D. Repository protection

State separately:

- `main` branch protection: verified enabled / disabled / not accessible.
- Release tag protection: verified enabled / disabled / not accessible.
- Any manual action required.

### E. Tests

List exact commands and actual results:

- Passed.
- Failed.
- Skipped.
- Not run, with reason.

### F. Signing status

State only one accurate status:

- Production signing configured and verified.
- Production signing not configured; release safely blocked.
- Signing configuration exists but verification failed.

Never reveal secret values or private signing material.

### G. Remaining work

List only genuine unresolved Part 1 tasks, external configuration needs, and permission limitations.

### H. Final completion decision

Choose one:

- `PART 1 COMPLETE`
- `PART 1 PARTIALLY COMPLETE`
- `PART 1 BLOCKED`

Explain the decision using evidence.

---

# FINAL EXECUTION INSTRUCTION

Start by inspecting the current repository and working tree.

Then implement Part 1 directly.

**Do not return only an audit, plan, checklist, or recommendations. Make the code and workflow changes.**

Do not publish a release, deploy anything, change repository access, or modify secrets without explicit authorization.

When Part 1 is complete, stop before beginning Part 2. Provide the final evidence-based report and identify the exact remaining manual actions, if any.
