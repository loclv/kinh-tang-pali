import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import identity from '../../apps/mobile/app-identity.json' with { type: 'json' };
import type { AppConfigEnvironment } from '../../apps/mobile/app.config';

// App Store name/subtitle 30, keyword field 100 (comma-joined), description 4000;
// Google Play title 30, short description 80, full description 4000.
const LIMITS = { title: 30, subtitle: 30, keywords: 100, shortDescription: 80, description: 4000 } as const;
const locales = Object.keys(identity.storeListings) as (keyof typeof identity.storeListings)[];
const length = (text: string): number => [...text].length;
interface LocaleStrings { ios: { CFBundleDisplayName: string }; android: { app_name: string } }
const resolveConfig = async (variant: 'production' | 'preview') => {
  const { createAppConfig } = await import('../../apps/mobile/app.config');
  const config = createAppConfig({ EXPO_PUBLIC_APP_VARIANT: variant, EAS_BUILD_PROFILE: '' });
  return {
    name: config.name,
    version: config.version,
    locales: config.locales as Record<string, LocaleStrings>,
    plugins: config.plugins as unknown[],
  };
};

const appConfigEnvironment = (overrides: AppConfigEnvironment = {}): AppConfigEnvironment => ({
  EXPO_PUBLIC_APP_VARIANT: 'production',
  EAS_BUILD_PROFILE: 'development',
  ...overrides,
});

test('every store listing fits App Store and Google Play limits', () => {
  for (const locale of locales) {
    const listing = identity.storeListings[locale];
    assert.ok(length(listing.title) <= LIMITS.title, `${locale} title: ${length(listing.title)}`);
    assert.ok(length(listing.subtitle) <= LIMITS.subtitle, `${locale} subtitle: ${length(listing.subtitle)}`);
    const keywords = listing.keywords.join(',');
    assert.ok(length(keywords) <= LIMITS.keywords, `${locale} keywords: ${length(keywords)}`);
    assert.ok(length(listing.shortDescription) <= LIMITS.shortDescription, `${locale} short description: ${length(listing.shortDescription)}`);
    const description = listing.description.join('\n');
    assert.ok(length(description) <= LIMITS.description, `${locale} description: ${length(description)}`);
    assert.ok(!/[<>]/.test(description), `${locale} description must be plain text`);
  }
});

test('store URLs are public HTTPS pages on the project site', () => {
  for (const [key, value] of Object.entries(identity.urls)) {
    if (key === 'contactEmail') {
      assert.match(value, /^[^@\s]+@[^@\s]+\.[a-z]+$/);
      continue;
    }
    const url = new URL(value);
    assert.equal(url.protocol, 'https:', key);
    assert.equal(url.host, 'streamentry.github.io', key);
  }
  assert.ok(identity.urls.privacyPolicy.endsWith('/privacy/'));
});


test('app store URLs point to the current iOS and Android listings', () => {
  const ios = new URL(identity.storeUrls.ios);
  const android = new URL(identity.storeUrls.android);
  assert.equal(ios.protocol, 'https:');
  assert.equal(ios.hostname, 'apps.apple.com');
  assert.equal(ios.pathname, '/vn/app/id6841761612');
  assert.equal(android.protocol, 'https:');
  assert.equal(android.hostname, 'play.google.com');
  assert.equal(android.pathname, '/store/apps/details');
  assert.equal(android.searchParams.get('id'), 'io.github.streamentry.kinhtangpali');
});

test('reference translators are credited by name, not merged into one', () => {
  // AGENTS.md: credit is per text; Indacanda translated most of the Khuddaka, not Thích Minh Châu.
  const vi = identity.storeListings.vi.description.join('\n');
  for (const name of ['Thích Minh Châu', 'Indacanda', 'Sujato']) assert.ok(vi.includes(name), name);
});

test('every listing language has a home-screen name and the default language exists', () => {
  assert.deepEqual(Object.keys(identity.homeScreenNames).sort(), [...locales].sort());
  assert.ok(identity.defaultLocale in identity.homeScreenNames);
});

test('listing text is NFC so Vietnamese diacritics count and match as typed', () => {
  for (const locale of locales) {
    const { title, subtitle, keywords, shortDescription } = identity.storeListings[locale];
    for (const text of [title, subtitle, shortDescription, ...keywords, identity.homeScreenNames[locale]]) {
      assert.equal(text, text.normalize('NFC'), `${locale}: ${text}`);
    }
  }
});

test('keywords are unique, trimmed and contain no separator', () => {
  for (const locale of locales) {
    const { keywords } = identity.storeListings[locale];
    assert.equal(new Set(keywords.map(word => word.toLowerCase())).size, keywords.length, locale);
    for (const word of keywords) {
      assert.equal(word, word.trim());
      assert.ok(!word.includes(','), word);
    }
  }
});

// Apple 2.3.8 asks that the device name be similar to the store name. The editor chose (2026-12-09)
// "contains" over "starts with", so the store title can lead with the searched phrase.
test('the store title contains the name shown on the device, as Apple expects', () => {
  for (const locale of locales) {
    assert.ok(identity.storeListings[locale].title.includes(identity.homeScreenNames[locale]), locale);
  }
});

test('app config localizes the home-screen name on both platforms and keeps the preview label', async () => {
  const { version: _version, plugins, ...production } = await resolveConfig('production');
  assert.deepEqual(production, {
    name: 'Kinh Nikaya',
    locales: {
      vi: { ios: { CFBundleDisplayName: 'Kinh Nikaya' }, android: { app_name: 'Kinh Nikaya' } },
      en: { ios: { CFBundleDisplayName: 'Pali Canon' }, android: { app_name: 'Pali Canon' } },
    },
  });
  assert.ok(plugins.some(plugin => Array.isArray(plugin) && plugin[0] === 'expo-localization'
    && JSON.stringify(plugin[1]).includes('"en"') && JSON.stringify(plugin[1]).includes('"vi"')),
  'system language settings must advertise both supported interface languages');
  const preview = await resolveConfig('preview');
  assert.equal(preview.name, 'Kinh Nikaya Preview');
  assert.equal(preview.locales.en.ios.CFBundleDisplayName, 'Pali Canon Preview');
  assert.equal(preview.locales.vi.android.app_name, 'Kinh Nikaya Preview');
});

test('app config validates variants, build numbers, and local HTTP release boundaries', async () => {
  const { createAppConfig } = await import('../../apps/mobile/app.config');
  const defaults = createAppConfig(appConfigEnvironment({ EAS_BUILD_PROFILE: 'production' }));
  assert.equal(defaults.scheme, 'kinhtangpali');
  assert.deepEqual(defaults.platforms, ['ios', 'android']);
  assert.equal(defaults.userInterfaceStyle, 'light');
  assert.equal(defaults.orientation, 'default');
  assert.equal(defaults.ios?.bundleIdentifier, 'io.github.streamentry.kinhtangpali');
  assert.equal(defaults.ios?.buildNumber, '1');
  assert.equal(defaults.ios?.supportsTablet, true);
  assert.equal(defaults.ios?.infoPlist?.ITSAppUsesNonExemptEncryption, false);
  assert.equal(defaults.android?.package, 'io.github.streamentry.kinhtangpali');
  assert.equal(defaults.android?.versionCode, 1);
  assert.deepEqual(defaults.android?.blockedPermissions, [
    'android.permission.RECORD_AUDIO',
    'com.google.android.c2dm.permission.RECEIVE',
  ]);
  const audioPlugin = defaults.plugins?.find((plugin: unknown) => Array.isArray(plugin) && plugin[0] === 'expo-audio') as
    [string, { enableBackgroundPlayback?: boolean; recordAudioAndroid?: boolean }] | undefined;
  assert.equal(audioPlugin?.[1].enableBackgroundPlayback, true);
  assert.equal(audioPlugin?.[1].recordAudioAndroid, false);
  assert.ok(defaults.plugins?.includes('./plugins/withLocalNotificationsOnly.cjs'));

  const localHttp = createAppConfig(appConfigEnvironment({
    EXPO_PUBLIC_SITE_URL: 'http://127.0.0.1:8081/kinh-tang-pali/', APP_BUILD_NUMBER: '9',
  }));
  assert.equal(localHttp.ios?.buildNumber, '9');
  assert.equal(localHttp.android?.versionCode, 9);
  assert.deepEqual((localHttp.ios?.infoPlist as Record<string, unknown>).NSAppTransportSecurity,
    { NSAllowsLocalNetworking: true });
  const localNetworking = localHttp.plugins?.find((plugin: unknown) => Array.isArray(plugin) && plugin[0] === 'expo-build-properties') as
    [string, { android?: { usesCleartextTraffic?: boolean } }] | undefined;
  assert.equal(localNetworking?.[1].android?.usesCleartextTraffic, true);

  const production = createAppConfig(appConfigEnvironment({
    EAS_BUILD_PROFILE: 'production', EXPO_PUBLIC_SITE_URL: 'https://streamentry.github.io/kinh-tang-pali/',
  }));
  assert.equal(production.ios?.infoPlist?.NSAppTransportSecurity, undefined);
  const productionNetworking = production.plugins?.find((plugin: unknown) => Array.isArray(plugin) && plugin[0] === 'expo-build-properties') as
    [string, { android?: { usesCleartextTraffic?: boolean } }] | undefined;
  assert.equal(productionNetworking?.[1].android?.usesCleartextTraffic, false);

  assert.throws(() => createAppConfig(appConfigEnvironment({ EXPO_PUBLIC_APP_VARIANT: 'staging' })),
    /EXPO_PUBLIC_APP_VARIANT must be production or preview/);
  for (const url of [
    'not a URL',
    'ftp://streamentry.github.io/kinh-tang-pali/',
    'https://user:pass@streamentry.github.io/kinh-tang-pali/',
    'https://:pass@streamentry.github.io/kinh-tang-pali/',
    'https://streamentry.github.io/kinh-tang-pali/?preview=1',
    'https://streamentry.github.io/kinh-tang-pali/#section',
  ]) {
    assert.throws(() => createAppConfig(appConfigEnvironment({ EXPO_PUBLIC_SITE_URL: url })));
  }
  assert.throws(() => createAppConfig(appConfigEnvironment({
    EAS_BUILD_PROFILE: 'production', EXPO_PUBLIC_SITE_URL: 'http://localhost:4321/',
  })), /Production builds must use an HTTPS website/);
  assert.throws(() => createAppConfig(appConfigEnvironment({
    EXPO_PUBLIC_APP_VARIANT: 'preview', EAS_BUILD_PROFILE: 'production',
  })), /production EAS profile must use the production app variant/);
  for (const buildNumber of ['0', '-1', '1.5', 'NaN', '9007199254740992']) {
    assert.throws(() => createAppConfig(appConfigEnvironment({ APP_BUILD_NUMBER: buildNumber })),
      /APP_BUILD_NUMBER must be a positive integer/);
  }
});

test('the store version comes from app-identity.json, and the app shows that same version', async () => {
  // Settings once said 0.1.0 (package.json) while the stores got 1.0.0 from a literal in app.config.ts.
  assert.match(identity.version, /^\d+\.\d+\.\d+$/);
  assert.equal((await resolveConfig('production')).version, identity.version);
  assert.equal((await resolveConfig('preview')).version, identity.version);
  const app = readFileSync(new URL('../../apps/mobile/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes('{identity.version}'), 'settings must render identity.version');
  assert.ok(!/Kinh Tạng Pāli · \d/.test(app), 'settings must not hard-code a version');
});

test('English store listing describes the bilingual interface accurately', () => {
  const english = identity.storeListings.en.description.join('\n');
  const vietnamese = identity.storeListings.vi.description.join('\n');
  assert.ok(english.includes('interface is available in English and Vietnamese'));
  assert.ok(english.includes('English interface opens available English passages by default; Vietnamese opens Việt 2026.'));
  assert.ok(vietnamese.includes('English mở bản Anh có sẵn theo mặc định; tiếng Việt mở Việt 2026.'));
  assert.ok(!english.includes("app's interface and its new translation are in Vietnamese"));
});

test('App Store release metadata creates the version before app info and maps what is new by locale', () => {
  const asc = readFileSync(new URL('../../apps/mobile/scripts/store_asc.py', import.meta.url), 'utf8');
  const createVersion = asc.indexOf('(\"version\", set_version)');
  const updateAppInfo = asc.indexOf('(\"info\", set_app_info)');
  assert.ok(createVersion >= 0 && updateAppInfo > createVersion,
    'create an editable app version before editing app-wide metadata');
  assert.match(asc, /\"whatsNew\": WHATS_NEW\[locale\]/,
    'App Store whatsNew must use the App Store locale key');
});

test('App Review notes describe the current Home and Saved navigation', () => {
  const asc = readFileSync(new URL('../../apps/mobile/scripts/store_asc.py', import.meta.url), 'utf8');
  assert.ok(asc.includes('Recent reading and listening appear on Home'));
  assert.ok(asc.includes('bookmarks and full history are under Saved'));
  assert.ok(!asc.includes(`tabs 'Đang đọc' / 'Đang nghe'`));
});

test('Google Play OAuth token requests have a bounded timeout', () => {
  const play = readFileSync(new URL('../../apps/mobile/scripts/store_play.py', import.meta.url), 'utf8');
  assert.match(play, /TOKEN_REQUEST_TIMEOUT_SECONDS\s*=\s*30/);
  assert.match(play,
    /urlopen\(\s*urllib\.request\.Request\("https:\/\/oauth2\.googleapis\.com\/token", data=body\),\s*timeout=TOKEN_REQUEST_TIMEOUT_SECONDS\s*,?\s*\)/);
});

test('iOS upload instructions use current App Store Connect API key flags', () => {
  const release = readFileSync(new URL('../../apps/mobile/scripts/release-ios.sh', import.meta.url), 'utf8');
  assert.ok(release.includes('API_PRIVATE_KEYS_DIR="$(dirname "$ASC_KEY_PATH")"'));
  assert.ok(release.includes('--api-key "$ASC_KEY_ID" --api-issuer "$ASC_ISSUER_ID"'));
  assert.ok(release.includes('signing_certificate="${IOS_SIGNING_CERTIFICATE:-iPhone Distribution}"'));
  assert.ok(release.includes('<key>signingCertificate</key><string>$signing_certificate</string>'));
  assert.ok(!release.includes('--apiKey') && !release.includes('--apiIssuer'));
});
