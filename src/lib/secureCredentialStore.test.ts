import test from 'node:test';
import assert from 'node:assert/strict';
import { standaloneCloudApi } from './standaloneCloudEngine';
import {
  isSupportedCloudBookmarkProvider,
  normalizeCloudBookmarkRecord,
} from './firestoreSyncService';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
  dumpAll(): string {
    return JSON.stringify(Object.fromEntries(this.map.entries()));
  }
}

interface MockKeystoreEntry {
  secret: string;
  invalidated?: boolean;
}

function createMockNativeKeystore() {
  const vault = new Map<string, MockKeystoreEntry>();
  return {
    vault,
    bridge: {
      saveCloudCredential(providerId: string, accountId: string, secretPayload: string) {
        if (providerId === 'cloud_sandbox') {
          return JSON.stringify({ ok: false, errorCode: 'INVALID_ARGUMENT', error: 'Obsolete sandbox provider is not allowed.' });
        }
        vault.set(`${providerId}:${accountId}`, { secret: secretPayload, invalidated: false });
        return JSON.stringify({ ok: true, persisted: true, storage: 'android_keystore_aes256_gcm' });
      },
      getCloudCredential(providerId: string, accountId: string) {
        const entry = vault.get(`${providerId}:${accountId}`);
        if (!entry) {
          return JSON.stringify({ ok: false, errorCode: 'NOT_FOUND', error: 'Not found' });
        }
        if (entry.invalidated) {
          return JSON.stringify({
            ok: false,
            errorCode: 'REAUTH_REQUIRED',
            error: 'Android Keystore key was invalidated. Re-authenticate this account.',
          });
        }
        return JSON.stringify({ ok: true, secret: entry.secret, storage: 'android_keystore_aes256_gcm' });
      },
      hasCloudCredential(providerId: string, accountId: string) {
        return JSON.stringify({ ok: true, hasCredential: vault.has(`${providerId}:${accountId}`) });
      },
      deleteCloudCredential(providerId: string, accountId: string) {
        const deleted = vault.delete(`${providerId}:${accountId}`);
        return JSON.stringify({ ok: true, deleted });
      },
      clearAllCloudCredentials() {
        vault.clear();
        return JSON.stringify({ ok: true });
      },
    },
  };
}

function makePropfindSuccessFetch(capturedAuthHeaders: string[]) {
  return async (url: string | URL | Request, init?: RequestInit) => {
    const hdrs = (init?.headers || {}) as Record<string, string>;
    if (hdrs.Authorization) capturedAuthHeaders.push(hdrs.Authorization);
    const reqUrl = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
    let hrefPath = '/dav/';
    try {
      const parsed = new URL(reqUrl);
      hrefPath = parsed.pathname.endsWith('/') ? parsed.pathname : `${parsed.pathname}/`;
    } catch {
      hrefPath = '/dav/';
    }
    const xml =
      '<?xml version="1.0" encoding="utf-8"?>' +
      `<D:multistatus xmlns:D="DAV:"><D:response><D:href>${hrefPath}</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response></D:multistatus>`;
    return new Response(xml, { status: 207, headers: { 'Content-Type': 'application/xml' } });
  };
}

test('WebDAV enforces HTTPS by default, requires explicit opt-in for HTTP, blocks silent downgrade, and rejects cloud_sandbox', async () => {
  const local = new MemoryStorage();
  const session = new MemoryStorage();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevFetch = globalThis.fetch;
  const authHeaders: string[] = [];

  (globalThis as Record<string, unknown>).window = {
    localStorage: local,
    sessionStorage: session,
  };
  globalThis.fetch = makePropfindSuccessFetch(authHeaders) as typeof fetch;

  try {
    standaloneCloudApi.resetCloudStateForTests();

    // 1. cloud_sandbox is permanently rejected
    await assert.rejects(
      () =>
        standaloneCloudApi.addCloudAccount({
          providerId: 'cloud_sandbox' as never,
          displayName: 'Old Sandbox',
          accountIdentity: 'sandbox',
        }),
      /unsupported and disabled/i
    );

    // 2. Unencrypted HTTP blocked unless allowInsecureHttp: true
    await assert.rejects(
      () =>
        standaloneCloudApi.addCloudAccount({
          providerId: 'cloud_webdav',
          displayName: 'Local NAS',
          accountIdentity: 'nas',
          endpointUrl: 'http://nas.local/dav',
          username: 'alice',
          password: 'super-secret-password',
        }),
      /Unencrypted HTTP WebDAV is blocked by default/i
    );

    // 3. Explicit HTTP opt-in succeeds and records metadata without writing plaintext password to localStorage/sessionStorage
    const { account: httpAcc } = await standaloneCloudApi.addCloudAccount({
      providerId: 'cloud_webdav',
      displayName: 'Local NAS',
      accountIdentity: 'nas',
      endpointUrl: 'http://nas.local/dav',
      username: 'alice',
      password: 'super-secret-password',
      allowInsecureHttp: true,
    });
    assert.equal(httpAcc.allowInsecureHttp, true);
    assert.equal(httpAcc.isEncryptedTransport, false);
    assert.equal(httpAcc.credentialStorage, 'session_memory');
    assert.doesNotMatch(local.dumpAll(), /super-secret-password/, 'Browser localStorage must never store plaintext password');
    assert.doesNotMatch(session.dumpAll(), /super-secret-password/, 'Browser sessionStorage must never store plaintext password');

    // 4. HTTPS account cannot be silently downgraded to HTTP on edit
    const { account: httpsAcc } = await standaloneCloudApi.addCloudAccount({
      providerId: 'cloud_webdav',
      displayName: 'Secure Cloud',
      accountIdentity: 'bob',
      endpointUrl: 'https://dav.example.com/files',
      username: 'bob',
      password: 'bob-password-123',
    });
    assert.equal(httpsAcc.isEncryptedTransport, true);

    await assert.rejects(
      () =>
        standaloneCloudApi.updateCloudAccount(httpsAcc.id, {
          endpointUrl: 'http://dav.example.com/files',
        }),
      /Downgrading an HTTPS WebDAV account to unencrypted HTTP requires explicit/i
    );

    // Explicit opt-in allows intentional change
    const { account: updated } = await standaloneCloudApi.updateCloudAccount(httpsAcc.id, {
      endpointUrl: 'http://dav.example.com/files',
      allowInsecureHttp: true,
    });
    assert.equal(updated.allowInsecureHttp, true);
    assert.equal(updated.isEncryptedTransport, false);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }
});

test('Native Android Keystore vault persists credentials across memory restart, isolates accounts, deletes on removal, and marks REAUTH_REQUIRED on invalidation', async () => {
  const local = new MemoryStorage();
  const mockKeystore = createMockNativeKeystore();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevFetch = globalThis.fetch;
  const authHeaders: string[] = [];

  (globalThis as Record<string, unknown>).window = {
    localStorage: local,
    NexusNative: mockKeystore.bridge,
  };
  globalThis.fetch = makePropfindSuccessFetch(authHeaders) as typeof fetch;

  try {
    standaloneCloudApi.resetCloudStateForTests();

    const { account: acc1 } = await standaloneCloudApi.addCloudAccount({
      providerId: 'cloud_webdav',
      displayName: 'Work Nextcloud',
      accountIdentity: 'alice@work',
      endpointUrl: 'https://work.example.com/dav',
      username: 'alice',
      password: 'alice-secret-value',
    });
    const { account: acc2 } = await standaloneCloudApi.addCloudAccount({
      providerId: 'cloud_webdav',
      displayName: 'Home NAS',
      accountIdentity: 'bob@home',
      endpointUrl: 'https://home.example.com/dav',
      username: 'bob',
      password: 'bob-secret-value',
    });

    assert.equal(acc1.credentialStorage, 'android_keystore');
    assert.equal(acc2.credentialStorage, 'android_keystore');
    assert.equal(mockKeystore.vault.has(`cloud_webdav:${acc1.id}`), true);
    assert.equal(mockKeystore.vault.has(`cloud_webdav:${acc2.id}`), true);
    assert.doesNotMatch(local.dumpAll(), /alice-secret-value|bob-secret-value/);

    // Simulate process restart: clear in-memory runtimePasswordStore while keeping localStorage metadata + Keystore vault
    const savedMetadata = local.getItem('zmanager_standalone_cloud_v1')!;
    standaloneCloudApi.resetCloudStateForTests();
    local.setItem('zmanager_standalone_cloud_v1', savedMetadata);

    // Test acc1 after restart -> loads secret from Android Keystore
    authHeaders.length = 0;
    const tested1 = await standaloneCloudApi.testCloudAccount(acc1.id);
    assert.equal(tested1.account.status, 'connected');
    assert.equal(tested1.account.reauthRequired, false);
    assert.equal(
      authHeaders[0],
      `Basic ${Buffer.from('alice:alice-secret-value', 'utf8').toString('base64')}`
    );

    // Simulate Android Keystore key invalidation on acc2 (e.g. biometric/lockscreen change)
    mockKeystore.vault.get(`cloud_webdav:${acc2.id}`)!.invalidated = true;
    const tested2 = await standaloneCloudApi.testCloudAccount(acc2.id);
    assert.equal(tested2.account.status, 'error');
    assert.equal(tested2.account.reauthRequired, true);
    assert.match(tested2.account.statusDetail || '', /invalidated|re-authenticate/i);

    // Re-authenticating acc2 updates Keystore and clears reauthRequired
    const reauthed = await standaloneCloudApi.updateCloudAccount(acc2.id, {
      password: 'bob-new-password',
    });
    assert.equal(reauthed.account.reauthRequired, false);
    assert.equal(reauthed.account.status, 'connected');

    // Deleting acc1 removes its secret from Keystore without touching acc2
    await standaloneCloudApi.deleteCloudAccount(acc1.id);
    assert.equal(mockKeystore.vault.has(`cloud_webdav:${acc1.id}`), false);
    assert.equal(mockKeystore.vault.has(`cloud_webdav:${acc2.id}`), true);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }
});

test('Firestore bookmark normalizer accepts supported providers and safely flags legacy cloud_sandbox records without crashing', () => {
  assert.equal(isSupportedCloudBookmarkProvider('local_internal'), true);
  assert.equal(isSupportedCloudBookmarkProvider('cloud_gdrive'), true);
  assert.equal(isSupportedCloudBookmarkProvider('cloud_webdav'), true);
  assert.equal(isSupportedCloudBookmarkProvider('cloud_sandbox'), false);

  const valid = normalizeCloudBookmarkRecord('bm_1', {
    ownerId: 'u1',
    label: 'Work Docs',
    providerId: 'cloud_gdrive',
    targetPath: 'Work',
  });
  assert.equal(valid.providerId, 'cloud_gdrive');
  assert.equal(valid.isLegacyUnsupported, false);

  const legacy = normalizeCloudBookmarkRecord('bm_old', {
    ownerId: 'u1',
    label: 'Old Sandbox Folder',
    providerId: 'cloud_sandbox',
    targetPath: '/sandbox/demo',
  });
  assert.equal(legacy.providerId, 'legacy_unsupported');
  assert.equal(legacy.isLegacyUnsupported, true);
  assert.equal(legacy.legacyProviderId, 'cloud_sandbox');
  assert.equal(legacy.label, 'Old Sandbox Folder');
});
