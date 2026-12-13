import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function readFile(relPath: string): string {
  const full = path.join(ROOT, relPath);
  assert.ok(fs.existsSync(full), `Missing expected file: ${relPath}`);
  return fs.readFileSync(full, 'utf8');
}

test('Native Android MainActivity enforces OriginValidator on all JS bridge methods and WebView navigation', () => {
  const mainActivity = readFile('android/app/src/main/java/com/nexus/filemanager/MainActivity.java');
  const originValidator = readFile('android/app/src/main/java/com/nexus/filemanager/OriginValidator.java');

  assert.match(originValidator, /PRODUCTION_ORIGINS/);
  assert.match(originValidator, /DEVELOPMENT_ONLY_ORIGINS/);
  assert.match(originValidator, /isTrustedOrigin\(String rawUrl, boolean isDebugBuild\)/);
  assert.match(originValidator, /getRawUserInfo/);

  assert.match(mainActivity, /OriginValidator\.isTrustedOrigin\(urlStr,\s*BuildConfig\.DEBUG\)/);
  assert.match(mainActivity, /class OriginGuardingWebViewClient extends BridgeWebViewClient/);
  assert.match(mainActivity, /setWebViewClient\(new OriginGuardingWebViewClient\(this\.bridge\)\)/);
  assert.match(mainActivity, /MIXED_CONTENT_NEVER_ALLOW/);
  assert.match(mainActivity, /onDestroy\(\)/);
  assert.match(mainActivity, /lanShareServer\.stop\(\)/);

  // Verify every @JavascriptInterface method performs an origin check (isTrustedWebViewOrigin)
  const bridgeStart = mainActivity.indexOf('private class NexusNativeBridge');
  assert.ok(bridgeStart > 0, 'NexusNativeBridge inner class must exist');
  const bridgeBody = mainActivity.slice(bridgeStart);
  const methodBlocks = bridgeBody.split('@JavascriptInterface').slice(1);
  assert.ok(methodBlocks.length >= 25, `Expected >=25 @JavascriptInterface methods, found ${methodBlocks.length}`);
  for (let i = 0; i < methodBlocks.length; i++) {
    const block = methodBlocks[i];
    const sigMatch = block.match(/public\s+\S+\s+(\w+)\s*\(/);
    const methodName = sigMatch ? sigMatch[1] : `#${i}`;
    assert.match(
      block,
      /isTrustedWebViewOrigin\(\)/,
      `@JavascriptInterface method ${methodName} MUST call isTrustedWebViewOrigin()`
    );
  }
});

test('Native Android SecureCredentialStore uses AndroidKeyStore AES-256-GCM with AAD and explicit REAUTH_REQUIRED handling', () => {
  const store = readFile('android/app/src/main/java/com/nexus/filemanager/SecureCredentialStore.java');
  assert.match(store, /"AndroidKeyStore"/);
  assert.match(store, /"AES\/GCM\/NoPadding"/);
  assert.match(store, /\.setKeySize\(256\)/);
  assert.match(store, /\.setRandomizedEncryptionRequired\(true\)/);
  assert.match(store, /cipher\.updateAAD\(buildAad\(providerId,\s*accountId\)\)/);
  assert.match(store, /KeyPermanentlyInvalidatedException/);
  assert.match(store, /AEADBadTagException/);
  assert.match(store, /ERR_REAUTH_REQUIRED/);
  assert.match(store, /"cloud_sandbox"/);
  assert.match(store, /Context\.MODE_PRIVATE/);
  assert.doesNotMatch(
    store,
    /catch\s*\([^)]*KeyPermanentlyInvalidatedException[^)]*\|[^)]*InvalidKeyException[^)]*\)/,
    'KeyPermanentlyInvalidatedException subclasses InvalidKeyException and must not share a Java multi-catch clause'
  );
  assert.doesNotMatch(
    store,
    /catch\s*\([^)]*InvalidKeyException[^)]*\|[^)]*KeyPermanentlyInvalidatedException[^)]*\)/,
    'KeyPermanentlyInvalidatedException subclasses InvalidKeyException and must not share a Java multi-catch clause'
  );

  const buildGradle = readFile('android/app/build.gradle');
  assert.match(
    buildGradle,
    /buildFeatures\s*\{[\s\S]*buildConfig\s+true[\s\S]*\}/,
    'AGP 8+ requires buildFeatures { buildConfig true } for BuildConfig.DEBUG'
  );
});

test('Native Android MainActivity hardens SAF write checks, package/activity validation, non-overwriting FileProvider staging, and root LAN share blocking', () => {
  const mainActivity = readFile('android/app/src/main/java/com/nexus/filemanager/MainActivity.java');
  assert.match(mainActivity, /isPersistedSafContentUri\(Uri uri,\s*boolean requireWrite\)/);
  assert.match(mainActivity, /MAX_SAF_ITEMS\s*=\s*5000/);
  assert.match(mainActivity, /VALID_PACKAGE_NAME/);
  assert.match(mainActivity, /VALID_ACTIVITY_NAME/);
  assert.match(mainActivity, /stageBase64ForExternalOpen/);
  assert.match(mainActivity, /contentUri/);
  assert.match(mainActivity, /saveCloudCredential/);
  assert.match(mainActivity, /getCloudCredential/);
  assert.match(mainActivity, /deleteCloudCredential/);
  assert.match(mainActivity, /clearAllCloudCredentials/);
  assert.match(mainActivity, /Sharing the entire device storage root is blocked/i);
});

test('Native Android LanShareServer uses bounded ThreadPoolExecutor, RFC1918 interface bind, rate limiting, and pagination', () => {
  const lan = readFile('android/app/src/main/java/com/nexus/filemanager/LanShareServer.java');
  assert.match(lan, /ThreadPoolExecutor/);
  assert.match(lan, /ArrayBlockingQueue/);
  assert.match(lan, /503,\s*"Service Unavailable"/);
  assert.match(lan, /414,\s*"URI Too Long"/);
  assert.match(lan, /431,\s*"Request Header Fields Too Large"/);
  assert.match(lan, /429,\s*"Too Many Requests"/);
  assert.match(lan, /405,\s*"Method Not Allowed"/);
  assert.match(lan, /413,\s*"Payload Too Large"/);
  assert.match(lan, /MessageDigest\.isEqual/);
  assert.match(lan, /isPrivateLanIpv4/);
  assert.match(lan, /isExcludedInterfaceName/);
  assert.match(lan, /isAddressStillActive/);
  assert.doesNotMatch(lan, /new ServerSocket\([^,]+,\s*[^,]+,\s*InetAddress\.getByName\("0\.0\.0\.0"\)/);
});

test('Firestore rules and blueprint completely exclude obsolete cloud_sandbox provider', () => {
  const rules = readFile('firestore.rules');
  const blueprint = readFile('firebase-blueprint.json');
  assert.doesNotMatch(rules, /cloud_sandbox/);
  assert.doesNotMatch(blueprint, /cloud_sandbox/);
});
