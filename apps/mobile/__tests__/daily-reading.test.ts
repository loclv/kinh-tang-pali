import { DAILY_READING_UIDS, dailyReadingForDate, localDateKey } from '../src/daily-reading';
import type { OfflineCatalog, OfflineCatalogItem } from '../src/offline-database-core';

const item = (uid: string, overrides: Partial<OfflineCatalogItem> = {}): OfflineCatalogItem => ({
  id: uid.length, collection: uid.startsWith('an') ? 'an' : uid.startsWith('sn') ? 'sn' : 'kn',
  uid, order: 1, title: `Sutta ${uid}`, status: 'published', segmentCount: 40,
  hasProjectData: true, hasEnglishText: true, audioAvailable: false, ...overrides,
});
const catalog = (documents: OfflineCatalogItem[]): OfflineCatalog => ({
  schemaVersion: 1, sourceCommit: 'pinned', documentCount: documents.length, segmentCount: documents.length * 40,
  collections: [
    { code: 'mn', titleVi: 'MN', titlePali: 'Majjhima', documents: [] },
    { code: 'dn', titleVi: 'DN', titlePali: 'Dīgha', documents: [] },
    { code: 'sn', titleVi: 'SN', titlePali: 'Saṁyutta', documents: documents.filter(row => row.collection === 'sn') },
    { code: 'an', titleVi: 'AN', titlePali: 'Aṅguttara', documents: documents.filter(row => row.collection === 'an') },
    { code: 'kn', titleVi: 'KN', titlePali: 'Khuddaka', documents: documents.filter(row => row.collection === 'kn') },
  ],
});

test('daily reading rotates by local date over eligible published project texts', () => {
  const date = new Date(2026, 11, 14, 12);
  const eligible = DAILY_READING_UIDS.map(uid => item(uid));
  expect(localDateKey(date)).toBe(`${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`);
  expect(dailyReadingForDate(catalog(eligible), date, 'vi')?.uid).toBe(DAILY_READING_UIDS[date.getDay() % DAILY_READING_UIDS.length]);
});

test('daily reading excludes unpublished, incomplete, long, and English-unavailable candidates', () => {
  const rows = DAILY_READING_UIDS.map((uid, index) => item(uid, {
    ...(index === 0 ? { status: 'review' } : {}),
    ...(index === 1 ? { hasProjectData: false } : {}),
    ...(index === 2 ? { segmentCount: 0 } : {}),
    ...(index === 3 ? { segmentCount: 91 } : {}),
    ...(index === 4 ? { hasEnglishText: false } : {}),
  }));
  expect(dailyReadingForDate(catalog(rows), new Date(2026, 11, 14), 'en')?.uid).not.toBe(DAILY_READING_UIDS[4]);
  const noEnglish = rows.map(row => ({ ...row, hasEnglishText: false }));
  expect(dailyReadingForDate(catalog(noEnglish), new Date(2026, 11, 14), 'en')).toBeNull();
  expect(dailyReadingForDate(catalog([]), new Date(2026, 11, 14), 'vi')).toBeNull();
});

test('unknown catalogue entries never enter the fixed daily rotation', () => {
  expect(dailyReadingForDate(catalog([item('mn1'), item('dn1')]), new Date(2026, 11, 14), 'vi')).toBeNull();
});
