import type { CapacitorConfig } from '@capacitor/cli';

const isCapacitorDevMode = process.env.CAPACITOR_DEV_MODE === 'true';
const devServerUrl = isCapacitorDevMode ? process.env.CAPACITOR_DEV_SERVER_URL?.trim() : undefined;

const config: CapacitorConfig = {
  appId: 'com.nexus.filemanager',
  appName: 'ZManager',
  webDir: 'dist',
  server: {
    // Production strictly uses HTTPS with cleartext disabled so Firebase Auth OAuth
    // redirects stay on https://arched-axle-n6t0w.web.app and no cleartext traffic is permitted.
    androidScheme: 'https',
    hostname: 'arched-axle-n6t0w.web.app',
    cleartext: isCapacitorDevMode,
    ...(devServerUrl ? { url: devServerUrl } : {}),
    allowNavigation: [
      'arched-axle-n6t0w.web.app',
      'arched-axle-n6t0w.firebaseapp.com',
      'accounts.google.com',
      '*.google.com',
      '*.googleapis.com',
      '*.gstatic.com',
    ],
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1500,
      backgroundColor: '#070b14',
      showSpinner: false,
      androidScaleType: 'CENTER_CROP',
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#070b14',
      overlaysWebView: false,
    },
  },
  android: {
    // Mixed content is strictly disabled in production; only opt-in for explicit local dev mode
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: isCapacitorDevMode,
  },
};

export default config;
