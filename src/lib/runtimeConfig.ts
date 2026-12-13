import { Capacitor } from '@capacitor/core';

export type RuntimeEnvironmentMode = 'development' | 'production';

export interface RuntimeConfig {
  mode: RuntimeEnvironmentMode;
  isDevelopment: boolean;
  isProduction: boolean;
  isNativePlatform: boolean;
  /**
   * Optional remote API origin (only needed when the frontend or Android APK
   * connects to a separately hosted backend). Leave empty during local development
   * so requests use the local same-origin `/api` backend directly.
   */
  apiBaseUrl: string;
  /**
   * True ONLY when running inside a native Capacitor Android/iOS shell without a
   * remote backend URL (backed by real device filesystem APIs, never web mocks).
   */
  useNativeDeviceStorage: boolean;
  /**
   * Web/local development must ALWAYS call the real backend API and surface a
   * clear connection error if the backend is stopped instead of faking results.
   */
  allowWebMockFallback: false;
}

export function normalizeApiBaseUrl(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/\/+$/, '');
}

export function resolveRuntimeConfig(overrides?: {
  mode?: string;
  apiBaseUrl?: string;
  isNativePlatform?: boolean;
}): RuntimeConfig {
  const viteEnv =
    (import.meta as unknown as { env?: Record<string, string | boolean | undefined> }).env || {};
  const rawMode =
    overrides?.mode ??
    (typeof viteEnv.MODE === 'string' ? viteEnv.MODE : undefined) ??
    (typeof process !== 'undefined' ? process.env?.NODE_ENV : undefined) ??
    'development';
  const isProduction = rawMode === 'production';
  const mode: RuntimeEnvironmentMode = isProduction ? 'production' : 'development';

  const rawApiBase =
    overrides?.apiBaseUrl !== undefined
      ? overrides.apiBaseUrl
      : typeof viteEnv.VITE_API_BASE_URL === 'string'
        ? viteEnv.VITE_API_BASE_URL
        : '';
  const apiBaseUrl = normalizeApiBaseUrl(rawApiBase);

  let isNativePlatform = false;
  if (overrides?.isNativePlatform !== undefined) {
    isNativePlatform = overrides.isNativePlatform;
  } else {
    try {
      isNativePlatform = Capacitor.isNativePlatform();
    } catch {
      isNativePlatform = false;
    }
  }

  return {
    mode,
    isDevelopment: !isProduction,
    isProduction,
    isNativePlatform,
    apiBaseUrl,
    useNativeDeviceStorage: isNativePlatform && !apiBaseUrl,
    allowWebMockFallback: false,
  };
}

export function getBackendTargetDescription(apiBaseUrl: string): string {
  return apiBaseUrl ? apiBaseUrl : 'Local backend API (/api)';
}

export function formatBackendConnectionError(detail?: string, apiBaseUrl = ''): string {
  const target = getBackendTargetDescription(apiBaseUrl);
  const base = apiBaseUrl
    ? `Cannot reach the configured backend server (${target}). Check that the server is running and accessible.`
    : `Cannot connect to the local backend server (${target}). Start the local server with "npm run dev" and click Retry.`;
  if (!detail) return base;
  const cleanDetail = detail.trim();
  if (!cleanDetail || cleanDetail === base) return base;
  return `${base} (${cleanDetail})`;
}
