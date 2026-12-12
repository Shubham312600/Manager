import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.nexus.filemanager',
  appName: 'Nexus File Manager',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    hostname: 'arched-axle-n6t0w.web.app',
    cleartext: true,
    allowNavigation: [
      'arched-axle-n6t0w.firebaseapp.com',
      '*.firebaseapp.com',
      'google.com',
      'accounts.google.com',
      '*.google.com',
      '*.*.google.com',
      '*.google.*',
      '*.google.co.*',
      '*.google.com.*',
      'youtube.com',
      'accounts.youtube.com',
      '*.youtube.com',
      '*.googleapis.com',
      '*.*.googleapis.com',
      '*.googleusercontent.com',
      '*.*.googleusercontent.com',
      '*.gstatic.com',
      '*.*.gstatic.com',
    ],
  },
  android: {
    allowMixedContent: true,
    captureInput: true,
    webContentsDebuggingEnabled: false,
    overrideUserAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
    },
  },
};

export default config;
