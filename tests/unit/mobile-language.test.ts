import assert from 'node:assert/strict';
import test from 'node:test';
import { detectAppLanguage, formatNumber, localizeAudioVersionMetadata, translate, translateError, type AppLanguage } from '../../apps/mobile/src/localization';
import { dailyReadingForDate, localDateKey } from '../../apps/mobile/src/daily-reading';
import type { OfflineCatalog } from '../../apps/mobile/src/offline-database-core';

test('first launch follows the first supported preferred device language', () => {
  assert.equal(detectAppLanguage([{ languageCode: 'vi', languageTag: 'vi-VN' }]), 'vi');
  assert.equal(detectAppLanguage([{ languageCode: 'en', languageTag: 'en-US' }]), 'en');
  assert.equal(detectAppLanguage([{ languageCode: 'fr', languageTag: 'fr-FR' }, { languageCode: 'vi', languageTag: 'vi-VN' }]), 'vi');
  assert.equal(detectAppLanguage([{ languageCode: 'fr', languageTag: 'fr-FR' }]), 'en');
  assert.equal(detectAppLanguage([{ languageTag: 'vi_VN' }]), 'vi');
  assert.equal(detectAppLanguage([{ languageCode: null, languageTag: 'EN-US' }]), 'en');
  assert.equal(detectAppLanguage([{}]), 'en');
  assert.equal(detectAppLanguage([{ languageCode: 'fr', languageTag: 'vi-VN' }]), 'en');
  assert.equal(detectAppLanguage([]), 'en');
});

test('English and Vietnamese UI messages both interpolate dynamic values', () => {
  const values = { count: '6,137' };
  assert.equal(translate('en', 'home.offlineCount', values), '6,137 suttas · offline');
  assert.equal(translate('vi', 'home.offlineCount', { count: '6.137' }), '6.137 bài · ngoại tuyến');
  assert.equal(formatNumber(6137, 'en'), '6,137');
  assert.equal(formatNumber(6137, 'vi'), '6.137');
  assert.equal(translate('en', 'reading.segment', { segment: 0 }), 'Passage 0');
  for (const language of ['en', 'vi'] as const satisfies readonly AppLanguage[]) {
    assert.ok(!translate(language, 'error.restoreSummary', { readings: 2, listenings: 3, bookmarks: 4, notes: 5 }).includes('{'));
  }
  assert.equal(translate('en', 'daily.open'), "Read today's {uid}: {title}");
});

test('audio version labels and descriptions are localized while unknown values remain unchanged', () => {
  const labels = [
    ['Kinh văn Việt 2026', 'Vietnamese 2026', 'Kinh văn Việt 2026'],
    ['English translation', 'English translation', 'Bản dịch tiếng Anh'],
    ['Diễn giải dành cho trẻ em', 'Explanation for children', 'Diễn giải dành cho trẻ em'],
    ['Diễn giải dành cho người trưởng thành', 'Explanation for adults', 'Diễn giải dành cho người trưởng thành'],
    ['Diễn giải dành cho người lớn tuổi', 'Explanation for older adults', 'Diễn giải dành cho người lớn tuổi'],
  ] as const;
  for (const [sourceLabel, englishLabel, vietnameseLabel] of labels) {
    assert.equal(localizeAudioVersionMetadata('en', { label: sourceLabel, description: '' }).label, englishLabel);
    assert.equal(localizeAudioVersionMetadata('vi', { label: englishLabel, description: '' }).label, vietnameseLabel);
  }
  const descriptions = [
    ['Dùng lại audio chuẩn hiện có; bắt đầu từ mốc kinh văn.', 'Reuses the standard Vietnamese audio and starts at the sutta text.', 'Dùng lại audio chuẩn hiện có; bắt đầu từ mốc kinh văn.'],
    ['Bản audio chuẩn hiện có.', 'The standard Vietnamese audio available for this sutta.', 'Bản audio chuẩn hiện có.'],
    ['Standard audio of the resolved English translation.', 'Standard audio of the resolved English translation.', 'Bản audio chuẩn của bản dịch tiếng Anh hiện có.'],
    ['Chỉ đọc phần diễn giải này; không đọc lặp lại kinh văn.', 'Reads only the explanation; it does not repeat the sutta text.', 'Chỉ đọc phần diễn giải này; không đọc lặp lại kinh văn.'],
  ] as const;
  for (const [sourceDescription, englishDescription, vietnameseDescription] of descriptions) {
    assert.equal(localizeAudioVersionMetadata('en', { label: '', description: sourceDescription }).description, englishDescription);
    assert.equal(localizeAudioVersionMetadata('vi', { label: '', description: englishDescription }).description, vietnameseDescription);
  }
  assert.deepEqual(localizeAudioVersionMetadata('en', { label: 'New version', description: 'New description' }),
    { label: 'New version', description: 'New description' });
});

test('known stored and playback errors follow the selected UI language', () => {
  assert.equal(translateError('en', 'Không đọc được vị trí đã lưu.'), 'Could not read saved position.');
  assert.equal(translateError('vi', 'Could not read saved position.'), 'Không đọc được vị trí đã lưu.');
  assert.equal(translateError('en', 'Network request failed'), 'The library could not be reached. Check your connection and try again.');
  assert.equal(translateError('vi', 'Network request failed'), 'Không kết nối được thư viện. Hãy kiểm tra mạng rồi thử lại.');
  assert.equal(translateError('en', 'Danh sách audio ngoại tuyến không khớp bản nghe hiện hành.'),
    'The saved audio list does not match the current recording.');
  assert.equal(translateError('vi', 'The saved audio list does not match the current recording.'),
    'Danh sách nghe đã lưu không khớp bản ghi âm hiện hành.');
  assert.equal(translateError('en', 'Bài kinh mn1 không có trong thư viện ngoại tuyến của ứng dụng.'),
    'This sutta is not in the offline library. Choose a sutta from one of the five collections.');
  assert.equal(translateError('vi', 'Danh sách audio MN chưa có trong ứng dụng.'),
    'Danh sách audio của bộ này chưa có trong ứng dụng.');
  assert.equal(translateError('vi', 'This database needs a newer version of the app'),
    'Dữ liệu này cần phiên bản ứng dụng mới hơn. Hãy cập nhật rồi thử lại.');
  assert.equal(translateError('en', 'Unmapped native error'), 'Unmapped native error');
  assert.equal(translateError('en', 'Danh sách audio DN chưa có trong ứng dụng.'),
    'This collection’s audio list is not included in the app.');
});

test('daily reading is deterministic by local date and only selects short published offline project texts', () => {
  const catalog: OfflineCatalog = {
    schemaVersion: 1, sourceCommit: 'test', documentCount: 7, segmentCount: 231,
    collections: [
      {
        code: 'an', titleVi: 'Tăng Chi', titlePali: 'Aṅguttara Nikāya', documents: [
          { id: 1, collection: 'an', uid: 'an4.55', order: 1, title: 'Published short', titleEnglish: 'Happy Householders', status: 'published', segmentCount: 50, hasProjectData: true, hasEnglishText: true, audioAvailable: false },
          { id: 2, collection: 'an', uid: 'an5.41', order: 2, title: 'Another short one', status: 'published', segmentCount: 10, hasProjectData: true, hasEnglishText: false, audioAvailable: false },
          { id: 3, collection: 'an', uid: 'an5.57', order: 3, title: 'Draft', status: 'draft', segmentCount: 20, hasProjectData: true, audioAvailable: false },
          { id: 4, collection: 'an', uid: 'an8.54', order: 4, title: 'No project text', status: 'published', segmentCount: 20, hasProjectData: false, audioAvailable: false },
        ],
      },
      {
        code: 'sn', titleVi: 'Tương Ưng', titlePali: 'Saṁyutta Nikāya', documents: [
          { id: 5, collection: 'sn', uid: 'sn55.7', order: 5, title: 'Too long', status: 'published', segmentCount: 91, hasProjectData: true, audioAvailable: false },
          { id: 6, collection: 'sn', uid: 'sn56.11', order: 6, title: 'Uncurated short sutta', status: 'published', segmentCount: 20, hasProjectData: true, audioAvailable: false },
        ],
      },
      {
        code: 'kn', titleVi: 'Tiểu Bộ', titlePali: 'Khuddaka Nikāya', documents: [
          { id: 7, collection: 'kn', uid: 'snp2.4', order: 7, title: 'Uncurated short sutta', status: 'published', segmentCount: 20, hasProjectData: true, audioAvailable: false },
        ],
      },
    ],
  };
  const dayOneMorning = dailyReadingForDate(catalog, new Date(2026, 11, 13, 8));
  assert.equal(localDateKey(new Date(2026, 11, 13, 8)), '2026-12-13');
  const dayOneEvening = dailyReadingForDate(catalog, new Date(2026, 11, 13, 22));
  assert.ok(['an4.55', 'an5.41'].includes(dayOneMorning?.uid ?? ''));
  assert.ok(dayOneMorning?.uid !== 'sn56.11' && dayOneMorning?.uid !== 'snp2.4');
  assert.equal(dayOneEvening?.uid, dayOneMorning?.uid);
  assert.equal(dailyReadingForDate(catalog, new Date(2026, 11, 13, 8), 'en')?.uid, 'an4.55');
  assert.notEqual(dailyReadingForDate(catalog, new Date(2026, 11, 14, 8))?.uid, dayOneMorning?.uid);
  const emptyPublishedText = {
    ...catalog,
    collections: catalog.collections.map(collection => ({
      ...collection,
      documents: collection.documents.map(item => item.uid === 'an5.41' ? { ...item, segmentCount: 0 } : item),
    })),
  };
  assert.equal(dailyReadingForDate(emptyPublishedText, new Date(2026, 11, 13, 8))?.uid, 'an4.55');
  assert.equal(dailyReadingForDate({ ...catalog, collections: [{ ...catalog.collections[0], documents: [] }] }, new Date()), null);
  const noEnglish = {
    ...catalog,
    collections: catalog.collections.map(collection => ({
      ...collection,
      documents: collection.documents.map(item => ({ ...item, hasEnglishText: false })),
    })),
  };
  assert.equal(dailyReadingForDate(noEnglish, new Date(2026, 11, 13, 8), 'en'), null);
});
