import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatFirebaseAuthError,
  getAuthProviderInfo,
  validateEmailPasswordInput,
} from './authHelpers';

test('getAuthProviderInfo detects Email/Password (password) provider for nope account', () => {
  const info = getAuthProviderInfo({
    email: 'nope31260@example.com',
    providerData: [{ providerId: 'password' }],
  });
  assert.equal(info.id, 'password');
  assert.equal(info.label, 'Email & Password');
  assert.equal(info.shortLabel, 'Email');
  assert.equal(info.isEmailPassword, true);
  assert.equal(info.isGoogle, false);
});

test('getAuthProviderInfo detects Google (google.com) provider', () => {
  const info = getAuthProviderInfo({
    email: 'gamershor@gmail.com',
    providerData: [{ providerId: 'google.com' }],
  });
  assert.equal(info.id, 'google.com');
  assert.equal(info.label, 'Google');
  assert.equal(info.shortLabel, 'Google');
  assert.equal(info.isEmailPassword, false);
  assert.equal(info.isGoogle, true);
});

test('getAuthProviderInfo detects linked Email + Google providers and signed-out state', () => {
  const linked = getAuthProviderInfo({
    email: 'both@example.com',
    providerData: [{ providerId: 'password' }, { providerId: 'google.com' }],
  });
  assert.equal(linked.id, 'linked');
  assert.equal(linked.label, 'Email & Google');
  assert.equal(linked.isEmailPassword, true);
  assert.equal(linked.isGoogle, true);

  const signedOut = getAuthProviderInfo(null);
  assert.equal(signedOut.id, 'unknown');
  assert.equal(signedOut.label, 'Not signed in');
  assert.deepEqual(signedOut.providerIds, []);
});

test('validateEmailPasswordInput validates signin, signup, and password reset inputs', () => {
  assert.equal(validateEmailPasswordInput('', 'secret123', 'signin').valid, false);
  assert.equal(validateEmailPasswordInput('not-an-email', 'secret123', 'signin').valid, false);
  assert.equal(validateEmailPasswordInput('nope31260@gmail.com', '', 'signin').valid, false);

  const okSignin = validateEmailPasswordInput('  nope31260@gmail.com  ', 'pw', 'signin');
  assert.equal(okSignin.valid, true);
  assert.equal(okSignin.email, 'nope31260@gmail.com');

  const shortSignup = validateEmailPasswordInput('nope31260@gmail.com', '12345', 'signup');
  assert.equal(shortSignup.valid, false);
  assert.match(shortSignup.error || '', /at least 6 characters/);

  const okSignup = validateEmailPasswordInput('nope31260@gmail.com', '123456', 'signup');
  assert.equal(okSignup.valid, true);

  const okReset = validateEmailPasswordInput('nope31260@gmail.com', '', 'reset');
  assert.equal(okReset.valid, true);
});

test('formatFirebaseAuthError maps Email/Password and Google auth error codes clearly', () => {
  assert.match(
    formatFirebaseAuthError({ code: 'auth/invalid-credential' }),
    /Incorrect email or password/
  );
  assert.match(
    formatFirebaseAuthError({ code: 'auth/email-already-in-use' }),
    /already exists/
  );
  assert.match(
    formatFirebaseAuthError({ code: 'auth/weak-password' }),
    /at least 6 characters/
  );
  assert.match(
    formatFirebaseAuthError({ code: 'auth/operation-not-allowed' }),
    /Email\/Password sign-in is not enabled/
  );
  assert.match(
    formatFirebaseAuthError(new Error('Error 403: access_denied')),
    /Email & Password/
  );
});
