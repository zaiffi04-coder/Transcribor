import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.transcriptor.app',
  appName: 'Transcriptor',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
};

export default config;
