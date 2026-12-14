import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  EXPECTED_ANDROID_APP_ID,
  evaluateProductionSigningConfig,
  evaluateReleaseArtifact,
  evaluateReleaseTrigger,
  evaluateVersionConsistency,
  normalizeSha256Fingerprint,
} from './releasePolicy';

const ROOT = process.cwd();
const VALID_FP = 'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99';
const WRONG_FP = '11:22:33:44:55:66:77:88:99:00:11:22:33:44:55:66:77:88:99:00:11:22:33:44:55:66:77:88:99:00:11:22';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function extractYamlSection(yaml: string, startHeader: string, nextHeader?: string): string {
  const startIdx = yaml.indexOf(startHeader);
  assert.notEqual(startIdx, -1, `Expected section '${startHeader}' in workflow YAML`);
  if (!nextHeader) return yaml.slice(startIdx);
  const endIdx = yaml.indexOf(nextHeader, startIdx + startHeader.length);
  return endIdx === -1 ? yaml.slice(startIdx) : yaml.slice(startIdx, endIdx);
}

// 1. Push to ordinary development branch does not publish a release.
test('Part 1 #1: Push to ordinary development branch does not publish a release', () => {
  const devDecision = evaluateReleaseTrigger({
    eventName: 'push',
    refType: 'branch',
    refName: 'feature/file-viewer',
    fullRef: 'refs/heads/feature/file-viewer',
  });
  assert.equal(devDecision.allowed, false);
  assert.match(devDecision.reason || '', /cannot trigger a stable production release/i);

  const ciWorkflow = readRepoFile('.github/workflows/ci.yml');
  assert.match(ciWorkflow, /'feature\/\*\*'/);
  assert.doesNotMatch(ciWorkflow, /softprops\/action-gh-release/);
  assert.doesNotMatch(ciWorkflow, /contents:\s*write/);
});

// 2. Push to main does not automatically publish a stable release.
test('Part 1 #2: Push to main or master does not automatically publish a stable release', () => {
  for (const branch of ['main', 'master']) {
    const decision = evaluateReleaseTrigger({
      eventName: 'push',
      refType: 'branch',
      refName: branch,
      fullRef: `refs/heads/${branch}`,
    });
    assert.equal(decision.allowed, false);
  }

  const releaseWorkflow = readRepoFile('.github/workflows/android-apk-release.yml');
  const onSection = extractYamlSection(releaseWorkflow, 'on:', 'permissions:');
  assert.doesNotMatch(
    onSection,
    /\bbranches:/,
    'Production release workflow must NOT trigger on branch pushes (including main/master)'
  );
  assert.match(releaseWorkflow, /GITHUB_REF_TYPE:-.*!= "tag"/);
});

// 3. Valid version tag can enter the release workflow.
test('Part 1 #3: Valid semantic version tag enters the release workflow', () => {
  const stableTag = evaluateReleaseTrigger({
    eventName: 'push',
    refType: 'tag',
    refName: 'v2.5.0',
    fullRef: 'refs/tags/v2.5.0',
  });
  assert.equal(stableTag.allowed, true);
  assert.equal(stableTag.releaseTag, 'v2.5.0');
  assert.equal(stableTag.expectedVersion, '2.5.0');

  const preTag = evaluateReleaseTrigger({
    eventName: 'push',
    refType: 'tag',
    refName: 'v2.6.0-rc.1',
    fullRef: 'refs/tags/v2.6.0-rc.1',
  });
  assert.equal(preTag.allowed, true);
  assert.equal(preTag.expectedVersion, '2.6.0-rc.1');

  const manualGuarded = evaluateReleaseTrigger({
    eventName: 'workflow_dispatch',
    fullRef: 'refs/heads/main',
    dispatchReleaseTag: 'v2.5.0',
    dispatchConfirmation: 'RELEASE',
  });
  assert.equal(manualGuarded.allowed, true);
  assert.equal(manualGuarded.releaseTag, 'v2.5.0');
});

// 4. Invalid tag is rejected.
test('Part 1 #4: Invalid release tags and unconfirmed manual dispatches are rejected', () => {
  for (const badTag of ['2.5.0', 'v2.5', 'v2.5.0.1', 'release-2.5.0', 'v2.5.0;rm -rf /', 'v-bad']) {
    const res = evaluateReleaseTrigger({
      eventName: 'push',
      refType: 'tag',
      refName: badTag,
      fullRef: `refs/tags/${badTag}`,
    });
    assert.equal(res.allowed, false, `Tag '${badTag}' must be rejected`);
  }

  const unconfirmedDispatch = evaluateReleaseTrigger({
    eventName: 'workflow_dispatch',
    fullRef: 'refs/heads/main',
    dispatchReleaseTag: 'v2.5.0',
    dispatchConfirmation: 'yes',
  });
  assert.equal(unconfirmedDispatch.allowed, false);

  const featureBranchDispatch = evaluateReleaseTrigger({
    eventName: 'workflow_dispatch',
    fullRef: 'refs/heads/feature/unmerged',
    dispatchReleaseTag: 'v2.5.0',
    dispatchConfirmation: 'RELEASE',
  });
  assert.equal(featureBranchDispatch.allowed, false);
});

// 5. Missing production signing configuration blocks release.
test('Part 1 #5: Missing production signing configuration fails closed (no debug fallback)', () => {
  const missingKeystore = evaluateProductionSigningConfig({
    hasKeystoreBase64: false,
    keystoreDecodedNonEmpty: false,
    keystoreValid: false,
    hasKeystorePassword: true,
    hasKeyAlias: true,
    hasKeyPassword: true,
    expectedCertSha256: VALID_FP,
  });
  assert.equal(missingKeystore.allowed, false);
  assert.match(missingKeystore.reason || '', /keystore archive/i);

  const missingFingerprint = evaluateProductionSigningConfig({
    hasKeystoreBase64: true,
    keystoreDecodedNonEmpty: true,
    keystoreValid: true,
    hasKeystorePassword: true,
    hasKeyAlias: true,
    hasKeyPassword: true,
    expectedCertSha256: '',
  });
  assert.equal(missingFingerprint.allowed, false);
  assert.match(missingFingerprint.reason || '', /fingerprint/i);

  const releaseWorkflow = readRepoFile('.github/workflows/android-apk-release.yml');
  assert.match(releaseWorkflow, /Fail-closed production signing preflight check/);
  assert.doesNotMatch(releaseWorkflow, /assembleDebug/, 'Release workflow must never fall back to assembleDebug');
  assert.doesNotMatch(releaseWorkflow, /-debug\.apk/i, 'Release workflow must never reference or publish a debug APK');

  const buildGradle = readRepoFile('android/app/build.gradle');
  assert.match(buildGradle, /gradle\.taskGraph\.whenReady/);
  assert.match(buildGradle, /throw new GradleException/);
  assert.match(buildGradle, /hasReleaseSigningConfig/);
  assert.doesNotMatch(buildGradle, /signingConfig signingConfigs\.debug/);
});

// 6. Invalid signing configuration blocks release.
test('Part 1 #6: Invalid keystore, bad credentials, or malformed fingerprint blocks release', () => {
  const corruptKeystore = evaluateProductionSigningConfig({
    hasKeystoreBase64: true,
    keystoreDecodedNonEmpty: true,
    keystoreValid: false,
    hasKeystorePassword: true,
    hasKeyAlias: true,
    hasKeyPassword: true,
    expectedCertSha256: VALID_FP,
  });
  assert.equal(corruptKeystore.allowed, false);

  const malformedFp = evaluateProductionSigningConfig({
    hasKeystoreBase64: true,
    keystoreDecodedNonEmpty: true,
    keystoreValid: true,
    hasKeystorePassword: true,
    hasKeyAlias: true,
    hasKeyPassword: true,
    expectedCertSha256: 'NOT_A_VALID_SHA256',
  });
  assert.equal(malformedFp.allowed, false);

  const releaseWorkflow = readRepoFile('.github/workflows/android-apk-release.yml');
  assert.match(releaseWorkflow, /keytool -list -v -keystore/);
  assert.match(releaseWorkflow, /RUNNER_TEMP/);
  assert.match(releaseWorkflow, /chmod 600/);
  assert.match(releaseWorkflow, /trap cleanup EXIT/);
});

// 7. Debug artifact cannot be selected as production artifact.
test('Part 1 #7: Debug or unsigned APK cannot be selected or published as production artifact', () => {
  const debugArtifact = evaluateReleaseArtifact({
    artifactPath: 'android/app/build/outputs/apk/debug/app-debug.apk',
    artifactFilename: 'zmanager-2.5.0-debug.apk',
    nonEmpty: true,
    apksignerVerified: true,
    signerCommonName: 'CN=ZManager Production',
    actualCertSha256: VALID_FP,
    expectedCertSha256: VALID_FP,
    apkPackageId: EXPECTED_ANDROID_APP_ID,
    apkVersionName: '2.5.0',
    apkVersionCode: 21,
    expectedVersionName: '2.5.0',
    expectedVersionCode: 21,
    isDebuggable: false,
  });
  assert.equal(debugArtifact.allowed, false);

  const debugCertApk = evaluateReleaseArtifact({
    artifactPath: 'android/app/build/outputs/apk/release/app-release.apk',
    artifactFilename: 'zmanager-2.5.0-release.apk',
    nonEmpty: true,
    apksignerVerified: true,
    signerCommonName: 'CN=Android Debug, O=Android, C=US',
    actualCertSha256: VALID_FP,
    expectedCertSha256: VALID_FP,
    apkPackageId: EXPECTED_ANDROID_APP_ID,
    apkVersionName: '2.5.0',
    apkVersionCode: 21,
    expectedVersionName: '2.5.0',
    expectedVersionCode: 21,
    isDebuggable: false,
  });
  assert.equal(debugCertApk.allowed, false);

  const debuggableApk = evaluateReleaseArtifact({
    artifactPath: 'android/app/build/outputs/apk/release/app-release.apk',
    artifactFilename: 'zmanager-2.5.0-release.apk',
    nonEmpty: true,
    apksignerVerified: true,
    signerCommonName: 'CN=ZManager Production',
    actualCertSha256: VALID_FP,
    expectedCertSha256: VALID_FP,
    apkPackageId: EXPECTED_ANDROID_APP_ID,
    apkVersionName: '2.5.0',
    apkVersionCode: 21,
    expectedVersionName: '2.5.0',
    expectedVersionCode: 21,
    isDebuggable: true,
  });
  assert.equal(debuggableApk.allowed, false);

  const releaseWorkflow = readRepoFile('.github/workflows/android-apk-release.yml');
  assert.match(releaseWorkflow, /APK_PATH="android\/app\/build\/outputs\/apk\/release\/app-release\.apk"/);
  assert.doesNotMatch(releaseWorkflow, /find android\/app\/build\/outputs\/apk.*-name "\*\.apk"/);
  assert.match(releaseWorkflow, /application-debuggable/);
});

// 8. Wrong signing fingerprint blocks release.
test('Part 1 #8: Wrong signing certificate SHA-256 fingerprint blocks release while matching fingerprint passes', () => {
  assert.equal(normalizeSha256Fingerprint(VALID_FP).length, 64);

  const wrongFp = evaluateReleaseArtifact({
    artifactPath: 'android/app/build/outputs/apk/release/app-release.apk',
    artifactFilename: 'zmanager-2.5.0-release.apk',
    nonEmpty: true,
    apksignerVerified: true,
    signerCommonName: 'CN=ZManager Production',
    actualCertSha256: WRONG_FP,
    expectedCertSha256: VALID_FP,
    apkPackageId: EXPECTED_ANDROID_APP_ID,
    apkVersionName: '2.5.0',
    apkVersionCode: 21,
    expectedVersionName: '2.5.0',
    expectedVersionCode: 21,
    isDebuggable: false,
  });
  assert.equal(wrongFp.allowed, false);
  assert.match(wrongFp.reason || '', /fingerprint/i);

  const validFp = evaluateReleaseArtifact({
    artifactPath: 'android/app/build/outputs/apk/release/app-release.apk',
    artifactFilename: 'zmanager-2.5.0-release.apk',
    nonEmpty: true,
    apksignerVerified: true,
    signerCommonName: 'CN=ZManager Production',
    actualCertSha256: VALID_FP.toLowerCase().replace(/:/g, ''),
    expectedCertSha256: VALID_FP,
    apkPackageId: EXPECTED_ANDROID_APP_ID,
    apkVersionName: '2.5.0',
    apkVersionCode: 21,
    expectedVersionName: '2.5.0',
    expectedVersionCode: 21,
    isDebuggable: false,
  });
  assert.equal(validFp.allowed, true);
});

// 9. Version mismatch, duplicate tag, and versionCode rollback block release.
test('Part 1 #9: Version mismatch, duplicate published tag, and versionCode rollback block release', () => {
  const valid = evaluateVersionConsistency({
    releaseTag: 'v2.5.0',
    packageJsonVersion: '2.5.0',
    packageLockVersion: '2.5.0',
    gradleVersionName: '2.5.0',
    gradleVersionCode: 21,
    applicationId: EXPECTED_ANDROID_APP_ID,
    changelogHasEntry: true,
    readmeReferencesVersion: true,
    alreadyPublishedTags: ['v2.4.1'],
    highestPublishedVersionCode: 20,
  });
  assert.equal(valid.allowed, true);

  const mismatch = evaluateVersionConsistency({
    releaseTag: 'v2.5.1',
    packageJsonVersion: '2.5.0',
    packageLockVersion: '2.5.0',
    gradleVersionName: '2.5.0',
    gradleVersionCode: 21,
    applicationId: EXPECTED_ANDROID_APP_ID,
    changelogHasEntry: true,
    readmeReferencesVersion: true,
    alreadyPublishedTags: [],
    highestPublishedVersionCode: 20,
  });
  assert.equal(mismatch.allowed, false);

  const duplicateTag = evaluateVersionConsistency({
    releaseTag: 'v2.5.0',
    packageJsonVersion: '2.5.0',
    packageLockVersion: '2.5.0',
    gradleVersionName: '2.5.0',
    gradleVersionCode: 21,
    applicationId: EXPECTED_ANDROID_APP_ID,
    changelogHasEntry: true,
    readmeReferencesVersion: true,
    alreadyPublishedTags: ['v2.5.0'],
    highestPublishedVersionCode: 20,
  });
  assert.equal(duplicateTag.allowed, false);

  const rollbackCode = evaluateVersionConsistency({
    releaseTag: 'v2.5.0',
    packageJsonVersion: '2.5.0',
    packageLockVersion: '2.5.0',
    gradleVersionName: '2.5.0',
    gradleVersionCode: 20,
    applicationId: EXPECTED_ANDROID_APP_ID,
    changelogHasEntry: true,
    readmeReferencesVersion: true,
    alreadyPublishedTags: ['v2.4.1'],
    highestPublishedVersionCode: 20,
  });
  assert.equal(rollbackCode.allowed, false);
});

// 10. Release job has only the permissions it needs.
test('Part 1 #10: Workflows enforce least-privilege permissions (contents: write isolated to publish job)', () => {
  const ciWorkflow = readRepoFile('.github/workflows/ci.yml');
  assert.match(ciWorkflow, /permissions:\s*\n\s*contents:\s*read/);
  assert.doesNotMatch(ciWorkflow, /contents:\s*write/);

  const releaseWorkflow = readRepoFile('.github/workflows/android-apk-release.yml');
  const topPerms = extractYamlSection(releaseWorkflow, 'permissions:', 'concurrency:');
  assert.match(topPerms, /contents:\s*read/);
  assert.doesNotMatch(topPerms, /contents:\s*write/);

  const buildJob = extractYamlSection(releaseWorkflow, 'build-and-verify-release:', 'publish-production-release:');
  assert.match(buildJob, /permissions:\s*\n\s*contents:\s*read/);
  assert.doesNotMatch(buildJob, /contents:\s*write/);
  assert.match(buildJob, /environment:\s*production-android-release/);

  const publishJob = extractYamlSection(releaseWorkflow, 'publish-production-release:');
  assert.match(publishJob, /permissions:\s*\n\s*contents:\s*write/);
  assert.match(publishJob, /environment:\s*production-android-release/);
  assert.doesNotMatch(
    publishJob,
    /secrets\.ANDROID_/,
    'Publish job does not need and must not access Android signing secrets'
  );
});

// 11. Pull-request workflows do not receive production signing secrets.
test('Part 1 #11: Pull-request workflows cannot access production signing secrets', () => {
  const prDecision = evaluateReleaseTrigger({
    eventName: 'pull_request',
    refType: 'branch',
    refName: 'fork-pr',
  });
  assert.equal(prDecision.allowed, false);

  const ciWorkflow = readRepoFile('.github/workflows/ci.yml');
  assert.match(ciWorkflow, /pull_request:/);
  assert.doesNotMatch(ciWorkflow, /secrets\.ANDROID_/);
  assert.doesNotMatch(ciWorkflow, /production-android-release/);

  const releaseWorkflow = readRepoFile('.github/workflows/android-apk-release.yml');
  assert.doesNotMatch(releaseWorkflow, /pull_request:/);
  assert.doesNotMatch(releaseWorkflow, /pull_request_target:/);
});

// 12. Failed verification prevents publication.
test('Part 1 #12: Failed signature/metadata verification prevents GitHub Release publication', () => {
  const unsignedApk = evaluateReleaseArtifact({
    artifactPath: 'android/app/build/outputs/apk/release/app-release.apk',
    artifactFilename: 'zmanager-2.5.0-release.apk',
    nonEmpty: true,
    apksignerVerified: false,
    signerCommonName: '',
    actualCertSha256: '',
    expectedCertSha256: VALID_FP,
    apkPackageId: EXPECTED_ANDROID_APP_ID,
    apkVersionName: '2.5.0',
    apkVersionCode: 21,
    expectedVersionName: '2.5.0',
    expectedVersionCode: 21,
    isDebuggable: false,
  });
  assert.equal(unsignedApk.allowed, false);

  const releaseWorkflow = readRepoFile('.github/workflows/android-apk-release.yml');
  const publishJob = extractYamlSection(releaseWorkflow, 'publish-production-release:');
  assert.match(publishJob, /needs:\s*build-and-verify-release/);
  assert.match(publishJob, /needs\.build-and-verify-release\.outputs\.verified\s*==\s*'true'/);
  assert.match(publishJob, /sha256sum -c SHA256SUMS\.txt/);
});
