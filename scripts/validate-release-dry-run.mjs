#!/usr/bin/env node
/**
 * Safe Zero-Publish Release Dry-Run Validator for ZManager.
 *
 * Strictly read-only: NEVER creates Git tags, NEVER publishes a GitHub Release,
 * NEVER signs an APK, and NEVER accesses network APIs or production secrets.
 *
 * Validates:
 *   1. Version parity across package.json, package-lock.json, android/app/build.gradle,
 *      server.ts, CHANGELOG.md, and README.md
 *   2. Positive integer Android versionCode and canonical applicationId
 *   3. Fail-closed Gradle & GitHub Actions release signing guards
 *   4. CI / Release workflow separation & verification gates
 *   5. Repository secret & keystore hygiene scan
 */

import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

const ROOT = process.cwd();
const failures = [];
const checks = [];

function check(label, condition, detail = '') {
  if (condition) {
    checks.push({ label, status: 'PASS', detail });
  } else {
    checks.push({ label, status: 'FAIL', detail });
    failures.push(`${label}${detail ? `: ${detail}` : ''}`);
  }
}

function readUtf8(relPath) {
  const abs = path.join(ROOT, relPath);
  if (!fs.existsSync(abs)) {
    throw new Error(`Required file missing: ${relPath}`);
  }
  return fs.readFileSync(abs, 'utf8');
}

function extractGradleReleaseMeta(buildGradle) {
  const codeBlock = buildGradle.match(/def\s+resolvedVersionCode\s*=[\s\S]*?:\s*([0-9]+)/);
  const nameBlock = buildGradle.match(/def\s+resolvedVersionName\s*=[\s\S]*?:\s*"([^"]+)"/);
  const appIdMatch = buildGradle.match(/applicationId\s+"([^"]+)"/);
  return {
    versionCode: codeBlock ? Number(codeBlock[1]) : NaN,
    versionName: nameBlock ? nameBlock[1] : '',
    applicationId: appIdMatch ? appIdMatch[1] : '',
  };
}

function main() {
  // 1. Canonical metadata extraction
  const pkg = JSON.parse(readUtf8('package.json'));
  const lock = JSON.parse(readUtf8('package-lock.json'));
  const buildGradle = readUtf8('android/app/build.gradle');
  const serverTs = readUtf8('server.ts');
  const changelog = readUtf8('CHANGELOG.md');
  const readme = readUtf8('README.md');
  const ciWorkflow = readUtf8('.github/workflows/ci.yml');
  const releaseWorkflow = readUtf8('.github/workflows/android-apk-release.yml');

  const pkgVersion = String(pkg.version || '').trim();
  const lockVersion = String(lock.version || '').trim();
  const lockRootVersion = String(lock.packages?.['']?.version || '').trim();
  const gradleMeta = extractGradleReleaseMeta(buildGradle);
  const serverVersionMatch = serverTs.match(/const\s+APP_VERSION\s*=\s*'([^']+)'/);
  const serverVersion = serverVersionMatch ? serverVersionMatch[1] : '';

  const semverRe = /^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$/;
  check('Semantic version format', semverRe.test(pkgVersion), `package.json=${pkgVersion}`);
  check(
    'Version parity (package.json / package-lock.json / build.gradle / server.ts)',
    pkgVersion === lockVersion &&
      pkgVersion === lockRootVersion &&
      pkgVersion === gradleMeta.versionName &&
      pkgVersion === serverVersion,
    `pkg=${pkgVersion}, lock=${lockVersion}/${lockRootVersion}, gradle=${gradleMeta.versionName}, server=${serverVersion}`
  );
  check(
    'Android versionCode is positive integer',
    Number.isInteger(gradleMeta.versionCode) && gradleMeta.versionCode > 0,
    `versionCode=${gradleMeta.versionCode}`
  );
  check(
    'Android applicationId matches canonical ID',
    gradleMeta.applicationId === 'com.nexus.filemanager',
    `applicationId=${gradleMeta.applicationId}`
  );
  check(
    'CHANGELOG.md contains current release entry',
    changelog.includes(`## [${pkgVersion}]`),
    `expected ## [${pkgVersion}]`
  );
  check(
    'README.md references current release version',
    readme.includes(`v${pkgVersion}`),
    `expected v${pkgVersion}`
  );

  // 2. Fail-closed Gradle & release workflow guards
  check(
    'Gradle blocks unsigned release builds (fail-closed)',
    buildGradle.includes('gradle.taskGraph.whenReady') &&
      buildGradle.includes('throw new GradleException') &&
      !buildGradle.includes('signingConfig signingConfigs.debug'),
    'android/app/build.gradle'
  );
  check(
    'Release workflow enforces tag-only or guarded dispatch, two-job least privilege, apksigner & aapt2',
    releaseWorkflow.includes("tags:\n      - 'v*'") &&
      releaseWorkflow.includes('confirm_production_release:') &&
      releaseWorkflow.includes('contents: read') &&
      releaseWorkflow.includes('contents: write') &&
      releaseWorkflow.includes('apksigner') &&
      releaseWorkflow.includes('aapt2') &&
      releaseWorkflow.includes('application-debuggable') &&
      !/-debug\.apk/i.test(releaseWorkflow) &&
      !/assembleDebug/.test(releaseWorkflow) &&
      !/keytool -genkeypair/.test(releaseWorkflow),
    '.github/workflows/android-apk-release.yml'
  );
  check(
    'CI workflow stays isolated from release secrets/publishing and runs security + lint checks',
    !releaseWorkflow.includes('publish-branch-release') &&
      !ciWorkflow.includes('softprops/action-gh-release') &&
      !ciWorkflow.includes('secrets.ANDROID_') &&
      ciWorkflow.includes('npm audit --omit=dev') &&
      ciWorkflow.includes('npm run release:dry-run') &&
      ciWorkflow.includes('lintDebug') &&
      ciWorkflow.includes('testDebugUnitTest'),
    '.github/workflows/ci.yml'
  );

  // 2b. Strict YAML 1.2 parsing and schema validation across all GitHub Actions workflows
  const workflowDir = path.join(ROOT, '.github/workflows');
  const workflowFiles = fs
    .readdirSync(workflowDir)
    .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
    .sort();
  const yamlErrors = [];
  for (const wfFile of workflowFiles) {
    try {
      const parsed = YAML.parse(readUtf8(path.join('.github/workflows', wfFile)), { strict: true });
      if (!parsed || typeof parsed !== 'object') {
        yamlErrors.push(`${wfFile}: empty document`);
        continue;
      }
      if (typeof parsed.name !== 'string' || !parsed.name.trim()) {
        yamlErrors.push(`${wfFile}: missing workflow name`);
      }
      if (!parsed.on || typeof parsed.on !== 'object') {
        yamlErrors.push(`${wfFile}: missing 'on' triggers`);
      }
      if (!parsed.jobs || typeof parsed.jobs !== 'object' || Object.keys(parsed.jobs).length === 0) {
        yamlErrors.push(`${wfFile}: missing jobs`);
      }
      if (parsed.permissions?.contents !== 'read') {
        yamlErrors.push(`${wfFile}: top-level permissions.contents must be 'read'`);
      }
    } catch (err) {
      yamlErrors.push(`${wfFile}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  check(
    'All GitHub Actions workflows pass strict YAML 1.2 syntax & schema validation',
    workflowFiles.length >= 3 && yamlErrors.length === 0,
    yamlErrors.length ? yamlErrors.join('; ') : workflowFiles.join(', ')
  );

  const debugReleaseWorkflow = readUtf8('.github/workflows/android-debug-prerelease.yml');
  check(
    'Android Debug Pre-Release workflow enforces prerelease: true, make_latest: false, preview-v* tag, debug filename, and zero production signing secrets',
    debugReleaseWorkflow.includes('prerelease: true') &&
      debugReleaseWorkflow.includes('make_latest: false') &&
      !debugReleaseWorkflow.includes('prerelease: false') &&
      !debugReleaseWorkflow.includes('make_latest: true') &&
      debugReleaseWorkflow.includes('DEBUG_RELEASE_TAG="preview-v${PKG_VERSION}"') &&
      debugReleaseWorkflow.includes('Not Production') &&
      debugReleaseWorkflow.includes('*-debug.apk') &&
      debugReleaseWorkflow.includes('softprops/action-gh-release@v2') &&
      !debugReleaseWorkflow.includes('secrets.ANDROID_') &&
      !debugReleaseWorkflow.includes('production-android-release'),
    '.github/workflows/android-debug-prerelease.yml'
  );

  // 3. Repository secret & keystore hygiene scan
  const forbiddenExt = new Set(['.jks', '.keystore', '.p12', '.pfx', '.pem']);
  const skipDirs = new Set([
    'node_modules',
    'dist',
    '.git',
    'build',
    '.gradle',
    'workspace_data',
    'workspace_storage',
    'public',
  ]);
  const secretFilesFound = [];
  const privateKeyMatches = [];
  const privateKeyRe = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
  const tokenRe = /\b(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk_live_[A-Za-z0-9]{16,})\b/;

  function walk(dirRel) {
    const absDir = path.join(ROOT, dirRel);
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      const childRel = dirRel ? path.join(dirRel, entry.name) : entry.name;
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue;
        if (childRel === 'android/app/src/main/assets/public') continue;
        walk(childRel);
      } else {
        const ext = path.extname(entry.name).toLowerCase();
        if (forbiddenExt.has(ext) && entry.name !== 'debug.keystore') {
          secretFilesFound.push(childRel);
        }
        if (
          /\.(ts|tsx|js|mjs|cjs|java|kt|gradle|yml|yaml|json|xml|properties|sh)$/i.test(entry.name) &&
          entry.name !== 'package-lock.json' &&
          childRel !== 'scripts/validate-release-dry-run.mjs'
        ) {
          const stat = fs.statSync(path.join(ROOT, childRel));
          if (stat.size <= 512 * 1024) {
            const content = fs.readFileSync(path.join(ROOT, childRel), 'utf8');
            if (privateKeyRe.test(content) || tokenRe.test(content)) {
              privateKeyMatches.push(childRel);
            }
          }
        }
      }
    }
  }
  walk('');

  check(
    'No production keystores or certificate archives present in workspace',
    secretFilesFound.length === 0,
    secretFilesFound.length ? secretFilesFound.join(', ') : 'clean'
  );
  check(
    'No embedded private keys or hardcoded secret tokens in source files',
    privateKeyMatches.length === 0,
    privateKeyMatches.length ? privateKeyMatches.join(', ') : 'clean'
  );

  // Print deterministic summary
  console.log(`ZManager Release Dry-Run Validation (v${pkgVersion} / versionCode ${gradleMeta.versionCode})`);
  console.log('Mode: READ-ONLY DRY-RUN (no tag created, no release published, no secrets accessed)');
  for (const item of checks) {
    console.log(`  [${item.status}] ${item.label}${item.detail ? ` (${item.detail})` : ''}`);
  }

  if (failures.length > 0) {
    console.error(`\nRelease dry-run FAILED with ${failures.length} error(s).`);
    process.exit(1);
  }
  console.log(`\nRelease dry-run PASSED (${checks.length}/${checks.length} checks).`);
}

main();
