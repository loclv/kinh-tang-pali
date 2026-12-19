import { detectAppLanguage, formatNumber, localizeAudioVersionMetadata, numberLocale, translate, translateError } from '../src/localization';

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

test('audio labels and descriptions follow the selected interface language without changing unknown metadata', () => {
  const labels = [
    ['Kinh văn Việt 2026', 'Vietnamese 2026', 'Kinh văn Việt 2026'],
    ['English translation', 'English translation', 'Bản dịch tiếng Anh'],
    ['Diễn giải dành cho trẻ em', 'Explanation for children', 'Diễn giải dành cho trẻ em'],
    ['Diễn giải dành cho người trưởng thành', 'Explanation for adults', 'Diễn giải dành cho người trưởng thành'],
    ['Diễn giải dành cho người lớn tuổi', 'Explanation for older adults', 'Diễn giải dành cho người lớn tuổi'],
  ] as const;
  for (const [sourceLabel, englishLabel, vietnameseLabel] of labels) {
    expect(localizeAudioVersionMetadata('en', { label: sourceLabel, description: 'unknown' }).label).toBe(englishLabel);
    expect(localizeAudioVersionMetadata('vi', { label: englishLabel, description: 'unknown' }).label).toBe(vietnameseLabel);
  }

  const descriptions = [
    ['Dùng lại audio chuẩn hiện có; bắt đầu từ mốc kinh văn.', 'Reuses the standard Vietnamese audio and starts at the sutta text.', 'Dùng lại audio chuẩn hiện có; bắt đầu từ mốc kinh văn.'],
    ['Bản audio chuẩn hiện có.', 'The standard Vietnamese audio available for this sutta.', 'Bản audio chuẩn hiện có.'],
    ['Standard audio of the resolved English translation.', 'Standard audio of the resolved English translation.', 'Bản audio chuẩn của bản dịch tiếng Anh hiện có.'],
    ['Chỉ đọc phần diễn giải này; không đọc lặp lại kinh văn.', 'Reads only the explanation; it does not repeat the sutta text.', 'Chỉ đọc phần diễn giải này; không đọc lặp lại kinh văn.'],
  ] as const;
  for (const [sourceDescription, englishDescription, vietnameseDescription] of descriptions) {
    expect(localizeAudioVersionMetadata('en', { label: 'Unknown', description: sourceDescription }).description).toBe(englishDescription);
    expect(localizeAudioVersionMetadata('vi', { label: 'Unknown', description: englishDescription }).description).toBe(vietnameseDescription);
  }
  expect(localizeAudioVersionMetadata('en', { label: 'New version', description: 'New description' }))
    .toEqual({ label: 'New version', description: 'New description' });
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
