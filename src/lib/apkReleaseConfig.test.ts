import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function readFile(relPath: string): string {
  const fullPath = path.join(ROOT, relPath);
  assert.ok(fs.existsSync(fullPath), `Expected file to exist: ${relPath}`);
  return fs.readFileSync(fullPath, 'utf8');
}

test('package.json includes Capacitor v7 Android dependencies and APK build scripts', () => {
  const pkg = JSON.parse(readFile('package.json')) as {
    dependencies: Record<string, string>;
    scripts: Record<string, string>;
  };

  const requiredDeps = [
    '@capacitor/core',
    '@capacitor/cli',
    '@capacitor/android',
    '@capacitor/filesystem',
    '@capacitor/app',
    '@capacitor/status-bar',
    '@capacitor/share',
  ];

  for (const dep of requiredDeps) {
    assert.ok(pkg.dependencies[dep], `Missing dependency: ${dep}`);
    assert.match(pkg.dependencies[dep], /^\^?7\./, `Expected ${dep} to be pinned to Capacitor v7 for Node 22 compatibility`);
  }

  assert.equal(pkg.scripts['cap:sync'], 'npm run build && npx cap sync android');
  assert.ok(pkg.scripts['android:apk:debug']?.includes('assembleDebug'));
  assert.ok(pkg.scripts['android:apk:release']?.includes('assembleRelease'));
});

test('capacitor.config.ts defines Android app metadata and webDir', () => {
  const config = readFile('capacitor.config.ts');
  assert.match(config, /appId:\s*'com\.nexus\.filemanager'/);
  assert.match(config, /appName:\s*'Nexus File Manager'/);
  assert.match(config, /webDir:\s*'dist'/);
});

test('Android Gradle project and manifest are configured for signed APK builds', () => {
  const buildGradle = readFile('android/app/build.gradle');
  assert.match(buildGradle, /applicationId\s+"com\.nexus\.filemanager"/);
  assert.match(buildGradle, /ANDROID_VERSION_CODE/);
  assert.match(buildGradle, /ANDROID_VERSION_NAME/);
  assert.match(buildGradle, /signingConfigs\s*\{/);
  assert.match(buildGradle, /ANDROID_KEYSTORE_PATH/);
  assert.match(buildGradle, /ANDROID_KEYSTORE_PASSWORD/);
  assert.match(buildGradle, /ANDROID_KEY_ALIAS/);
  assert.match(buildGradle, /ANDROID_KEY_PASSWORD/);

  assert.ok(fs.existsSync(path.join(ROOT, 'android/gradlew')), 'android/gradlew must exist');

  const manifest = readFile('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /android\.permission\.INTERNET/);
  assert.match(manifest, /android\.permission\.ACCESS_NETWORK_STATE/);
  assert.match(manifest, /android\.permission\.READ_EXTERNAL_STORAGE/);
  assert.match(manifest, /android\.permission\.MANAGE_EXTERNAL_STORAGE/);
});

test('GitHub Actions workflow builds APKs and publishes to GitHub Releases', () => {
  const workflow = readFile('.github/workflows/android-apk-release.yml');
  assert.match(workflow, /tags:\s*\n\s*-\s*'v\*'/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /contents:\s*write/);
  assert.match(workflow, /android-actions\/setup-android@v3/);
  assert.match(workflow, /npx cap sync android/);
  assert.match(workflow, /\.\/gradlew assembleRelease assembleDebug/);
  assert.match(workflow, /SHA256SUMS\.txt/);
  assert.match(workflow, /softprops\/action-gh-release@v2/);
  assert.match(workflow, /release-assets\/\*\.apk/);
  assert.match(workflow, /openssl rand -hex 16/);
  assert.match(workflow, /::add-mask::/);
});
