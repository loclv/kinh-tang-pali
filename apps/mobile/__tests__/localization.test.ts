import { detectAppLanguage, formatNumber, numberLocale, translate, translateError } from '../src/localization';

test('language detection follows the first supported device locale and defaults safely', () => {
  expect(detectAppLanguage([{ languageCode: 'fr', languageTag: 'fr-FR' }, { languageCode: 'vi' }])).toBe('vi');
  expect(detectAppLanguage([{ languageCode: null, languageTag: 'en_GB' }])).toBe('en');
  expect(detectAppLanguage([{ languageCode: 'EN' }])).toBe('en');
  expect(detectAppLanguage([{ languageCode: 'th', languageTag: 'th-TH' }])).toBe('en');
  expect(detectAppLanguage([])).toBe('en');
});

test('number formatting uses the selected interface locale', () => {
  expect(numberLocale('en')).toBe('en-US');
  expect(numberLocale('vi')).toBe('vi-VN');
  expect(formatNumber(1234567, 'en')).toBe('1,234,567');
  expect(formatNumber(1234567, 'vi')).toBe('1.234.567');
});

test('messages interpolate named values and leave unknown placeholders visible', () => {
  expect(translate('en', 'home.offlineCount', { count: '1,234' })).toContain('1,234');
  expect(translate('vi', 'home.offlineCount', { count: '1.234' })).toContain('1.234');
  expect(translate('en', 'home.offlineCount', {})).toContain('{count}');
});

test('known Pāli-only, missing-edition, storage, and network errors use localized copy', () => {
  expect(translateError('en', 'Bài kinh mn999 không có trong thư viện ngoại tuyến của ứng dụng.'))
    .toBe(translate('en', 'error.suttaNotBundled'));
  expect(translateError('vi', 'Danh sách audio SN chưa có trong ứng dụng.'))
    .toBe(translate('vi', 'reader.audioListNotBundled'));
  expect(translateError('en', 'Failed to fetch')).toBe(translate('en', 'error.libraryUnavailable'));
  expect(translateError('vi', 'Không đọc được tiến độ đã lưu.')).toBe(translate('vi', 'error.progressRead'));
  expect(translateError('en', 'unknown application failure')).toBe('unknown application failure');
});
