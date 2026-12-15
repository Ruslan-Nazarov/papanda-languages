import type { ConfigContext, ExpoConfig } from 'expo/config';

const BLOCKED_PERMISSIONS = [
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.SYSTEM_ALERT_WINDOW',
];

export default ({ config }: ConfigContext): ExpoConfig => {
  const { versionCode: _localVersionCode, ...android } = config.android ?? {};
  return {
    ...config,
    name: config.name ?? 'papanda',
    slug: config.slug ?? 'papanda-app',
    ios: { ...config.ios, bundleIdentifier: 'com.papanda.app' },
    android: {
      ...android,
      package: 'com.papanda.app',
      permissions: ['INTERNET'],
      blockedPermissions: BLOCKED_PERMISSIONS,
      // Android backup keeps learning progress; the AI Hub token and gateway
      // URL in SecureStore are excluded by the expo-secure-store plugin.
      allowBackup: true,
    },
    plugins: [['expo-secure-store', { configureAndroidBackup: true }]],
  };
};
