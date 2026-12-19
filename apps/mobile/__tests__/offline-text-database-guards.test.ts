import identity from '../app-identity.json';

const collections = ['dn', 'mn', 'sn', 'an', 'kn'].map(code => ({ code, titleVi: code, titlePali: code, documents: [] }));
const catalog = { schemaVersion: 1, sourceCommit: 'test', documentCount: 0, segmentCount: 0, collections };
const manifest = {
  format: 'kinh-tang-pali-mobile-text-database', schemaVersion: 1, appVersion: identity.version,
  sourceCommit: 'test', contentSha256: 'abc', documentCount: 0, segmentCount: 0, collectionCount: 5,
  fileCount: 0, searchTerms: 0, onlineOnly: [], excluded: { images: true, audioFiles: true,
    unassertedReferenceTranslations: { layer: 'viCurrent', documents: 0, segments: 0, reason: 'test' }, legacyFullTextTranslations: 'none' },
};
const generated = (overrides: Record<string, unknown> = {}) => ({
  offlineManifest: manifest, offlineCatalog: catalog,
  loadOfflineDocument: () => undefined,
  loadOfflineAudioPlaylist: () => undefined,
  loadOfflineSearchIndex: () => ({ schemaVersion: 1, terms: {} }),
  ...overrides,
});

const loadWithGeneratedDatabase = (database: Record<string, unknown>) => {
  let loaded: typeof import('../src/offline-text-database');
  jest.isolateModules(() => {
    jest.doMock('../src/offline-database.generated', () => database);
    loaded = require('../src/offline-text-database');
  });
  return loaded!;
};

afterEach(() => jest.dontMock('../src/offline-database.generated'));

test('offline bundle refuses a manifest produced for another app version', () => {
  expect(() => loadWithGeneratedDatabase(generated({
    offlineManifest: { ...manifest, appVersion: '0.0.0' },
  }))).toThrow('The offline JSON reader does not match this app build. Reinstall the latest app version.');
});

test('missing offline audio metadata produces a clear error without a network fallback', async () => {
  const loaded = loadWithGeneratedDatabase(generated({ loadOfflineAudioPlaylist: () => undefined }));
  await expect(new loaded.OfflineTextDatabase().getAudioPlaylist('mn')).rejects.toThrow('Danh sách audio MN chưa có trong ứng dụng.');
});
