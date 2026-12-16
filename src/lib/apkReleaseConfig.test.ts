import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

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
    assert.match(
      pkg.dependencies[dep],
      /^\^?7\./,
      `Expected ${dep} to be pinned to Capacitor v7 for Node 22 compatibility`
    );
  }

  assert.equal(pkg.scripts['cap:sync'], 'npm run build && npx cap sync android');
  assert.equal(pkg.scripts['release:dry-run'], 'node scripts/validate-release-dry-run.mjs');
  assert.ok(pkg.scripts['android:apk:debug']?.includes('assembleDebug'));
  assert.ok(pkg.scripts['android:apk:release']?.includes('assembleRelease'));
  assert.ok(fs.existsSync(path.join(ROOT, 'package-lock.json')), 'package-lock.json should exist for reproducible npm ci builds');
  assert.ok(fs.existsSync(path.join(ROOT, 'scripts/validate-release-dry-run.mjs')), 'Zero-publish release dry-run script must exist');

  const fullPkg = JSON.parse(readFile('package.json')) as {
    version: string;
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
  };
  const lock = JSON.parse(readFile('package-lock.json')) as {
    version: string;
    packages: Record<
      string,
      {
        version?: string;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      }
    >;
  };
  const rootLock = lock.packages[''];
  assert.ok(rootLock, 'package-lock.json must contain root package entry');
  assert.equal(lock.version, fullPkg.version, 'package-lock.json version must match package.json');
  assert.equal(rootLock.version, fullPkg.version, 'package-lock.json root entry version must match package.json');
  for (const [dep, range] of Object.entries(fullPkg.dependencies)) {
    assert.equal(
      rootLock.dependencies?.[dep],
      range,
      `Dependency ${dep} must match between package.json and package-lock.json`
    );
    assert.ok(
      lock.packages[`node_modules/${dep}`],
      `Resolved entry node_modules/${dep} must exist in package-lock.json`
    );
  }
  for (const [dep, range] of Object.entries(fullPkg.devDependencies)) {
    assert.equal(
      rootLock.devDependencies?.[dep],
      range,
      `DevDependency ${dep} must match between package.json and package-lock.json`
    );
    assert.ok(
      lock.packages[`node_modules/${dep}`],
      `Resolved entry node_modules/${dep} must exist in package-lock.json`
    );
  }
});

test('capacitor.config.ts defines Android app metadata, ZManager branding, and webDir', () => {
  const config = readFile('capacitor.config.ts');
  assert.match(config, /appId:\s*'com\.nexus\.filemanager'/);
  assert.match(config, /appName:\s*'ZManager'/);
  assert.match(config, /webDir:\s*'dist'/);

  const stringsXml = readFile('android/app/src/main/res/values/strings.xml');
  assert.match(stringsXml, /<string name="app_name">ZManager<\/string>/);
  assert.match(stringsXml, /<string name="title_activity_main">ZManager<\/string>/);

  const bgXml = readFile('android/app/src/main/res/values/ic_launcher_background.xml');
  assert.match(bgXml, /#090318/);

  assert.ok(fs.existsSync(path.join(ROOT, 'public/zmanager-icon.png')), 'ZManager web icon must exist');
  assert.ok(
    fs.existsSync(path.join(ROOT, 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png')),
    'Android adaptive foreground launcher icon must exist'
  );
});

test('Android Gradle project, FileProvider paths, and manifest are configured for signed APK builds', () => {
  const buildGradle = readFile('android/app/build.gradle');
  assert.match(buildGradle, /applicationId\s+"com\.nexus\.filemanager"/);
  assert.match(buildGradle, /ANDROID_VERSION_CODE/);
  assert.match(buildGradle, /ANDROID_VERSION_NAME/);
  assert.match(buildGradle, /versionCode\s*=\s*resolvedVersionCode/);
  assert.match(buildGradle, /versionName\s*=\s*resolvedVersionName/);
  assert.doesNotMatch(
    buildGradle,
    /versionCode\s+\(/,
    'versionCode must not use Groovy method-call parens with chained .toInteger() which evaluates to null'
  );
  assert.match(buildGradle, /signingConfigs\s*\{/);
  assert.match(buildGradle, /if\s*\(hasReleaseSigningConfig\)/);
  assert.match(buildGradle, /gradle\.taskGraph\.whenReady/);
  assert.match(buildGradle, /throw new GradleException/);
  assert.match(buildGradle, /ANDROID_KEYSTORE_PATH/);
  assert.match(buildGradle, /ANDROID_KEYSTORE_PASSWORD/);
  assert.match(buildGradle, /ANDROID_KEY_ALIAS/);
  assert.match(buildGradle, /ANDROID_KEY_PASSWORD/);

  assert.ok(fs.existsSync(path.join(ROOT, 'android/gradlew')), 'android/gradlew must exist');
  assert.ok(
    fs.existsSync(path.join(ROOT, 'android/gradle/wrapper/gradle-wrapper.jar')),
    'gradle-wrapper.jar must exist'
  );

  const gradleProps = readFile('android/gradle.properties');
  assert.match(gradleProps, /Xmx2048m/);

  const filePaths = readFile('android/app/src/main/res/xml/file_paths.xml');
  const filePathsNoComments = filePaths.replace(/<!--[\s\S]*?-->/g, '');
  assert.match(filePathsNoComments, /<files-path/);
  assert.match(filePathsNoComments, /<external-files-path/);
  assert.match(filePathsNoComments, /<external-cache-path/);
  assert.doesNotMatch(
    filePathsNoComments,
    /<root-path/,
    'FileProvider must NOT expose the unrestricted filesystem via <root-path>'
  );

  const manifest = readFile('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /android\.permission\.INTERNET/);
  assert.match(manifest, /android\.permission\.ACCESS_NETWORK_STATE/);
  assert.match(manifest, /android\.permission\.READ_EXTERNAL_STORAGE/);
  assert.match(manifest, /android\.permission\.MANAGE_EXTERNAL_STORAGE/);
  assert.match(manifest, /android:allowBackup="false"/);
  assert.match(manifest, /android:networkSecurityConfig="@xml\/network_security_config"/);
  assert.match(manifest, /<queries>/);
  assert.doesNotMatch(
    manifest,
    /android:usesCleartextTraffic="true"/,
    'Manifest must not enable global cleartext traffic'
  );

  const netSec = readFile('android/app/src/main/res/xml/network_security_config.xml');
  assert.match(netSec, /cleartextTrafficPermitted="false"/);
  assert.doesNotMatch(
    netSec,
    /cleartextTrafficPermitted="true"/,
    'Release network_security_config.xml must not contain any cleartextTrafficPermitted="true" exception'
  );

  const debugNetSec = readFile('android/app/src/debug/res/xml/network_security_config.xml');
  assert.match(debugNetSec, /cleartextTrafficPermitted="false"/);
  assert.match(debugNetSec, /10\.0\.2\.2/);
});

test('GitHub Actions strictly separates CI verification (debug artifact only) from fail-closed signed tag Releases', () => {
  const ciWorkflow = readFile('.github/workflows/ci.yml');
  assert.match(ciWorkflow, /pull_request:/);
  assert.match(ciWorkflow, /push:/);
  assert.match(ciWorkflow, /npm ci/);
  assert.match(ciWorkflow, /npm run lint/);
  assert.match(ciWorkflow, /npm test/);
  assert.match(ciWorkflow, /npx eslint firestore\.rules/);
  assert.match(ciWorkflow, /npm audit --omit=dev/);
  assert.match(ciWorkflow, /npm run release:dry-run/);
  assert.match(ciWorkflow, /npm run build/);
  assert.match(ciWorkflow, /npx cap sync android/);
  assert.match(ciWorkflow, /\.\/gradlew testDebugUnitTest lintDebug assembleDebug --no-daemon/);
  assert.match(ciWorkflow, /actions\/upload-artifact@v4/);
  assert.doesNotMatch(
    ciWorkflow,
    /softprops\/action-gh-release/,
    'CI workflow must NEVER publish a GitHub Release'
  );
  assert.doesNotMatch(
    ciWorkflow,
    /secrets\.ANDROID_/,
    'CI workflow must NEVER reference production signing secrets'
  );

  const releaseWorkflow = readFile('.github/workflows/android-apk-release.yml');
  assert.doesNotMatch(
    releaseWorkflow,
    /publish-branch-release/,
    'Release workflow must not contain legacy publish-branch-release job'
  );
  assert.doesNotMatch(
    releaseWorkflow,
    /on:\s*\n\s*push:\s*\n\s*branches:/,
    'Release workflow must NOT automatically publish releases on branch pushes'
  );
  assert.match(releaseWorkflow, /tags:\s*\n\s*-\s*'v\*'/);
  assert.match(releaseWorkflow, /workflow_dispatch:/);
  assert.match(releaseWorkflow, /confirm_production_release:/);
  assert.match(releaseWorkflow, /environment:\s*production-android-release/);
  assert.match(releaseWorkflow, /contents:\s*read/);
  assert.match(releaseWorkflow, /contents:\s*write/);
  assert.match(releaseWorkflow, /ANDROID_SIGNING_CERT_SHA256/);
  assert.match(releaseWorkflow, /android-actions\/setup-android@v3/);
  assert.match(releaseWorkflow, /packages:\s*'platform-tools build-tools;35\.0\.0 platforms;android-35'/);
  assert.match(releaseWorkflow, /resolvedVersionName/);
  assert.match(releaseWorkflow, /resolvedVersionCode/);
  assert.match(releaseWorkflow, /npm ci/);
  assert.match(releaseWorkflow, /npx eslint firestore\.rules/);
  assert.match(releaseWorkflow, /npm audit --omit=dev/);
  assert.match(releaseWorkflow, /npm run release:dry-run/);
  assert.match(releaseWorkflow, /npx cap sync android/);
  assert.match(releaseWorkflow, /\.\/gradlew testDebugUnitTest assembleRelease --no-daemon/);
  assert.match(releaseWorkflow, /apksigner/);
  assert.match(releaseWorkflow, /verify --verbose --print-certs/);
  assert.match(releaseWorkflow, /aapt2/);
  assert.match(releaseWorkflow, /SHA256SUMS\.txt/);
  assert.match(releaseWorkflow, /VERIFICATION_REPORT\.txt/);
  assert.match(releaseWorkflow, /CHANGELOG\.md/);
  assert.match(releaseWorkflow, /README\.md/);
  assert.match(releaseWorkflow, /softprops\/action-gh-release@v2/);
  assert.match(releaseWorkflow, /tr -d '\[:space:\]' \| base64 --decode/);
  assert.match(releaseWorkflow, /zmanager-\$\{ANDROID_VERSION_NAME\}-release\.apk/);
  assert.doesNotMatch(
    releaseWorkflow,
    /-debug\.apk/i,
    'Release workflow must never fall back to or publish a Debug APK'
  );
  assert.doesNotMatch(
    releaseWorkflow,
    /assembleDebug/,
    'Release workflow must never invoke assembleDebug'
  );
  assert.doesNotMatch(
    releaseWorkflow,
    /keytool -genkeypair/,
    'Release workflow must never generate ephemeral release signing keys'
  );
  assert.match(
    releaseWorkflow,
    /!rel\.prerelease/,
    'Release workflow versionCode rollback guard must exclude preview pre-releases'
  );
  assert.match(
    releaseWorkflow,
    /target_commitish:\s*\$\{\{\s*github\.sha\s*\}\}/,
    'Release workflow must pin published tag to exact verified commit SHA'
  );
});

test('All GitHub Actions workflows pass strict YAML 1.2 parsing, valid schema, and Debug Preview Pre-Release isolation', () => {
  const workflowDir = path.join(ROOT, '.github/workflows');
  const workflowFiles = fs
    .readdirSync(workflowDir)
    .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
    .sort();

  assert.ok(
    workflowFiles.includes('ci.yml') &&
      workflowFiles.includes('android-apk-release.yml') &&
      workflowFiles.includes('android-debug-prerelease.yml'),
    `Expected all 3 workflow files, found: ${workflowFiles.join(', ')}`
  );

  for (const wfFile of workflowFiles) {
    const raw = readFile(path.join('.github/workflows', wfFile));
    const parsed = YAML.parse(raw, { strict: true }) as {
      name?: string;
      on?: Record<string, unknown>;
      permissions?: Record<string, string>;
      jobs?: Record<string, { runs_on?: string; 'runs-on'?: string; steps?: unknown[] }>;
    };
    assert.ok(parsed && typeof parsed === 'object', `${wfFile} must parse to a YAML object`);
    assert.ok(typeof parsed.name === 'string' && parsed.name.trim().length > 0, `${wfFile} must define a workflow name`);
    assert.ok(parsed.on && typeof parsed.on === 'object', `${wfFile} must define valid 'on' triggers`);
    assert.equal(parsed.permissions?.contents, 'read', `${wfFile} must set top-level permissions.contents to read`);
    const jobEntries = Object.entries(parsed.jobs || {});
    assert.ok(jobEntries.length >= 1, `${wfFile} must define at least one job`);
    for (const [jobId, job] of jobEntries) {
      assert.ok(job['runs-on'], `${wfFile} job '${jobId}' must define runs-on`);
      assert.ok(Array.isArray(job.steps) && job.steps.length > 0, `${wfFile} job '${jobId}' must define steps`);
    }
  }

  const debugReleaseWorkflow = readFile('.github/workflows/android-debug-prerelease.yml');
  assert.match(debugReleaseWorkflow, /DEBUG_RELEASE_TAG="preview-v\$\{PKG_VERSION\}"/);
  assert.match(debugReleaseWorkflow, /prerelease:\s*true/);
  assert.match(debugReleaseWorkflow, /make_latest:\s*false/);
  assert.doesNotMatch(
    debugReleaseWorkflow,
    /prerelease:\s*false/,
    'Debug preview workflow must NEVER publish a non-prerelease'
  );
  assert.doesNotMatch(
    debugReleaseWorkflow,
    /make_latest:\s*true/,
    'Debug preview workflow must NEVER mark a debug APK as Latest Release'
  );
  assert.match(debugReleaseWorkflow, /Not Production/);
  assert.match(debugReleaseWorkflow, /target_commitish:\s*\$\{\{\s*github\.sha\s*\}\}/);
  assert.match(debugReleaseWorkflow, /softprops\/action-gh-release@v2/);
  assert.match(debugReleaseWorkflow, /sha256sum -c SHA256SUMS\.txt/);
  assert.doesNotMatch(
    debugReleaseWorkflow,
    /secrets\.ANDROID_/,
    'Android debug pre-release workflow must NEVER access production signing secrets'
  );
  assert.doesNotMatch(
    debugReleaseWorkflow,
    /production-android-release/,
    'Android debug pre-release workflow must NEVER reference production-android-release environment'
  );
});

test('Server enforces authentication, Capacitor Android CORS origins, and .gitignore protects secrets', () => {
  const serverCode = readFile('server.ts');
  assert.match(serverCode, /https:\/\/localhost/);
  assert.match(serverCode, /capacitor:\/\/localhost/);
  assert.match(serverCode, /Access-Control-Allow-Origin/);
  assert.match(serverCode, /requireAuth/);
  assert.match(serverCode, /requireAdmin/);

  const gitignore = readFile('.gitignore');
  assert.match(gitignore, /workspace_data\//);
  assert.match(gitignore, /\*\.jks/);
  assert.match(gitignore, /\*\.keystore/);
  assert.match(gitignore, /\*\.p12/);
  assert.match(gitignore, /\*\.pfx/);
});

test('Version bumped to 2.10.0 (versionCode 28) and hardened Android bridge, SAF/DocumentFile sync/indexing, Keystore/Jetpack Biometric vault, OriginValidator, WorkManager, MediaStore, PackageManager, DeviceDiagnostics, 3-Mode LanShareServer, Cloud Storage, SFTP/FTPS/FTP, OneDrive/Dropbox/S3, APK Crypto Verifier, Deep DEX Inspector, 7z-wasm Archives, PDF Studio, Directory Virtualization, and 79 Tools are configured', () => {
  const pkg = JSON.parse(readFile('package.json')) as {
    version: string;
    dependencies: Record<string, string>;
  };
  assert.equal(pkg.version, '2.10.0');
  assert.ok(pkg.dependencies['pdfjs-dist'], 'pdfjs-dist must be installed for offline Android PDF rendering');
  assert.ok(pkg.dependencies['pdf-lib'], 'pdf-lib must be installed for PDF editing and saving');
  assert.ok(pkg.dependencies['exceljs'], 'exceljs must be installed for spreadsheet reading and saving');
  assert.ok(pkg.dependencies['7z-wasm'], '7z-wasm must be installed for real 7Z, BZIP2, XZ, TAR.BZ2, and TAR.XZ archive support');
  assert.ok(pkg.dependencies['ssh2'], 'ssh2 must be installed for real SFTP (SSH) provider support');
  assert.ok(pkg.dependencies['basic-ftp'], 'basic-ftp must be installed for real FTPS/FTP protocol support');
  assert.equal(pkg.dependencies['xlsx'], undefined, 'vulnerable xlsx dependency must be completely removed');
  assert.match(pkg.dependencies['tar'] || '', /^(\^|~)?8\.(1\.[89]|[2-9]\.|[1-9]\d\.)/, 'tar must be patched (>=8.1.8)');
  assert.match(pkg.dependencies['multer'] || '', /^(\^|~)?2\./, 'multer must be upgraded to 2.x');

  const buildGradle = readFile('android/app/build.gradle');
  assert.match(buildGradle, /:\s*"2\.10\.0"/);
  assert.match(buildGradle, /:\s*28\b/);
  assert.match(buildGradle, /buildFeatures\s*\{[\s\S]*buildConfig\s+true[\s\S]*\}/);
  assert.match(buildGradle, /unitTests\.returnDefaultValues\s*=\s*true/);
  assert.match(buildGradle, /androidx\.activity:activity/);
  assert.match(buildGradle, /androidx\.annotation:annotation/);
  assert.match(buildGradle, /androidx\.core:core:/);
  assert.match(buildGradle, /androidx\.webkit:webkit/);
  assert.match(buildGradle, /androidx\.work:work-runtime/);
  assert.match(buildGradle, /androidx\.work:work-testing/);
  assert.match(buildGradle, /androidx\.biometric:biometric/);
  assert.match(buildGradle, /androidx\.documentfile:documentfile/);
  assert.doesNotMatch(
    buildGradle,
    /signingConfig signingConfigs\.debug/,
    'Release buildType must not silently fall back to debug signing'
  );

  const variablesGradle = readFile('android/variables.gradle');
  assert.match(variablesGradle, /androidxWorkVersion\s*=/);
  assert.match(variablesGradle, /androidxBiometricVersion\s*=/);
  assert.match(variablesGradle, /androidxDocumentFileVersion\s*=/);

  const manifest = readFile('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /android\.permission\.READ_MEDIA_VISUAL_USER_SELECTED/);
  assert.match(manifest, /android:dataExtractionRules="@xml\/data_extraction_rules"/);

  // Verify real native Android WorkManager & MediaStore Java classes and JVM tests exist
  const workerJava = readFile('android/app/src/main/java/com/nexus/filemanager/BackgroundSyncWorker.java');
  assert.match(workerJava, /extends Worker/);
  assert.match(workerJava, /ERROR_PROVIDER_UNAVAILABLE/);
  assert.match(workerJava, /ERROR_PERMISSION_REVOKED/);
  assert.match(workerJava, /setProgressAsync/);
  assert.match(workerJava, /countReadableSafItemsBounded/);
  assert.match(workerJava, /validateAndExtractConfinedHrefPath/);
  assert.match(workerJava, /downloadToSafStreamingAtomic/);
  assert.match(workerJava, /uploadSafFileStreaming/);

  const safJava = readFile('android/app/src/main/java/com/nexus/filemanager/SafStorageManager.java');
  assert.match(safJava, /resolveNonOverwritingLocalFile/);

  const virtualListTs = readFile('src/lib/virtualList.ts');
  assert.match(virtualListTs, /computeVirtualWindow/);
  assert.match(virtualListTs, /VIRTUALIZATION_THRESHOLD/);

  const schedulerJava = readFile('android/app/src/main/java/com/nexus/filemanager/SyncWorkScheduler.java');
  assert.match(schedulerJava, /enqueueUniquePeriodicWork/);
  assert.match(schedulerJava, /enqueueUniqueWork/);
  assert.match(schedulerJava, /BackoffPolicy\.EXPONENTIAL/);
  assert.match(schedulerJava, /NetworkType\.UNMETERED/);

  const mediaIndexerJava = readFile('android/app/src/main/java/com/nexus/filemanager/MediaStoreIndexer.java');
  assert.match(mediaIndexerJava, /MediaStore\.Images\.Media/);
  assert.match(mediaIndexerJava, /MediaStore\.Video\.Media/);
  assert.match(mediaIndexerJava, /MediaStore\.Audio\.Media/);
  assert.match(mediaIndexerJava, /MediaStore\.Downloads/);
  assert.match(mediaIndexerJava, /QUERY_ARG_LIMIT/);
  assert.match(mediaIndexerJava, /READ_MEDIA_VISUAL_USER_SELECTED/);

  const androidUnitTest = readFile('android/app/src/test/java/com/nexus/filemanager/WorkManagerAndMediaStoreTest.java');
  assert.match(androidUnitTest, /testSyncWorkSchedulerUniqueNamingAndIntervalClamping/);
  assert.match(androidUnitTest, /testMediaStoreApiLevelPermissionMatrix/);

  const mainActivity = readFile('android/app/src/main/java/com/nexus/filemanager/MainActivity.java');
  assert.match(mainActivity, /setOnApplyWindowInsetsListener/);
  assert.match(mainActivity, /WindowInsetsCompat\.Type\.systemBars/);
  assert.match(mainActivity, /setAcceptThirdPartyCookies\([^,]+,\s*false\)/);
  assert.match(mainActivity, /setAllowFileAccess\(false\)/);
  assert.match(mainActivity, /setAllowContentAccess\(false\)/);
  assert.match(mainActivity, /setSupportMultipleWindows\(false\)/);
  assert.match(mainActivity, /isTrustedWebViewOrigin/);
  assert.match(mainActivity, /resolveApprovedLocalFile/);
  assert.match(mainActivity, /queryCompatibleApps/);
  assert.match(mainActivity, /queryIntentActivities/);
  assert.match(mainActivity, /openFileWithSpecificApp/);
  assert.match(mainActivity, /ACTION_OPEN_DOCUMENT_TREE/);
  assert.match(mainActivity, /takePersistableUriPermission/);
  assert.match(mainActivity, /StatFs/);
  assert.match(mainActivity, /isExternalStorageManager/);
  assert.match(mainActivity, /ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION/);
  assert.match(mainActivity, /addJavascriptInterface\(.+NexusNative/);
  assert.match(mainActivity, /openFileWithApp/);
  assert.match(mainActivity, /shareFile/);
  assert.match(mainActivity, /FileProvider\.getUriForFile/);
  assert.match(mainActivity, /getDetailedProperties/);
  assert.match(mainActivity, /modifyFileTime/);
  assert.match(mainActivity, /changeFilePermissions/);
  assert.match(mainActivity, /changeFileOwner/);
  assert.match(mainActivity, /scheduleBackgroundSync/);
  assert.match(mainActivity, /cancelBackgroundSync/);
  assert.match(mainActivity, /getBackgroundSyncJobs/);
  assert.match(mainActivity, /queryMediaStoreCategory/);
  assert.match(mainActivity, /requestMediaStorePermissions/);
  assert.match(mainActivity, /nexus-media-permissions-updated/);
  assert.match(mainActivity, /inspectLocalApk/);
  assert.match(mainActivity, /listInstalledApps/);
  assert.match(mainActivity, /launchInstalledApp/);
  assert.match(mainActivity, /openAppSystemSettings/);
  assert.match(mainActivity, /shareInstalledAppApk/);
  assert.match(mainActivity, /startLanShare/);
  assert.match(mainActivity, /startLanShareWithMode/);
  assert.match(mainActivity, /stopLanShare/);
  assert.match(mainActivity, /getLanShareStatus/);
  assert.match(mainActivity, /getVaultDeviceSecurityStatus/);
  assert.match(mainActivity, /getDeviceDiagnostics/);
  assert.match(mainActivity, /installApkWithConfirmation/);
  assert.match(mainActivity, /onReceivedSslError/);
  assert.match(mainActivity, /evaluateBridgeOriginTrust/);

  const deviceDiagJava = readFile('android/app/src/main/java/com/nexus/filemanager/DeviceDiagnosticsManager.java');
  assert.match(deviceDiagJava, /collectDiagnostics/);
  assert.match(deviceDiagJava, /evaluateApkCompatibility/);

  const part5JavaTest = readFile('android/app/src/test/java/com/nexus/filemanager/Part5DiagnosticsAndApkTest.java');
  assert.match(part5JavaTest, /compatibilityEvaluationFlagsHigherMinSdk/);

  const originValidatorJava = readFile('android/app/src/main/java/com/nexus/filemanager/OriginValidator.java');
  assert.match(originValidatorJava, /evaluateBridgeOriginTrust/);
  assert.match(originValidatorJava, /isAllowedNavigationUrl/);

  const lanShareJava = readFile('android/app/src/main/java/com/nexus/filemanager/LanShareServer.java');
  assert.match(lanShareJava, /SecureRandom/);
  assert.match(lanShareJava, /MessageDigest\.isEqual/);
  assert.match(lanShareJava, /getCanonicalFile/);
  assert.match(lanShareJava, /Content-Security-Policy:\s*sandbox/);
  assert.match(lanShareJava, /Content-Disposition:\s*attachment/);
  assert.match(lanShareJava, /MODE_SEND_ONLY/);
  assert.match(lanShareJava, /MODE_RECEIVE_ONLY/);
  assert.match(lanShareJava, /MODE_TWO_WAY/);
  assert.match(lanShareJava, /X-Content-SHA256/i);
  assert.match(lanShareJava, /startForLoopbackTest/);

  const apkInspectorJava = readFile('android/app/src/main/java/com/nexus/filemanager/ApkInspector.java');
  assert.match(apkInspectorJava, /getPackageArchiveInfo/);
  assert.match(apkInspectorJava, /GET_SIGNING_CERTIFICATES/);
  assert.match(apkInspectorJava, /launchSystemApkInstaller/);

  const installedAppsJava = readFile('android/app/src/main/java/com/nexus/filemanager/InstalledAppsManager.java');
  assert.match(installedAppsJava, /ACTION_MAIN/);
  assert.match(installedAppsJava, /CATEGORY_LAUNCHER/);
  assert.match(installedAppsJava, /ACTION_APPLICATION_DETAILS_SETTINGS/);

  const toolsHubCode = readFile('src/components/ToolsHubView.tsx');
  assert.match(toolsHubCode, /TOOL_REGISTRY/);
  assert.match(toolsHubCode, /ToolsCustomizeModal/);
  assert.match(toolsHubCode, /ApkToolsWorkspace/);
  assert.match(toolsHubCode, /SecurityToolsWorkspace/);

  const standaloneCode = readFile('src/lib/standaloneStorage.ts');
  assert.doesNotMatch(standaloneCode, /Welcome\.md/, 'Must not seed dummy Welcome.md file');
  assert.match(standaloneCode, /getNativeFileUri/);
  assert.match(standaloneCode, /readRawFileData/);
  assert.match(standaloneCode, /modifyFileTime/);
  assert.match(standaloneCode, /updateFilePermissions/);
  assert.match(standaloneCode, /updateFileOwner/);

  const serverCode = readFile('server.ts');
  assert.match(serverCode, /\/api\/files\/modify-time/);
  assert.match(serverCode, /\/api\/files\/permissions/);
  assert.match(serverCode, /\/api\/files\/owner/);

  const serverStorageCode = readFile('server/lib/storageService.ts');
  assert.doesNotMatch(serverStorageCode, /Report_v1\.md/, 'Must not seed dummy Report_v1.md file');

  const capConfig = readFile('capacitor.config.ts');
  assert.match(capConfig, /hostname:\s*'arched-axle-n6t0w\.web\.app'/);
  assert.match(capConfig, /androidScheme:\s*'https'/);
  assert.match(capConfig, /cleartext:\s*isCapacitorDevMode/);
  assert.match(capConfig, /allowMixedContent:\s*false/);
  assert.match(capConfig, /webContentsDebuggingEnabled:\s*isCapacitorDevMode/);
  assert.match(capConfig, /allowNavigation/);
  assert.match(capConfig, /accounts\.google\.com/);
  assert.match(capConfig, /arched-axle-n6t0w\.firebaseapp\.com/);
  assert.doesNotMatch(capConfig, /accounts\.youtube\.com/);

  const firebaseCode = readFile('src/lib/firebase.ts');
  assert.match(firebaseCode, /signInWithRedirect/);
  assert.match(firebaseCode, /getRedirectResult/);
  assert.match(firebaseCode, /signInWithEmailAndPassword/);
  assert.match(firebaseCode, /createUserWithEmailAndPassword/);
  assert.match(firebaseCode, /sendPasswordResetEmail/);
  assert.match(firebaseCode, /sendEmailVerification/);
  assert.match(firebaseCode, /formatFirebaseAuthError/);
  assert.match(firebaseCode, /Capacitor\.isNativePlatform/);

  const cloudViewCode = readFile('src/components/CloudStorageView.tsx');
  assert.doesNotMatch(cloudViewCode, /VITE_API_BASE_URL/, 'Cloud view must not show backend proxy error modal');
  assert.match(cloudViewCode, /CloudHeaderAndProfile/);
  assert.match(cloudViewCode, /CloudUsageDashboard/);
  assert.match(cloudViewCode, /ConnectedProvidersSection/);
  assert.match(cloudViewCode, /CloudQuickActionModals/);
  assert.match(cloudViewCode, /CloudActivityAndBookmarks/);
  assert.match(cloudViewCode, /SecurityInfoModal/);

  const cloudHeaderCode = readFile('src/components/cloud/CloudHeaderAndProfile.tsx');
  assert.match(cloudHeaderCode, /EmailAuthForm/);
  assert.match(cloudHeaderCode, /AuthProviderBadge/);

  const drawerCode = readFile('src/components/SlideDrawer.tsx');
  assert.match(drawerCode, /touchstart/);
  assert.match(drawerCode, /touchmove/);
  assert.match(drawerCode, /Sign in with Email/);
  assert.doesNotMatch(drawerCode, /Purchase VIP|VIP|Premium/i, 'Drawer must not contain any VIP/Premium system');

  const dualPaneCode = readFile('src/components/DualPaneMTView.tsx');
  assert.match(dualPaneCode, /grid-cols-2/);
  assert.match(dualPaneCode, /Swap windows/);
  assert.match(dualPaneCode, /MtContextMenuModal/);
  assert.match(dualPaneCode, /longPressTriggeredRef/);

  const mtMenuCode = readFile('src/components/MtContextMenuModal.tsx');
  assert.match(mtMenuCode, /single-window operation/);
  assert.match(mtMenuCode, /Add bookmark/);

  const propertiesCode = readFile('src/components/PropertiesModal.tsx');
  assert.match(propertiesCode, /Modify time/);
  assert.match(propertiesCode, /Special Permissions/);
  assert.match(propertiesCode, /Owner and group/);
  assert.match(propertiesCode, /Also apply to all sub-files/);
  assert.match(propertiesCode, /Text has been copied to the clipboard/);

  const pdfViewerCode = readFile('src/components/PdfCanvasViewer.tsx');
  assert.match(pdfViewerCode, /pdfjs-dist/);
  assert.match(pdfViewerCode, /pdf\.worker\.min\.mjs\?url/);

  const builtInViewersCode = readFile('src/components/BuiltInViewersModal.tsx');
  assert.match(builtInViewersCode, /PdfCanvasViewer/);
  assert.match(builtInViewersCode, /DocumentStudioEditor/);
  assert.match(builtInViewersCode, /SpreadsheetStudioEditor/);
  assert.match(builtInViewersCode, /PresentationStudioEditor/);
  assert.match(builtInViewersCode, /ImageStudioEditor/);
  assert.match(builtInViewersCode, /UniversalFormatStudio/);
  assert.match(builtInViewersCode, /openItemWithExternalApp/);

  const appBuilderCode = readFile('src/components/AppBuilderView.tsx');
  assert.match(appBuilderCode, /bundleWebProjectToHtml/);
  assert.match(appBuilderCode, /Build &amp; Run/);
});

test('Android Java sources have zero duplicate methods, balanced syntax, API 23 compatibility, and explicit Gradle dependencies', () => {
  const buildGradle = readFile('android/app/build.gradle');
  assert.match(buildGradle, /com\.google\.guava:listenablefuture:1\.0/);
  assert.match(buildGradle, /androidx\.work:work-runtime/);
  assert.match(buildGradle, /androidx\.work:work-testing/);
  assert.match(buildGradle, /androidx\.annotation:annotation/);

  const walkJava = (relDir: string): string[] => {
    const abs = path.join(ROOT, relDir);
    if (!fs.existsSync(abs)) return [];
    const results: string[] = [];
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const childRel = path.join(relDir, entry.name);
      if (entry.isDirectory()) {
        results.push(...walkJava(childRel));
      } else if (entry.name.endsWith('.java')) {
        results.push(childRel);
      }
    }
    return results;
  };

  const mainJavaFiles = walkJava('android/app/src/main/java');
  const testJavaFiles = walkJava('android/app/src/test/java');
  assert.ok(mainJavaFiles.length >= 10, 'Expected all native Android Java source files');
  assert.ok(testJavaFiles.length >= 5, 'Expected all Android JVM unit test files');

  const stripJavaCommentsAndStrings = (src: string): string => {
    let out = '';
    let inBlock = false;
    let inStr = false;
    let inChar = false;
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      const n = src[i + 1];
      if (inBlock) {
        if (c === '*' && n === '/') {
          inBlock = false;
          i++;
          out += '  ';
        } else {
          out += c === '\n' ? '\n' : ' ';
        }
      } else if (inStr) {
        if (c === '\\' && n !== undefined) {
          i++;
          out += '  ';
        } else if (c === '"') {
          inStr = false;
          out += ' ';
        } else {
          out += ' ';
        }
      } else if (inChar) {
        if (c === '\\' && n !== undefined) {
          i++;
          out += '  ';
        } else if (c === "'") {
          inChar = false;
          out += ' ';
        } else {
          out += ' ';
        }
      } else {
        if (c === '/' && n === '*') {
          inBlock = true;
          i++;
          out += '  ';
        } else if (c === '/' && n === '/') {
          while (i < src.length && src[i] !== '\n') {
            i++;
            out += ' ';
          }
          out += '\n';
        } else if (c === '"') {
          inStr = true;
          out += ' ';
        } else if (c === "'") {
          inChar = true;
          out += ' ';
        } else {
          out += c;
        }
      }
    }
    return out;
  };

  for (const relFile of [...mainJavaFiles, ...testJavaFiles]) {
    const src = readFile(relFile);
    const stripped = stripJavaCommentsAndStrings(src);

    let braces = 0;
    let parens = 0;
    let brackets = 0;
    for (const ch of stripped) {
      if (ch === '{') braces++;
      else if (ch === '}') braces--;
      else if (ch === '(') parens++;
      else if (ch === ')') parens--;
      else if (ch === '[') brackets++;
      else if (ch === ']') brackets--;
    }
    assert.equal(braces, 0, `Unbalanced braces in ${relFile}`);
    assert.equal(parens, 0, `Unbalanced parentheses in ${relFile}`);
    assert.equal(brackets, 0, `Unbalanced brackets in ${relFile}`);

    // No duplicate imports
    const seenImports = new Set<string>();
    for (const line of src.split('\n')) {
      const m = line.match(/^\s*import\s+(static\s+)?([^;]+);/);
      if (m) {
        const key = `${m[1] || ''}${m[2].trim()}`;
        assert.ok(!seenImports.has(key), `Duplicate import ${key} in ${relFile}`);
        seenImports.add(key);
      }
    }

    // No duplicate method declarations within any class scope
    const strippedLines = stripped.split('\n');
    let depth = 0;
    const scopeStack: Array<{ name: string; depth: number; methods: Map<string, number> }> = [
      { name: 'top', depth: 0, methods: new Map() },
    ];
    for (let i = 0; i < strippedLines.length; i++) {
      const line = strippedLines[i];
      const clsMatch = line.match(/\b(?:class|interface|enum)\s+(\w+)/);
      if (clsMatch && line.includes('{')) {
        scopeStack.push({ name: clsMatch[1], depth: depth + 1, methods: new Map() });
      }
      const methodMatch = line.match(
        /^\s*(?:(?:public|private|protected|static|final|synchronized|abstract|native)\s+)+(?:<[^>]+>\s+)?([A-Za-z0-9_<>\[\].]+)\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^)]*)\)/
      );
      if (
        methodMatch &&
        !['if', 'for', 'while', 'switch', 'catch', 'return', 'new'].includes(methodMatch[2])
      ) {
        const name = methodMatch[2];
        const paramsRaw = methodMatch[3].trim();
        const paramTypes = paramsRaw
          ? paramsRaw
              .split(',')
              .map((p) => p.trim().split(/\s+/).slice(0, -1).join(' '))
              .join(',')
          : '';
        const sig = `${name}(${paramTypes})`;
        const scope = scopeStack[scopeStack.length - 1];
        assert.ok(
          !scope.methods.has(sig),
          `Duplicate method ${sig} in ${relFile} (${scope.name}) at lines ${scope.methods.get(sig)} and ${i + 1}`
        );
        scope.methods.set(sig, i + 1);
      }
      for (const ch of line) {
        if (ch === '{') depth++;
        else if (ch === '}') {
          if (scopeStack.length > 1 && scopeStack[scopeStack.length - 1].depth === depth) {
            scopeStack.pop();
          }
          depth--;
        }
      }
    }
  }

  // Enforce minSdkVersion=23 safety for main Android Java sources
  const disallowedApi24Plus: Array<{ label: string; pattern: RegExp }> = [
    { label: 'ConcurrentHashMap.newKeySet()', pattern: /ConcurrentHashMap\.newKeySet\s*\(/ },
    { label: 'Comparator.comparing*()', pattern: /Comparator\.comparing\w*\s*\(/ },
    { label: 'computeIfAbsent()', pattern: /\.computeIfAbsent\s*\(/ },
    { label: 'String.join()', pattern: /String\.join\s*\(/ },
    { label: 'HttpURLConnection.getContentLengthLong()', pattern: /\.getContentLengthLong\s*\(/ },
  ];
  for (const relFile of mainJavaFiles) {
    const stripped = stripJavaCommentsAndStrings(readFile(relFile));
    for (const check of disallowedApi24Plus) {
      assert.doesNotMatch(
        stripped,
        check.pattern,
        `API 24+/26+ method ${check.label} found in ${relFile} (minSdkVersion is 23)`
      );
    }
  }
});



