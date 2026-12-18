import type { CapacitorConfig } from '@capacitor/cli';

const DEFAULT_SERVER_URL = 'https://asset-esstee.vercel.app/login';
const serverUrl = process.env.CAPACITOR_SERVER_URL?.trim() || DEFAULT_SERVER_URL;

let serverHost = 'asset-esstee.vercel.app';
try {
  serverHost = new URL(serverUrl).hostname;
} catch {
  // Keep default hostname if CAPACITOR_SERVER_URL is malformed
}

const config: CapacitorConfig = {
  appId: 'com.maintenance.module',
  appName: 'GEAR TRACK',
  webDir: 'mobile-shell',
  server: {
    url: serverUrl,
    cleartext: serverUrl.startsWith('http://'),
    allowNavigation: [serverHost],
  },
  plugins: {
    SystemBars: {
      style: 'LIGHT',
      insetsHandling: 'disable',
    },
  },
};

export default config;
