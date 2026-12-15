import {
  catalogTitle, documentTitle, layerCreditForLanguage, layerNoteForLanguage,
  normalizeSearchToken, prepareOfflineDocument, readerColumnOrder,
  readerLayerForLanguage, searchOfflineCatalog, tokenizeSearchText,
  type OfflineCatalog, type OfflineCatalogItem, type OfflineSearchIndex, type OfflineTextDocument,
} from '../src/offline-database-core';

test('English titles choose English, then Pāli, then the stable UID while Vietnamese keeps its title', () => {
  const item: OfflineCatalogItem = {
    id: 0, collection: 'mn', uid: 'mn1', order: 1, title: 'Kinh Việt', titleEnglish: 'English Sutta',
    titlePali: 'Pāli Sutta', status: 'published', segmentCount: 2, hasProjectData: true, audioAvailable: true,
  };
  expect(catalogTitle(item, 'en')).toBe('English Sutta');
  expect(catalogTitle(item, 'vi')).toBe('Kinh Việt');
  expect(catalogTitle({ ...item, titleEnglish: '  ' }, 'en')).toBe('Pāli Sutta');
  expect(catalogTitle({ ...item, titleEnglish: undefined, titlePali: undefined }, 'en')).toBe('MN1');
});

test('reader title and layer preferences use the selected language without losing valid saved columns', () => {
  const document = {
    uid: 'mn1', viTitle: 'Kinh Việt', paliTitle: 'Pāli Sutta',
    segments: [
      { id: 'mn1:0.2', en: 'Collection title', pali: 'Pāli section' },
      { id: 'mn1:0.3', en: '  English Sutta  ', pali: 'Pāli Sutta' },
    ],
  } as unknown as Pick<OfflineTextDocument, 'uid' | 'viTitle' | 'paliTitle' | 'segments'>;
  expect(documentTitle(document, 'vi')).toBe('Kinh Việt');
  expect(documentTitle(document, 'en')).toBe('English Sutta');
  expect(documentTitle({ ...document, segments: [document.segments[0]] }, 'en')).toBe('Collection title');
  expect(documentTitle({
    ...document,
    segments: [{ id: 'mn1:0.2', pali: 'Majjhima section', absence: { en: 'not-published-upstream', vi: 'not-started', viCurrent: 'not-published-upstream' } }],
  }, 'en')).toBe('Majjhima section');
  expect(documentTitle({ ...document, segments: [{ id: 'mn1:0.3', pali: 'Pāli fallback', absence: { en: 'none', vi: 'not-started', viCurrent: 'not-published-upstream' } }] }, 'en')).toBe('Pāli fallback');
  expect(documentTitle({ ...document, segments: [] }, 'en')).toBe('Pāli Sutta');
  expect(documentTitle({ ...document, paliTitle: '', segments: [] }, 'en')).toBe('MN1');

  expect(readerLayerForLanguage('en')).toBe('english');
  expect(readerLayerForLanguage('vi')).toBe('vi');
  expect(readerLayerForLanguage('en', null)).toBe('english');
  expect(readerLayerForLanguage('vi', 'english')).toBe('vi');
  expect(readerLayerForLanguage('en', 'pali')).toBe('pali');
  expect(readerLayerForLanguage('vi', 'viCurrent')).toBe('viCurrent');
  expect(readerLayerForLanguage('en', 'viCurrent', { viCurrent: 'rights-not-asserted' })).toBe('english');
  expect(readerColumnOrder('en')).toEqual(['english', 'pali', 'vi']);
  expect(readerColumnOrder('vi')).toEqual(['vi', 'pali', 'english']);
  expect(readerColumnOrder('en', true)).toEqual(['english', 'pali', 'vi', 'viCurrent']);
  expect(readerColumnOrder('vi', true)).toEqual(['vi', 'pali', 'english', 'viCurrent']);
});

test('source credits and notes are localized without changing the Vietnamese source record', () => {
  const englishCredit = 'Bhikkhu Sujato — lấy từ SuttaCentral';
  expect(layerCreditForLanguage({ id: 'english', credit: englishCredit }, 'en')).toBe('Bhikkhu Sujato — from SuttaCentral');
  expect(layerCreditForLanguage({ id: 'english', credit: englishCredit }, 'vi')).toBe(englishCredit);
  expect(layerCreditForLanguage({ id: 'pali', credit: 'phạm vi công cộng; Pāli là nguồn chuẩn duy nhất' }, 'en'))
    .toBe('public domain; Pāli is the sole authority');
  expect(layerCreditForLanguage({ id: 'vi', credit: 'Bản dịch của dự án Kinh Tạng Pāli Việt; không phải bản của SuttaCentral' }, 'en'))
    .toBe('Kinh Tạng Pāli Việt project translation; not a SuttaCentral version');
  expect(layerCreditForLanguage({ id: 'viCurrent', credit: 'Nguồn — lấy từ bản in' }, 'en')).toBe('Nguồn — from bản in');
  expect(layerCreditForLanguage({ id: 'viCurrent', credit: undefined }, 'en')).toBeUndefined();

  expect(layerNoteForLanguage({ id: 'english', note: 'Sujato', sourceLayers: ['english-sujato', 'english-project'] }, 'en'))
    .toBe('Includes project English where the Sujato reference is blank; each filled passage is labeled.');
  expect(layerNoteForLanguage({ id: 'english', note: 'Sujato only', sourceLayers: ['english-sujato'] }, 'en')).toBe('Sujato only');
  expect(layerNoteForLanguage({ id: 'vi', note: 'Editorial status', sourceLayers: ['vietnamese-project'] }, 'en'))
    .toBe('The project Vietnamese translation. Its editorial status appears above.');
  expect(layerNoteForLanguage({ id: 'pali', note: 'Pāli authority', sourceLayers: ['pali'] }, 'en')).toBe('Pāli authority');
  expect(layerNoteForLanguage({ id: 'pali', note: undefined, sourceLayers: ['pali'] }, 'en')).toBeUndefined();
  expect(layerNoteForLanguage({ id: 'english', note: 'Ghi chú', sourceLayers: ['english-sujato'] }, 'vi')).toBe('Ghi chú');
});

test('offline document excludes only third-party Vietnamese text with unasserted rights', () => {
  const doc = {
    uid: 'mn1', collection: 'mn', segments: [{ id: 'mn1:1.1', viCurrent: 'Reference', pali: 'Pāli' }],
    layers: [{ id: 'viCurrent', withText: 1, license: { group: 'third-party', spdx: 'NOASSERTION' } }],
  } as unknown as Parameters<typeof prepareOfflineDocument>[0];
  const excluded = prepareOfflineDocument(doc);
  expect(excluded.excludedViCurrentSegments).toBe(1);
  expect(excluded.document.segments[0].viCurrent).toBeUndefined();
  expect(excluded.document.layers[0].withText).toBe(0);
  expect(excluded.document.offlineExcludedLayers?.viCurrent).toBe('rights-not-asserted');

  expect(prepareOfflineDocument({ ...doc, layers: [] }).document).toBeTruthy();
  expect(prepareOfflineDocument({ ...doc, layers: [{ ...doc.layers[0], withText: 0 }] }).excludedViCurrentSegments).toBe(0);
  expect(prepareOfflineDocument({ ...doc, layers: [{ ...doc.layers[0], license: { group: 'third-party', spdx: 'CC0-1.0', holder: 'Reference translator', attributionRequired: true } }] }).excludedViCurrentSegments).toBe(0);
  expect(prepareOfflineDocument({ ...doc, layers: [{ ...doc.layers[0], license: { group: 'suttacentral', spdx: 'NOASSERTION', holder: 'SuttaCentral', attributionRequired: false } }] }).excludedViCurrentSegments).toBe(0);
});

test('offline search normalizes Pāli/Vietnamese, intersects all query terms, and preserves catalogue order', () => {
  expect(normalizeSearchToken('Sammādiṭṭhi và chánh kiến')).toBe('sammaditthi va chanh kien');
  expect(tokenizeSearchText('Sammādiṭṭhi và chánh kiến! a 12')).toEqual(['sammaditthi', 'va', 'chanh', 'kien', '12']);
  const rows: OfflineCatalogItem[] = [
    { id: 2, collection: 'dn', uid: 'dn1', order: 2, title: 'Brahma', status: 'published', segmentCount: 1, hasProjectData: true, audioAvailable: false },
    { id: 0, collection: 'mn', uid: 'mn1', order: 1, title: 'Root view', status: 'published', segmentCount: 2, hasProjectData: true, audioAvailable: true },
    { id: 1, collection: 'mn', uid: 'mn2', order: 2, title: 'Another view', status: 'review', segmentCount: 1, hasProjectData: true, audioAvailable: false },
  ];
  const catalog: OfflineCatalog = {
    schemaVersion: 1, sourceCommit: 'pinned', documentCount: 3, segmentCount: 4,
    collections: [{ code: 'mn', titleVi: 'MN', titlePali: 'Majjhima', documents: rows.slice(1) },
      { code: 'dn', titleVi: 'DN', titlePali: 'Dīgha', documents: rows.slice(0, 1) },
      { code: 'sn', titleVi: 'SN', titlePali: 'Saṁyutta', documents: [] },
      { code: 'an', titleVi: 'AN', titlePali: 'Aṅguttara', documents: [] },
      { code: 'kn', titleVi: 'KN', titlePali: 'Khuddaka', documents: [] }],
  };
  const index: OfflineSearchIndex = { schemaVersion: 1, terms: { root: [0, 1], view: [0, 1], brahma: [2], missing: [] } };
  expect(searchOfflineCatalog('root view', catalog, index).map(item => item.uid)).toEqual(['mn1', 'mn2']);
  expect(searchOfflineCatalog('brahma', catalog, index)[0].uid).toBe('dn1');
  expect(searchOfflineCatalog('root missing', catalog, index)).toEqual([]);
  expect(searchOfflineCatalog('a', catalog, index)).toEqual([]);
  expect(searchOfflineCatalog('root root', catalog, index).map(item => item.uid)).toEqual(['mn1', 'mn2']);
  expect(searchOfflineCatalog('root view', catalog, index, 1).map(item => item.uid)).toEqual(['mn1']);
  expect(searchOfflineCatalog('root view', catalog, index, 0).map(item => item.uid)).toEqual(['mn1']);
});
