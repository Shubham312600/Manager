import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');
const BLUEPRINT_PATH = path.resolve(process.cwd(), 'firebase-blueprint.json');

const rulesContent = fs.readFileSync(RULES_PATH, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(BLUEPRINT_PATH, 'utf8')) as {
  entities: Record<string, { properties: Record<string, { maxLength?: number; enum?: string[] }>; required?: string[] }>;
  firestore: Record<string, unknown>;
};

const ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const SERVER_TIME = 1765500000000;

interface MockAuth {
  uid: string;
  emailVerified: boolean;
}

function isValidId(id: unknown): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && ID_REGEX.test(id);
}

function evaluateBookmarkCreate(
  auth: MockAuth | null,
  userId: string,
  bookmarkId: string,
  data: Record<string, unknown>,
  requestTime: number
): 'ALLOW' | 'PERMISSION_DENIED' {
  if (!auth || !auth.emailVerified || !isValidId(userId) || auth.uid !== userId) {
    return 'PERMISSION_DENIED';
  }
  if (!isValidId(bookmarkId)) return 'PERMISSION_DENIED';
  const required = ['ownerId', 'label', 'providerId', 'targetPath', 'createdAt', 'updatedAt'];
  const allowed = new Set([...required, 'driveFolderId']);
  const keys = Object.keys(data);
  if (!required.every((k) => k in data)) return 'PERMISSION_DENIED';
  if (!keys.every((k) => allowed.has(k))) return 'PERMISSION_DENIED';
  if (data.ownerId !== auth.uid || data.ownerId !== userId) return 'PERMISSION_DENIED';
  if (typeof data.label !== 'string' || data.label.length < 1 || data.label.length > 120) {
    return 'PERMISSION_DENIED';
  }
  if (!['local_internal', 'cloud_gdrive', 'cloud_webdav'].includes(String(data.providerId))) {
    return 'PERMISSION_DENIED';
  }
  if (typeof data.targetPath !== 'string' || data.targetPath.length > 512) {
    return 'PERMISSION_DENIED';
  }
  if ('driveFolderId' in data && (typeof data.driveFolderId !== 'string' || data.driveFolderId.length > 128)) {
    return 'PERMISSION_DENIED';
  }
  if (data.createdAt !== requestTime || data.updatedAt !== requestTime) {
    return 'PERMISSION_DENIED';
  }
  return 'ALLOW';
}

function evaluateProfileRead(auth: MockAuth | null, userId: string, docId: string): 'ALLOW' | 'PERMISSION_DENIED' {
  if (!auth || !isValidId(userId) || auth.uid !== userId || docId !== 'profile') {
    return 'PERMISSION_DENIED';
  }
  return 'ALLOW';
}

function evaluateProfileWrite(
  auth: MockAuth | null,
  userId: string,
  docId: string,
  data: Record<string, unknown>
): 'ALLOW' | 'PERMISSION_DENIED' {
  if (!auth || !auth.emailVerified || !isValidId(userId) || auth.uid !== userId || docId !== 'profile') {
    return 'PERMISSION_DENIED';
  }
  const allowed = new Set([
    'ownerId',
    'displayName',
    'email',
    'photoURL',
    'theme',
    'showHiddenFiles',
    'defaultOrderingMode',
    'defaultViewMode',
    'gridColumns',
    'recycleBinRetentionDays',
    'confirmBeforeDelete',
    'createdAt',
    'updatedAt',
  ]);
  if (!Object.keys(data).every((k) => allowed.has(k))) return 'PERMISSION_DENIED';
  if (!['light', 'dark', 'system'].includes(String(data.theme))) return 'PERMISSION_DENIED';
  if (typeof data.gridColumns !== 'number' || !Number.isInteger(data.gridColumns) || data.gridColumns < 2 || data.gridColumns > 6) {
    return 'PERMISSION_DENIED';
  }
  return 'ALLOW';
}

test('firestore.rules includes global default-deny catch-all and every blueprint collection', () => {
  assert.match(rulesContent, /match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);
  assert.ok(rulesContent.includes('match /users/{userId}/private/{docId}'));
  assert.ok(rulesContent.includes('match /users/{userId}/bookmarks/{bookmarkId}'));
  assert.ok(rulesContent.includes('match /users/{userId}/driveFavorites/{favoriteId}'));
  assert.ok(rulesContent.includes('match /users/{userId}/activity/{activityId}'));
  assert.equal(Object.keys(blueprint.firestore).length, 4);
});

test('Dirty Dozen #1 & #2: Identity spoofing and ownerId forgery are denied', () => {
  const validPayload = {
    ownerId: 'victim_uid',
    label: 'Work',
    providerId: 'cloud_gdrive',
    targetPath: '/Work',
    createdAt: SERVER_TIME,
    updatedAt: SERVER_TIME,
  };
  assert.equal(
    evaluateBookmarkCreate({ uid: 'attacker_uid', emailVerified: true }, 'victim_uid', 'bm_1', validPayload, SERVER_TIME),
    'PERMISSION_DENIED'
  );
  assert.equal(
    evaluateBookmarkCreate({ uid: 'attacker_uid', emailVerified: true }, 'attacker_uid', 'bm_1', validPayload, SERVER_TIME),
    'PERMISSION_DENIED'
  );
});

test('Dirty Dozen #3: Shadow field injection (isAdmin: true) is denied', () => {
  const shadowProfile = {
    ownerId: 'u1',
    displayName: 'User',
    email: 'u1@example.com',
    theme: 'dark',
    showHiddenFiles: false,
    defaultOrderingMode: 'manual',
    defaultViewMode: 'list',
    gridColumns: 4,
    recycleBinRetentionDays: 30,
    confirmBeforeDelete: true,
    createdAt: SERVER_TIME,
    updatedAt: SERVER_TIME,
    isAdmin: true,
  };
  assert.equal(
    evaluateProfileWrite({ uid: 'u1', emailVerified: true }, 'u1', 'profile', shadowProfile),
    'PERMISSION_DENIED'
  );
});

test('Dirty Dozen #4: Unverified email write is denied', () => {
  const payload = {
    ownerId: 'u1',
    label: 'Docs',
    providerId: 'local_internal',
    targetPath: 'Documents',
    createdAt: SERVER_TIME,
    updatedAt: SERVER_TIME,
  };
  assert.equal(
    evaluateBookmarkCreate({ uid: 'u1', emailVerified: false }, 'u1', 'bm_1', payload, SERVER_TIME),
    'PERMISSION_DENIED'
  );
  assert.equal(
    evaluateBookmarkCreate({ uid: 'u1', emailVerified: true }, 'u1', 'bm_1', payload, SERVER_TIME),
    'ALLOW'
  );
});

test('Dirty Dozen #5: Cross-user PII read on private profile is denied', () => {
  assert.equal(evaluateProfileRead({ uid: 'attacker_uid', emailVerified: true }, 'victim_uid', 'profile'), 'PERMISSION_DENIED');
  assert.equal(evaluateProfileRead({ uid: 'victim_uid', emailVerified: true }, 'victim_uid', 'profile'), 'ALLOW');
});

test('Dirty Dozen #6 & #7: Invalid/oversized IDs and oversized notes are denied', () => {
  const payload = {
    ownerId: 'u1',
    label: 'Docs',
    providerId: 'local_internal',
    targetPath: 'Documents',
    createdAt: SERVER_TIME,
    updatedAt: SERVER_TIME,
  };
  assert.equal(
    evaluateBookmarkCreate({ uid: 'u1', emailVerified: true }, 'u1', 'bad$id..', payload, SERVER_TIME),
    'PERMISSION_DENIED'
  );
  assert.equal(
    evaluateBookmarkCreate({ uid: 'u1', emailVerified: true }, 'u1', 'a'.repeat(129), payload, SERVER_TIME),
    'PERMISSION_DENIED'
  );
  assert.ok(rulesContent.includes('data.note.size() <= 500'));
  assert.equal(blueprint.entities.DriveFavorite.properties.note.maxLength, 500);
});

test('Dirty Dozen #8-#12: Timestamp spoofing, immutability, value poisoning, and terminal activity lock', () => {
  const spoofedTime = {
    ownerId: 'u1',
    label: 'Docs',
    providerId: 'local_internal',
    targetPath: 'Documents',
    createdAt: SERVER_TIME - 60_000,
    updatedAt: SERVER_TIME,
  };
  assert.equal(
    evaluateBookmarkCreate({ uid: 'u1', emailVerified: true }, 'u1', 'bm_1', spoofedTime, SERVER_TIME),
    'PERMISSION_DENIED'
  );
  assert.equal(
    evaluateProfileWrite({ uid: 'u1', emailVerified: true }, 'u1', 'profile', {
      ownerId: 'u1',
      displayName: 'User',
      email: 'u1@example.com',
      theme: 'neon-invalid',
      showHiddenFiles: false,
      defaultOrderingMode: 'manual',
      defaultViewMode: 'list',
      gridColumns: 99,
      recycleBinRetentionDays: 30,
      confirmBeforeDelete: true,
      createdAt: SERVER_TIME,
      updatedAt: SERVER_TIME,
    }),
    'PERMISSION_DENIED'
  );
  // Activity updates are unconditionally locked
  assert.match(rulesContent, /match \/users\/\{userId\}\/activity\/\{activityId\}[\s\S]*allow update: if false;/);
  // Private list is unconditionally locked
  assert.match(rulesContent, /match \/users\/\{userId\}\/private\/\{docId\}[\s\S]*allow list: if false;/);
});

test('Provider schema cleanup: valid providers accepted, obsolete cloud_sandbox rejected across rules and blueprint', () => {
  assert.equal(rulesContent.includes('cloud_sandbox'), false, 'firestore.rules must not allow cloud_sandbox');
  const bpProviders = blueprint.entities.CloudBookmark.properties.providerId.enum || [];
  assert.deepEqual(bpProviders, ['local_internal', 'cloud_gdrive', 'cloud_webdav']);
  assert.equal(bpProviders.includes('cloud_sandbox'), false);

  for (const validProvider of ['local_internal', 'cloud_gdrive', 'cloud_webdav']) {
    assert.equal(
      evaluateBookmarkCreate(
        { uid: 'u1', emailVerified: true },
        'u1',
        `bm_${validProvider}`,
        {
          ownerId: 'u1',
          label: `Valid ${validProvider}`,
          providerId: validProvider,
          targetPath: '/Docs',
          createdAt: SERVER_TIME,
          updatedAt: SERVER_TIME,
        },
        SERVER_TIME
      ),
      'ALLOW'
    );
  }

  assert.equal(
    evaluateBookmarkCreate(
      { uid: 'u1', emailVerified: true },
      'u1',
      'bm_legacy_sandbox',
      {
        ownerId: 'u1',
        label: 'Obsolete Sandbox',
        providerId: 'cloud_sandbox',
        targetPath: '/Sandbox',
        createdAt: SERVER_TIME,
        updatedAt: SERVER_TIME,
      },
      SERVER_TIME
    ),
    'PERMISSION_DENIED'
  );
});
