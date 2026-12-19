import type { ExpoConfig } from 'expo/config';
import tokens from '../../source/design-tokens.json';
import identity from './app-identity.json';

const color = (name: 'paper' | 'accent') => '#' + tokens[name].$value.components
  .map(value => Math.round(value * 255).toString(16).padStart(2, '0')).join('');
/** Apple "Data Not Linked to You": Usage Data (Product Interaction) and Identifiers (Device ID, the random install id). */
export const APP_PRIVACY_COLLECTED_DATA = ['NSPrivacyCollectedDataTypeProductInteraction', 'NSPrivacyCollectedDataTypeDeviceID'].map(type => ({
  NSPrivacyCollectedDataType: type,
  NSPrivacyCollectedDataTypeLinked: false,
  NSPrivacyCollectedDataTypeTracking: false,
  NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAnalytics'],
}));

export interface AppConfigEnvironment {
  EXPO_PUBLIC_APP_VARIANT?: string;
  EXPO_PUBLIC_SITE_URL?: string;
  EAS_BUILD_PROFILE?: string;
  APP_BUILD_NUMBER?: string;
}

/** Build the Expo config from explicit environment values so release rules are unit-testable. */
export function createAppConfig(environment: AppConfigEnvironment = process.env as AppConfigEnvironment): ExpoConfig {
  const variant = environment.EXPO_PUBLIC_APP_VARIANT ?? 'production';
  if (!['production', 'preview'].includes(variant)) {
    throw new Error('EXPO_PUBLIC_APP_VARIANT must be production or preview.');
  }
  const preview = variant === 'preview';
  // Home-screen name follows the device language; store listings in app-identity.json are entered by hand.
  const homeScreenName = (name: string) => preview ? `${name} Preview` : name;
  const locales = Object.fromEntries(Object.entries(identity.homeScreenNames).map(([lang, name]) => [
    lang,
    { ios: { CFBundleDisplayName: homeScreenName(name) }, android: { app_name: homeScreenName(name) } },
  ]));
  const applicationId = `io.github.streamentry.kinhtangpali${preview ? '.preview' : ''}`;
  const site = new URL(environment.EXPO_PUBLIC_SITE_URL ?? 'https://streamentry.github.io/kinh-tang-pali/');
  const localHttp = site.protocol === 'http:';
  if (!['http:', 'https:'].includes(site.protocol) || site.username || site.password || site.search || site.hash) {
    throw new Error('EXPO_PUBLIC_SITE_URL must be an HTTP(S) website base URL without credentials, query, or hash.');
  }
  if (environment.EAS_BUILD_PROFILE === 'production' && localHttp) {
    throw new Error('Production builds must use an HTTPS website.');
  }
  if (environment.EAS_BUILD_PROFILE === 'production' && preview) {
    throw new Error('The production EAS profile must use the production app variant.');
  }
  // Store build number (Android versionCode, iOS CFBundleVersion) for local release builds;
  // each upload to App Store Connect or Google Play needs a higher one. EAS builds keep their remote counter.
  const buildNumber = Number(environment.APP_BUILD_NUMBER ?? '1');
  if (!Number.isSafeInteger(buildNumber) || buildNumber < 1) {
    throw new Error('APP_BUILD_NUMBER must be a positive integer.');
  }

  return {
    name: homeScreenName(identity.homeScreenNames[identity.defaultLocale as keyof typeof identity.homeScreenNames]),
    locales,
    slug: 'kinh-tang-pali',
    version: identity.version,
    scheme: preview ? 'kinhtangpali-preview' : 'kinhtangpali',
    platforms: ['ios', 'android'],
    userInterfaceStyle: 'light',
    orientation: 'default',
    icon: './assets/icon.png',
    backgroundColor: color('paper'),
    ios: {
      bundleIdentifier: applicationId,
      // Publisher: CLOUDJET SOLUTIONS PTE. LTD., the team that publishes the StreamEntry apps.
      appleTeamId: '7MBXZKYSY4',
      buildNumber: String(buildNumber),
      supportsTablet: true,
      infoPlist: {
        ITSAppUsesNonExemptEncryption: false,
        ...(localHttp ? { NSAppTransportSecurity: { NSAllowsLocalNetworking: true } } : {}),
      },
      // Matches the App Store Connect "App Privacy" answers and the privacy page: anonymous usage statistics are on by
      // default, not linked to the person and not used for tracking (docs/telemetry-default-on-decision-2026-12-19.md).
      privacyManifests: {
        NSPrivacyTracking: false,
        NSPrivacyTrackingDomains: [],
        NSPrivacyCollectedDataTypes: APP_PRIVACY_COLLECTED_DATA,
      },
    },
    android: {
      package: applicationId,
      versionCode: buildNumber,
      adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: color('paper') },
      blockedPermissions: [
        'android.permission.RECORD_AUDIO',
        'com.google.android.c2dm.permission.RECEIVE',
      ],
    },
    plugins: [
      ['expo-localization', { supportedLocales: { ios: ['en', 'vi'], android: ['en', 'vi'] } }],
      ['expo-audio', { microphonePermission: false, recordAudioAndroid: false, enableBackgroundPlayback: true, enableBackgroundRecording: false }],
      'expo-sqlite',
      ['expo-notifications', { enableRemoteNotifications: false }],
      './plugins/withLocalNotificationsOnly.cjs',
      'expo-sharing',
      'expo-status-bar',
      ['expo-build-properties', { android: { usesCleartextTraffic: localHttp } }],
      ['expo-splash-screen', { image: './assets/splash-icon.png', imageWidth: 96, backgroundColor: color('paper') }],
    ],
  };
}

export default createAppConfig();
