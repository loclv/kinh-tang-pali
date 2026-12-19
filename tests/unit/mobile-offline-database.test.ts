import assert from 'node:assert/strict';
import test from 'node:test';
import {
  catalogTitle, documentTitle, prepareOfflineDocument, readerColumnOrder, readerLayerForLanguage,
  layerCreditForLanguage, layerNoteForLanguage, searchOfflineCatalog, tokenizeSearchText,
  type OfflineCatalog, type OfflineSearchIndex, type OfflineTextDocument,
} from '../../apps/mobile/src/offline-database-core';
import type { CanonDocument, CanonSegment } from '../../src/lib/canon/types';

const catalog: OfflineCatalog = {
  schemaVersion: 1,
  sourceCommit: 'pinned',
  documentCount: 3,
  segmentCount: 4,
  collections: [
    { code: 'mn', titleVi: 'Kinh Trung Bộ', titlePali: 'Majjhima Nikāya', documents: [
      { id: 0, collection: 'mn', uid: 'mn1', order: 1, title: 'Kinh Pháp Môn Căn Bản', status: 'published', segmentCount: 2, hasProjectData: true, audioAvailable: true },
      { id: 1, collection: 'mn', uid: 'mn2', order: 2, title: 'Tất Cả Lậu Hoặc', status: 'review', segmentCount: 1, hasProjectData: true, audioAvailable: false },
    ] },
    { code: 'dn', titleVi: 'Kinh Trường Bộ', titlePali: 'Dīgha Nikāya', documents: [
      { id: 2, collection: 'dn', uid: 'dn1', order: 1, title: 'Kinh Phạm Võng', status: 'draft', segmentCount: 1, hasProjectData: false, audioAvailable: false },
    ] },
    { code: 'sn', titleVi: 'Kinh Tương Ưng', titlePali: 'Saṁyutta Nikāya', documents: [] },
    { code: 'an', titleVi: 'Kinh Tăng Chi', titlePali: 'Aṅguttara Nikāya', documents: [] },
    { code: 'kn', titleVi: 'Kinh Tiểu Bộ', titlePali: 'Khuddaka Nikāya', documents: [] },
  ],
};
const index: OfflineSearchIndex = {
  schemaVersion: 1,
  terms: { sammaditthi: [0], samma: [0], ditthi: [0], lậu: [1], hoac: [1], brahma: [2], net: [2] },
};

test('offline search normalizes Vietnamese and Pāli diacritics', () => {
  assert.deepEqual(tokenizeSearchText('Sammādiṭṭhi và chánh kiến'), ['sammaditthi', 'va', 'chanh', 'kien']);
  assert.deepEqual(searchOfflineCatalog('sammādiṭṭhi', catalog, index).map(item => item.uid), ['mn1']);
});

test('offline search requires every query term and preserves catalog identity', () => {
  assert.deepEqual(searchOfflineCatalog('samma ditthi', catalog, index).map(item => item.uid), ['mn1']);
  assert.deepEqual(searchOfflineCatalog('samma brahma', catalog, index), []);
  assert.deepEqual(searchOfflineCatalog('samma unknown', catalog, index), []);
  assert.equal(searchOfflineCatalog('brahmā', catalog, index)[0]?.collection, 'dn');
  assert.equal(searchOfflineCatalog('samma', catalog, index, 0).length, 1);
  assert.deepEqual(searchOfflineCatalog('', catalog, index), []);
});

test('English app language selects English titles and content while Vietnamese keeps its edition', () => {
  const englishItem = {
    ...catalog.collections[0].documents[0],
    titleEnglish: 'The Root of All Things',
    titlePali: 'Mūlapariyāyasutta',
    hasEnglishText: true,
  };
  assert.equal(catalogTitle(englishItem, 'en'), 'The Root of All Things');
  assert.equal(catalogTitle(englishItem, 'vi'), 'Kinh Pháp Môn Căn Bản');
  assert.equal(catalogTitle({ ...englishItem, titleEnglish: undefined }, 'en'), 'Mūlapariyāyasutta');
  assert.equal(catalogTitle({ ...englishItem, titleEnglish: undefined, titlePali: undefined }, 'en'), 'MN1');

  const titleSegments: CanonSegment[] = [
    { id: 'mn1:0.2', en: 'Middle Discourses 1', absence: { en: 'none', vi: 'not-started', viCurrent: 'not-published-upstream' } },
    {
      id: 'mn1:0.3', en: 'The Root of All Things ', vi: 'Kinh Pháp Môn Căn Bản',
      absence: { en: 'none', vi: 'none', viCurrent: 'not-published-upstream' },
    },
  ];
  const document: Pick<OfflineTextDocument, 'uid' | 'viTitle' | 'paliTitle' | 'segments'> = {
    uid: 'mn1',
    viTitle: 'Kinh Pháp Môn Căn Bản',
    paliTitle: 'Mūlapariyāyasutta',
    segments: titleSegments,
  };
  assert.equal(documentTitle(document, 'en'), 'The Root of All Things');
  assert.equal(documentTitle(document, 'vi'), 'Kinh Pháp Môn Căn Bản');
  assert.equal(documentTitle({
    ...document,
    segments: [{ id: 'mn1:0.2', pali: 'Majjhima section', absence: { en: 'not-published-upstream', vi: 'not-started', viCurrent: 'not-published-upstream' } }],
  }, 'en'), 'Majjhima section');
  assert.equal(documentTitle({
    ...document,
    segments: [
      { id: 'an4.55:0.2', en: '6. Overflowing Merit', pali: 'Puññābhisandavagga', absence: { en: 'none', vi: 'not-started', viCurrent: 'not-published-upstream' } },
      { id: 'an4.55:0.3', pali: 'Nakulapitāsutta', absence: { en: 'not-published-upstream', vi: 'none', viCurrent: 'not-published-upstream' } },
    ],
  }, 'en'), 'Nakulapitāsutta');
  assert.equal(documentTitle({ ...document, segments: [document.segments[0]] }, 'en'), 'Middle Discourses 1');
  assert.equal(documentTitle({
    ...document,
    segments: [{ id: 'mn1:0.3', pali: 'Mūlapariyāyasutta', absence: { en: 'not-published-upstream', vi: 'none', viCurrent: 'not-published-upstream' } }],
  }, 'en'), 'Mūlapariyāyasutta');
  assert.equal(documentTitle({ ...document, segments: [] }, 'en'), 'Mūlapariyāyasutta');
  assert.equal(documentTitle({
    ...document,
    paliTitle: '',
    segments: [{ id: 'mn1:0.3', absence: { en: 'not-published-upstream', vi: 'none', viCurrent: 'not-published-upstream' } }],
  }, 'en'), 'MN1');

  assert.equal(readerLayerForLanguage('en'), 'english');
  assert.equal(readerLayerForLanguage('vi'), 'vi');
  assert.equal(readerLayerForLanguage('en', 'vi'), 'english');
  assert.equal(readerLayerForLanguage('vi', 'english'), 'vi');
  assert.equal(readerLayerForLanguage('en', 'pali'), 'pali');
  assert.equal(readerLayerForLanguage('en', 'viCurrent', { viCurrent: 'rights-not-asserted' }), 'english');
  assert.deepEqual(readerColumnOrder('en'), ['english', 'pali', 'vi']);
  assert.deepEqual(readerColumnOrder('vi'), ['vi', 'pali', 'english']);
  assert.deepEqual(readerColumnOrder('en', true), ['english', 'pali', 'vi', 'viCurrent']);
  assert.deepEqual(readerColumnOrder('vi', true), ['vi', 'pali', 'english', 'viCurrent']);
});

test('English reader source details use English labels without rewriting stored attribution', () => {
  const credit = 'Bhikkhu Sujato — lấy từ SuttaCentral, translation/en/sujato @ abc123 (CC0 1.0)';
  const layer = { id: 'english' as const, credit, note: 'Gồm chỗ Sujato để trống.', sourceLayers: ['english-sujato', 'english-project'] };
  assert.equal(layerCreditForLanguage(layer, 'en'), 'Bhikkhu Sujato — from SuttaCentral, translation/en/sujato @ abc123 (CC0 1.0)');
  assert.equal(layerCreditForLanguage(layer, 'vi'), credit);
  assert.equal(layerNoteForLanguage(layer, 'en'), 'Includes project English where the Sujato reference is blank; each filled passage is labeled.');
  assert.equal(layerNoteForLanguage(layer, 'vi'), 'Gồm chỗ Sujato để trống.');
  assert.equal(layerCreditForLanguage({ id: 'vi', credit: 'Bản dịch của dự án Kinh Tạng Pāli Việt — CC0 1.0, không phải bản của SuttaCentral' }, 'en'),
    'Kinh Tạng Pāli Việt project translation — CC0 1.0, not a SuttaCentral version');
  assert.equal(layerCreditForLanguage({ id: 'pali', credit: 'Pāli là nguồn chuẩn duy nhất — phạm vi công cộng' }, 'en'),
    'Pāli is the sole authority — public domain');
  assert.equal(layerCreditForLanguage({ id: 'viCurrent', credit: 'Bản tham khảo — lấy từ SuttaCentral' }, 'en'),
    'Bản tham khảo — from SuttaCentral');
  assert.equal(layerCreditForLanguage({ id: 'english', credit: undefined }, 'en'), undefined);
  assert.equal(layerNoteForLanguage({ id: 'pali', note: 'Gốc Pāli.', sourceLayers: ['pali'] }, 'en'), 'Gốc Pāli.');
  assert.equal(layerNoteForLanguage({ id: 'vi', note: 'Ghi chú dự án.', sourceLayers: ['vietnamese-project'] }, 'en'),
    'The project Vietnamese translation. Its editorial status appears above.');
  assert.equal(layerNoteForLanguage({ id: 'english', note: undefined, sourceLayers: ['english-sujato'] }, 'en'), undefined);
});

test('offline JSON omits a third-party text whose redistribution license is unasserted', () => {
  const document: CanonDocument = {
    uid: 'dhp1', collection: 'kn', sourceKey: 'dhp1-20', canonicalOrder: 1,
    viTitle: 'Kinh Pháp Cú', status: 'published', hasProjectData: true, commit: 'pinned',
    layers: [
      { id: 'pali', title: 'Pāli', standing: 'authority', language: 'pi', role: 'authority', reason: 'none', withText: 1, total: 1, sourceLayers: ['pali'], license: { group: 'public-domain', spdx: 'NOASSERTION', holder: '—', attributionRequired: false } },
      { id: 'english', title: 'English', standing: 'reference', language: 'en', role: 'reference', reason: 'none', withText: 1, total: 1, sourceLayers: ['english-sujato'], license: { group: 'third-party', spdx: 'CC0-1.0', holder: 'Bhikkhu Sujato', attributionRequired: false } },
      { id: 'viCurrent', title: 'Việt hiện hành', standing: 'reference', language: 'vi', role: 'reference', reason: 'none', withText: 1, total: 1, sourceLayers: ['vietnamese-current'], license: { group: 'third-party', spdx: 'NOASSERTION', holder: 'Translator', attributionRequired: true } },
      { id: 'vi', title: 'Việt 2026', standing: 'project', language: 'vi', role: 'project', reason: 'none', withText: 1, total: 1, sourceLayers: ['vietnamese-project'], status: 'published', license: { group: 'suttacentral', spdx: 'CC0-1.0', holder: 'Project', attributionRequired: false } },
    ],
    segments: [{ id: 'dhp1:1.1', pali: 'Manopubbaṅgamā dhammā', en: 'Mind precedes all things.', viCurrent: 'Third-party text', vi: 'Ý dẫn đầu các pháp.', enFrom: 'english-sujato', absence: { en: 'none', viCurrent: 'none', vi: 'none' } }],
  };
  const prepared = prepareOfflineDocument(document);
  assert.equal(prepared.excludedViCurrentSegments, 1);
  assert.equal(prepared.document.segments[0].viCurrent, undefined);
  assert.equal(prepared.document.segments[0].absence.viCurrent, 'none');
  assert.equal(prepared.document.layers.find(layer => layer.id === 'viCurrent')?.withText, 0);
  assert.equal(prepared.document.offlineExcludedLayers?.viCurrent, 'rights-not-asserted');

  const currentLayer = document.layers.find(layer => layer.id === 'viCurrent')!;
  const withoutCurrent = { ...document, layers: document.layers.filter(layer => layer.id !== 'viCurrent') };
  const emptyCurrent = { ...document, layers: document.layers.map(layer => layer.id === 'viCurrent' ? { ...layer, withText: 0 } : layer) };
  const assertedCurrent = { ...document, layers: document.layers.map(layer => layer.id === 'viCurrent'
    ? { ...layer, license: { ...currentLayer.license!, group: 'public-domain' as const } } : layer) };
  const cc0Current = { ...document, layers: document.layers.map(layer => layer.id === 'viCurrent'
    ? { ...layer, license: { ...currentLayer.license!, spdx: 'CC0-1.0' } } : layer) };
  for (const unchanged of [withoutCurrent, emptyCurrent, assertedCurrent, cc0Current]) {
    const result = prepareOfflineDocument(unchanged);
    assert.equal(result.document, unchanged);
    assert.equal(result.excludedViCurrentSegments, 0);
  }
});
