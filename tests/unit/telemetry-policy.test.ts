import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import identity from '../../apps/mobile/app-identity.json' with { type: 'json' };
import { translate } from '../../apps/mobile/src/localization';

/**
 * The owner decision of 2026-12-19 (docs/telemetry-default-on-decision-2026-12-19.md) makes anonymous usage statistics
 * default-on with an off switch. Every place that tells people what the product does with their data must say so, or a
 * privacy claim becomes false. These tests pin the wording that would turn false if someone reverts one place only.
 */
const read = (path: string) => readFileSync(path, 'utf8');
const flat = (text: string) => text.replace(/\s+/g, ' ');
const privacy = flat(read('src/pages/privacy.astro'));
const mobileDocs = read('docs/mobile-app.md');
const stale: [string, RegExp][] = [
  ['Vietnamese statistics "off by default"', /thống kê[^.]{0,120}mặc định tắt|mặc định tắt[^.]{0,120}thống kê/i],
  ['Vietnamese "only if you turn it on"', /chỉ khi bạn bật/i],
  ['Vietnamese "optional"', /tùy chọn và mặc định/i],
  ['English statistics "off by default"', /statistics[^.]{0,120}off by default|off by default[^.]{0,120}statistics/i],
  ['English "only if you turn it on"', /only if you turn it on/i],
  ['"opt-in" statistics', /opt-in (anonymous )?(usage )?statistics|statistics (are|is) opt-in/i],
  ['"none of it is sent to any server" without the telemetry carve-out', /Data only on your device|Dữ liệu chỉ nằm trên thiết bị của bạn/],
];

test('the privacy page says the statistics are on by default, in Vietnamese and English, and that they can be turned off', () => {
  assert.match(privacy, /mặc định bật, bạn tắt được/);
  assert.match(privacy, /on by default, you can turn them off/);
  assert.match(privacy, /Chia sẻ thống kê sử dụng ẩn danh/);
  assert.match(privacy, /Share anonymous usage statistics/);
  assert.match(privacy, /không dùng để theo dõi bạn/);
  assert.match(privacy, /not used to track you/);
});

test('the privacy page is honest about Google Analytics: still loaded, and not controlled by the new switch', () => {
  assert.match(privacy, /Google Analytics vẫn được tải trên các trang của website và không có công tắc nào của chúng tôi điều khiển nó/);
  assert.match(privacy, /Google Analytics still loads on the website’s pages and none of our switches control it/);
  assert.match(privacy, /Công tắc này không điều khiển Google Analytics/);
  assert.match(privacy, /This switch does not control Google Analytics/);
});

test('what stays true is still said: no account, no ads, progress and bookmarks stay on the device', () => {
  assert.match(privacy, /không có tài khoản, không bán dữ liệu và không hiển thị quảng cáo/);
  assert.match(privacy, /have no accounts, sell no data and show no ads/);
  assert.match(privacy, /Những dữ liệu này không được gửi đến máy chủ nào/);
  assert.match(privacy, /none of it is sent to any server/);
});

test('the privacy page never lists content in the statistics and promises DNT / GPC keep them off', () => {
  for (const never of ['từ khóa tìm kiếm', 'địa chỉ trang', 'mã bài kinh', 'tên bản audio', 'vị trí đọc']) assert.ok(privacy.includes(never), never);
  for (const never of ['search terms', 'page addresses', 'passage ids', 'audio titles', 'reading positions']) assert.ok(privacy.includes(never), never);
  assert.match(privacy, /Do Not Track hoặc Global Privacy Control, thống kê này luôn tắt/);
  assert.match(privacy, /Do Not Track or Global Privacy Control, these statistics stay off/);
});

test('no stale opt-in wording survives in the page, the app copy, the store listing or the docs', () => {
  const sources: Record<string, string> = {
    'src/pages/privacy.astro': privacy,
    'src/components/TelemetryConsent.astro': read('src/components/TelemetryConsent.astro'),
    'docs/mobile-app.md': mobileDocs,
    'README.md': read('README.md'),
    'apps/mobile/app-identity.json': read('apps/mobile/app-identity.json'),
    'apps/mobile/src/TelemetrySettings.tsx': read('apps/mobile/src/TelemetrySettings.tsx'),
  };
  for (const language of ['en', 'vi'] as const) for (const key of ['settings.usageStats', 'settings.usageStatsSummary', 'settings.usageStatsToggle', 'settings.reminderLocal'] as const) {
    sources[`app string ${language}:${key}`] = translate(language, key);
  }
  for (const [name, text] of Object.entries(sources)) for (const [what, pattern] of stale) assert.ok(!pattern.test(text), `${name} still says ${what}`);
});

test('the privacy page and the app string both say the app counts searches and audio plays, as the code does', () => {
  assert.match(privacy, /đã dùng tìm kiếm, đã phát audio \(chỉ ghi nhận việc có tìm hay có phát, trên website và trong ứng dụng\)/);
  assert.match(privacy, /used search, played audio \(only the fact that you searched or played, on the website and in the app\)/);
  assert.match(translate('en', 'settings.usageStatsSummary'), /whether you searched or played audio/);
  assert.match(translate('vi', 'settings.usageStatsSummary'), /việc có tìm kiếm hay phát audio/);
  assert.match(read('apps/mobile/App.tsx'), /onSearchUsed=\{\(\) => telemetry\.feature\('search'\)\}/);
});

test('the privacy page lists the platform, the app name and environment and the library version that every event carries', () => {
  assert.match(privacy, /loại nền tảng \(web, iOS hoặc Android\)/);
  assert.match(privacy, /phiên bản của thư viện thống kê/);
  assert.match(privacy, /the platform \(web, iOS or Android\)/);
  assert.match(privacy, /the version of the statistics library/);
});

test('the app Settings row is on by default in both languages and names what is sent and what is not', () => {
  assert.equal(translate('en', 'settings.usageStatsToggle'), 'Share anonymous usage statistics');
  assert.match(translate('en', 'settings.usageStatsSummary'), /^On by default\./);
  assert.match(translate('en', 'settings.usageStatsSummary'), /Not linked to you and not used for tracking/);
  assert.match(translate('vi', 'settings.usageStatsSummary'), /^Mặc định bật\./);
  assert.match(translate('vi', 'settings.usageStatsSummary'), /không dùng để theo dõi/);
  for (const language of ['en', 'vi'] as const) assert.match(translate(language, 'settings.usageStatsSummary'), language === 'en' ? /never sends what you read or search/ : /Không gửi nội dung bạn đọc hay tìm/);
});

test('the store listing tells people the app sends anonymous statistics, in both languages, without overstating what stays on the device', () => {
  for (const [locale, listing] of Object.entries(identity.storeListings)) {
    const text = listing.description.join('\n');
    assert.match(text, locale === 'vi' ? /thống kê sử dụng ẩn danh/ : /anonymous usage statistics/, locale);
    assert.match(text, locale === 'vi' ? /Mặc định bật; tắt tại Cài đặt/ : /On by default; turn them off in Settings/, locale);
    assert.match(text, locale === 'vi' ? /Vị trí đọc, dấu trang và ghi chú chỉ nằm trên máy bạn/ : /Reading positions, bookmarks and notes stay on your device/, locale);
  }
});

test('the iOS privacy manifest declares Product Interaction and Device ID, not linked, not for tracking', async () => {
  const { createAppConfig } = await import('../../apps/mobile/app.config');
  const manifest = createAppConfig({ EXPO_PUBLIC_APP_VARIANT: 'production', EAS_BUILD_PROFILE: '' }).ios?.privacyManifests;
  assert.ok(manifest);
  assert.equal(manifest.NSPrivacyTracking, false);
  assert.deepEqual(manifest.NSPrivacyTrackingDomains, []);
  assert.deepEqual(manifest.NSPrivacyCollectedDataTypes?.map(type => type.NSPrivacyCollectedDataType).sort(),
    ['NSPrivacyCollectedDataTypeDeviceID', 'NSPrivacyCollectedDataTypeProductInteraction']);
  for (const type of manifest.NSPrivacyCollectedDataTypes ?? []) {
    assert.equal(type.NSPrivacyCollectedDataTypeLinked, false);
    assert.equal(type.NSPrivacyCollectedDataTypeTracking, false);
    assert.deepEqual(type.NSPrivacyCollectedDataTypePurposes, ['NSPrivacyCollectedDataTypePurposeAnalytics']);
  }
});

test('the docs record the default-on decision with its date, the store labels and where the app takes its configuration', () => {
  const decision = read('docs/telemetry-default-on-decision-2026-12-19.md');
  assert.match(decision, /\*\*Decision date:\*\* 2026-12-19/);
  assert.match(decision, /on by default/i);
  assert.match(decision, /kinh-tang-pali/);
  assert.match(mobileDocs, /\*\*mặc định bật\*\*/);
  assert.match(mobileDocs, /Data Not Linked to You/);
  assert.match(mobileDocs, /Device or other IDs/);
  assert.match(mobileDocs, /EXPO_PUBLIC_TELEMETRY_KEY/);
  assert.match(mobileDocs, /expo-crypto/);
});

test('the repository rules make default-on, the allowlist, no third-party SDKs and matching privacy text mandatory', () => {
  const rules = read('AGENTS.md');
  assert.match(rules, /Telemetry mặc định BẬT, kèm công tắc tắt/);
  assert.match(rules, /Chỉ sự kiện trong allowlist/);
  assert.match(rules, /Không thêm SDK analytics bên thứ ba/);
  assert.match(rules, /Văn bản quyền riêng tư phải khớp mã/);
});

test('the site workflow maps the three repository secrets and never a variable or a literal', () => {
  const pages = read('.github/workflows/pages.yml');
  assert.match(pages, /PUBLIC_TELEMETRY_ENDPOINT: \$\{\{ secrets\.TELEMETRY_ENDPOINT \}\}/);
  assert.match(pages, /PUBLIC_TELEMETRY_KEY: \$\{\{ secrets\.TELEMETRY_KEY \}\}/);
  assert.match(pages, /PUBLIC_TELEMETRY_KID: \$\{\{ secrets\.TELEMETRY_KID \}\}/);
  assert.ok(!/vars\.PUBLIC_TELEMETRY/.test(pages));
  const preview = read('.github/workflows/mobile-preview.yml');
  assert.ok(!/TELEMETRY_(ENDPOINT|KEY|KID)/.test(preview), 'the emulator smoke test must not create real events');
});
