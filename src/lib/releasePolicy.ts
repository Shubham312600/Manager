/**
 * Deterministic Release Safety Policy Evaluator (Manager Part 1)
 *
 * Encodes the repository's fail-closed Android production release rules so
 * automated regression tests can verify trigger gates, SemVer tag formats,
 * version/versionCode monotonicity, production signing completeness,
 * SHA-256 certificate fingerprint checks, artifact hygiene, and workflow
 * least-privilege permissions without touching real signing secrets.
 */

export const SEMVER_TAG_PATTERN = /^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$/;
export const SHA256_HEX_PATTERN = /^[0-9A-F]{64}$/;
export const EXPECTED_ANDROID_APP_ID = 'com.nexus.filemanager';

export interface ReleaseTriggerInput {
  eventName: 'push' | 'pull_request' | 'workflow_dispatch' | string;
  refType?: 'branch' | 'tag' | string;
  refName?: string;
  fullRef?: string;
  dispatchReleaseTag?: string;
  dispatchConfirmation?: string;
}

export interface PolicyDecision {
  allowed: boolean;
  reason?: string;
  releaseTag?: string;
  expectedVersion?: string;
}

export interface SigningConfigInput {
  hasKeystoreBase64: boolean;
  keystoreDecodedNonEmpty: boolean;
  keystoreValid: boolean;
  hasKeystorePassword: boolean;
  hasKeyAlias: boolean;
  hasKeyPassword: boolean;
  expectedCertSha256: string;
}

export interface VersionConsistencyInput {
  releaseTag: string;
  packageJsonVersion: string;
  packageLockVersion: string;
  gradleVersionName: string;
  gradleVersionCode: number;
  applicationId: string;
  changelogHasEntry: boolean;
  readmeReferencesVersion: boolean;
  alreadyPublishedTags: string[];
  highestPublishedVersionCode: number;
}

export interface ArtifactVerificationInput {
  artifactPath: string;
  artifactFilename: string;
  nonEmpty: boolean;
  apksignerVerified: boolean;
  signerCommonName: string;
  actualCertSha256: string;
  expectedCertSha256: string;
  apkPackageId: string;
  apkVersionName: string;
  apkVersionCode: number;
  expectedVersionName: string;
  expectedVersionCode: number;
  isDebuggable: boolean;
}

export function normalizeSha256Fingerprint(raw: string): string {
  return String(raw || '')
    .replace(/[\s:-]+/g, '')
    .toUpperCase();
}

export function isValidReleaseTag(tag: string): boolean {
  return SEMVER_TAG_PATTERN.test(tag.trim());
}

/**
 * Evaluates whether a GitHub Actions event is permitted to enter the stable
 * production release pipeline.
 * - Ordinary branch pushes (including main/master and feature branches) are rejected.
 * - Pull requests are rejected.
 * - Valid vX.Y.Z tag pushes are allowed.
 * - Guarded workflow_dispatch runs require exact 'RELEASE' confirmation, a valid
 *   SemVer tag, and a protected ref (main, master, or the matching tag).
 */
export function evaluateReleaseTrigger(input: ReleaseTriggerInput): PolicyDecision {
  if (input.eventName === 'pull_request') {
    return {
      allowed: false,
      reason: 'Pull request workflows are never permitted to trigger production releases or access signing secrets.',
    };
  }

  if (input.eventName === 'push') {
    if (input.refType !== 'tag') {
      return {
        allowed: false,
        reason: `Branch push (${input.refName || 'unknown'}) cannot trigger a stable production release.`,
      };
    }
    const tag = (input.refName || '').trim();
    if (!isValidReleaseTag(tag)) {
      return {
        allowed: false,
        reason: `Release tag '${tag}' does not match strict semantic version format vX.Y.Z.`,
      };
    }
    return {
      allowed: true,
      releaseTag: tag,
      expectedVersion: tag.slice(1),
    };
  }

  if (input.eventName === 'workflow_dispatch') {
    if (input.dispatchConfirmation !== 'RELEASE') {
      return {
        allowed: false,
        reason: "Manual production release requires explicit confirmation equal to 'RELEASE'.",
      };
    }
    const tag = (input.dispatchReleaseTag || '').trim();
    if (!isValidReleaseTag(tag)) {
      return {
        allowed: false,
        reason: `Manual dispatch release_tag '${tag}' does not match strict semantic version format vX.Y.Z.`,
      };
    }
    const allowedRefs = new Set(['refs/heads/main', 'refs/heads/master', `refs/tags/${tag}`]);
    if (!input.fullRef || !allowedRefs.has(input.fullRef)) {
      return {
        allowed: false,
        reason: `Manual production release cannot be dispatched from unprotected ref '${input.fullRef || 'unknown'}'.`,
      };
    }
    return {
      allowed: true,
      releaseTag: tag,
      expectedVersion: tag.slice(1),
    };
  }

  return {
    allowed: false,
    reason: `Unsupported trigger '${input.eventName}' for production release.`,
  };
}

/**
 * Fail-closed evaluation of production signing readiness.
 * Never returns a debug fallback mode.
 */
export function evaluateProductionSigningConfig(input: SigningConfigInput): PolicyDecision {
  const missingCategories: string[] = [];

  if (!input.hasKeystoreBase64) {
    missingCategories.push('keystore archive');
  }
  if (!input.hasKeystorePassword || !input.hasKeyAlias || !input.hasKeyPassword) {
    missingCategories.push('keystore signing credentials');
  }
  const normalizedExpected = normalizeSha256Fingerprint(input.expectedCertSha256);
  if (!normalizedExpected) {
    missingCategories.push('expected production certificate SHA-256 fingerprint');
  }

  if (missingCategories.length > 0) {
    return {
      allowed: false,
      reason: `Fail-closed: missing signing configuration category (${missingCategories.join(', ')}). Debug fallback is forbidden.`,
    };
  }

  if (!SHA256_HEX_PATTERN.test(normalizedExpected)) {
    return {
      allowed: false,
      reason: 'Expected production certificate fingerprint must be a valid 64-character SHA-256 hex digest.',
    };
  }

  if (!input.keystoreDecodedNonEmpty || !input.keystoreValid) {
    return {
      allowed: false,
      reason: 'Production keystore is invalid, corrupt, or credentials/alias do not match.',
    };
  }

  return { allowed: true };
}

/**
 * Validates version parity across all authoritative files, rejects duplicate
 * published tags, and blocks versionCode rollbacks.
 */
export function evaluateVersionConsistency(input: VersionConsistencyInput): PolicyDecision {
  if (!isValidReleaseTag(input.releaseTag)) {
    return { allowed: false, reason: `Invalid release tag '${input.releaseTag}'.` };
  }
  const expectedVersion = input.releaseTag.slice(1);

  if (input.applicationId !== EXPECTED_ANDROID_APP_ID) {
    return {
      allowed: false,
      reason: `Unexpected applicationId '${input.applicationId}' (expected '${EXPECTED_ANDROID_APP_ID}').`,
    };
  }

  if (!Number.isInteger(input.gradleVersionCode) || input.gradleVersionCode <= 0) {
    return { allowed: false, reason: 'Android versionCode must be a positive integer.' };
  }

  if (
    input.packageJsonVersion !== expectedVersion ||
    input.packageLockVersion !== expectedVersion ||
    input.gradleVersionName !== expectedVersion
  ) {
    return {
      allowed: false,
      reason: `Version mismatch across authoritative sources (tag=${expectedVersion}, package.json=${input.packageJsonVersion}, package-lock.json=${input.packageLockVersion}, build.gradle=${input.gradleVersionName}).`,
    };
  }

  if (!input.changelogHasEntry || !input.readmeReferencesVersion) {
    return {
      allowed: false,
      reason: `Documentation missing release version ${expectedVersion} in CHANGELOG.md or README.md.`,
    };
  }

  if (input.alreadyPublishedTags.includes(input.releaseTag)) {
    return {
      allowed: false,
      reason: `Release tag '${input.releaseTag}' is already published; duplicate stable releases are blocked.`,
    };
  }

  if (input.gradleVersionCode <= input.highestPublishedVersionCode) {
    return {
      allowed: false,
      reason: `Android versionCode rollback or reuse blocked (current=${input.gradleVersionCode}, highestPublished=${input.highestPublishedVersionCode}).`,
    };
  }

  return { allowed: true, releaseTag: input.releaseTag, expectedVersion };
}

/**
 * Evaluates whether a built APK artifact is eligible for stable GitHub Release
 * publication. Blocks debug/unsigned artifacts, wrong fingerprints, debuggable
 * manifests, or mismatched package/version metadata.
 */
export function evaluateReleaseArtifact(input: ArtifactVerificationInput): PolicyDecision {
  if (!input.nonEmpty) {
    return { allowed: false, reason: 'Release APK file is missing or empty.' };
  }

  const lowerPath = input.artifactPath.toLowerCase();
  const lowerName = input.artifactFilename.toLowerCase();
  if (
    lowerPath.includes('debug') ||
    lowerPath.includes('unsigned') ||
    lowerName.includes('debug') ||
    lowerName.includes('unsigned')
  ) {
    return {
      allowed: false,
      reason: `Debug or unsigned artifact cannot be selected as a production release (${input.artifactFilename}).`,
    };
  }

  if (!input.apksignerVerified) {
    return { allowed: false, reason: 'APK cryptographic signature verification failed.' };
  }

  if (/android\s+debug/i.test(input.signerCommonName)) {
    return { allowed: false, reason: 'APK is signed with an Android Debug certificate.' };
  }

  const actualFp = normalizeSha256Fingerprint(input.actualCertSha256);
  const expectedFp = normalizeSha256Fingerprint(input.expectedCertSha256);
  if (!SHA256_HEX_PATTERN.test(actualFp) || !SHA256_HEX_PATTERN.test(expectedFp) || actualFp !== expectedFp) {
    return {
      allowed: false,
      reason: 'APK signing certificate SHA-256 fingerprint does not match expected production certificate.',
    };
  }

  if (input.apkPackageId !== EXPECTED_ANDROID_APP_ID) {
    return { allowed: false, reason: `APK applicationId '${input.apkPackageId}' mismatch.` };
  }

  if (input.apkVersionName !== input.expectedVersionName || input.apkVersionCode !== input.expectedVersionCode) {
    return { allowed: false, reason: 'APK manifest versionName or versionCode does not match release metadata.' };
  }

  if (input.isDebuggable) {
    return { allowed: false, reason: 'Release APK has android:debuggable=true.' };
  }

  return { allowed: true };
}
