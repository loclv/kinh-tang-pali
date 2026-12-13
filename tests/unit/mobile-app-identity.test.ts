import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import identity from '../../apps/mobile/app-identity.json' with { type: 'json' };

// App Store name/subtitle 30, keyword field 100 (comma-joined), description 4000;
// Google Play title 30, short description 80, full description 4000.
const LIMITS = { title: 30, subtitle: 30, keywords: 100, shortDescription: 80, description: 4000 } as const;
const locales = Object.keys(identity.storeListings) as (keyof typeof identity.storeListings)[];
const length = (text: string): number => [...text].length;
const appConfig = fileURLToPath(new URL('../../apps/mobile/app.config.ts', import.meta.url));

interface LocaleStrings { ios: { CFBundleDisplayName: string }; android: { app_name: string } }
const resolveConfig = (variant: 'production' | 'preview'): {
  name: string;
  version: string;
  locales: Record<string, LocaleStrings>;
  plugins: unknown[];
} =>
  JSON.parse(execFileSync(process.execPath, [
    '--import', 'tsx', '--input-type=module', '-e',
    // apps/mobile is CommonJS, so the ESM import wraps module.exports once more.
    `const m = await import(${JSON.stringify(appConfig)}); const c = m.default?.default ?? m.default; console.log(JSON.stringify({ name: c.name, version: c.version, locales: c.locales, plugins: c.plugins }));`,
  ], { env: { ...process.env, EXPO_PUBLIC_APP_VARIANT: variant, EAS_BUILD_PROFILE: '' }, encoding: 'utf8' }));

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

test('app config localizes the home-screen name on both platforms and keeps the preview label', () => {
  const { version: _version, plugins, ...production } = resolveConfig('production');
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
  const preview = resolveConfig('preview');
  assert.equal(preview.name, 'Kinh Nikaya Preview');
  assert.equal(preview.locales.en.ios.CFBundleDisplayName, 'Pali Canon Preview');
  assert.equal(preview.locales.vi.android.app_name, 'Kinh Nikaya Preview');
});

test('the store version comes from app-identity.json, and the app shows that same version', () => {
  // Settings once said 0.1.0 (package.json) while the stores got 1.0.0 from a literal in app.config.ts.
  assert.match(identity.version, /^\d+\.\d+\.\d+$/);
  assert.equal(resolveConfig('production').version, identity.version);
  assert.equal(resolveConfig('preview').version, identity.version);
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

test('iOS upload instructions use current App Store Connect API key flags', () => {
  const release = readFileSync(new URL('../../apps/mobile/scripts/release-ios.sh', import.meta.url), 'utf8');
  assert.ok(release.includes('API_PRIVATE_KEYS_DIR="$(dirname "$ASC_KEY_PATH")"'));
  assert.ok(release.includes('--api-key "$ASC_KEY_ID" --api-issuer "$ASC_ISSUER_ID"'));
  assert.ok(release.includes('signing_certificate="${IOS_SIGNING_CERTIFICATE:-iPhone Distribution}"'));
  assert.ok(release.includes('<key>signingCertificate</key><string>$signing_certificate</string>'));
  assert.ok(!release.includes('--apiKey') && !release.includes('--apiIssuer'));
});
