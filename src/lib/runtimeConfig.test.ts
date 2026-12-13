import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBackendConnectionError,
  getBackendTargetDescription,
  normalizeApiBaseUrl,
  resolveRuntimeConfig,
} from './runtimeConfig';
import { api, BackendUnavailableError, getBackendConnectionState, isStandaloneMode } from './api';

test('Local development runtime config requires zero env vars and never enables web mock fallback', () => {
  const cfg = resolveRuntimeConfig({
    mode: 'development',
    apiBaseUrl: '',
    isNativePlatform: false,
  });

  assert.equal(cfg.mode, 'development');
  assert.equal(cfg.isDevelopment, true);
  assert.equal(cfg.isProduction, false);
  assert.equal(cfg.apiBaseUrl, '');
  assert.equal(cfg.useNativeDeviceStorage, false);
  assert.equal(cfg.allowWebMockFallback, false);
  assert.equal(getBackendTargetDescription(cfg.apiBaseUrl), 'Local backend API (/api)');
});

test('Production runtime config stays separate and normalizes optional remote API base URL', () => {
  const cfg = resolveRuntimeConfig({
    mode: 'production',
    apiBaseUrl: 'https://files.example.com///',
    isNativePlatform: false,
  });

  assert.equal(cfg.mode, 'production');
  assert.equal(cfg.isProduction, true);
  assert.equal(cfg.apiBaseUrl, 'https://files.example.com');
  assert.equal(cfg.useNativeDeviceStorage, false);
  assert.equal(normalizeApiBaseUrl('  '), '');
});

test('Native Capacitor shell uses device storage only when no remote API URL is configured', () => {
  const offlineNative = resolveRuntimeConfig({
    mode: 'production',
    apiBaseUrl: '',
    isNativePlatform: true,
  });
  assert.equal(offlineNative.useNativeDeviceStorage, true);

  const remoteNative = resolveRuntimeConfig({
    mode: 'production',
    apiBaseUrl: 'https://api.example.com',
    isNativePlatform: true,
  });
  assert.equal(remoteNative.useNativeDeviceStorage, false);
});

test('formatBackendConnectionError gives beginner-friendly local guidance when no remote URL is set', () => {
  const localMsg = formatBackendConnectionError('ECONNREFUSED', '');
  assert.match(localMsg, /npm run dev/);
  assert.match(localMsg, /Local backend API/);
  assert.match(localMsg, /ECONNREFUSED/);

  const remoteMsg = formatBackendConnectionError('Failed to fetch', 'https://api.example.com');
  assert.match(remoteMsg, /https:\/\/api\.example\.com/);
  assert.doesNotMatch(remoteMsg, /npm run dev/);
});

test('Web API client throws BackendUnavailableError instead of pretending operations succeeded when backend is stopped', async () => {
  assert.equal(isStandaloneMode(), false, 'Web runtime must not start in standalone mock mode');

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new TypeError('fetch failed: ECONNREFUSED');
  }) as typeof fetch;

  try {
    await assert.rejects(
      () => api.getOverview(),
      (err: unknown) => err instanceof BackendUnavailableError && /npm run dev/i.test(err.message)
    );

    const state = getBackendConnectionState();
    assert.equal(state.status, 'unreachable');
    assert.ok(state.error && state.error.includes('npm run dev'));
    assert.equal(isStandaloneMode(), false, 'Unreachable backend must NOT silently activate web mock mode');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
