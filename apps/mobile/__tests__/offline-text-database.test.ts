import { OfflineTextDatabase, useOfflineTextDatabase } from '../src/offline-text-database';

test('offline database opens the bundled catalogue, validates IDs, and caches requested documents', async () => {
  const database = new OfflineTextDatabase();
  const catalog = await database.getCatalog();
  expect(catalog.collections).toHaveLength(5);
  await expect(database.getDocument('mn', 'MN1')).rejects.toThrow('Invalid sutta ID.');
  await expect(database.getDocument('mn', 'mn999999')).rejects.toThrow(/không có trong thư viện ngoại tuyến/);

  const first = await database.getDocument('mn', 'mn1');
  const cached = await database.getDocument('mn', 'mn1');
  expect(cached).toBe(first);
  expect(first.segments.length).toBeGreaterThan(0);
});

test('offline audio and search indexes are loaded on demand and cached', async () => {
  const database = new OfflineTextDatabase();
  const first = await database.getAudioPlaylist('mn');
  const cached = await database.getAudioPlaylist('mn');
  expect(cached).toBe(first);

  const results = await database.search('sammadiṭṭhi');
  expect(results.length).toBeGreaterThan(0);
  expect((await database.search('sammadiṭṭhi')).map(item => item.uid)).toEqual(results.map(item => item.uid));
});

test('the app hook returns the ready bundled database without a download step', () => {
  const state = useOfflineTextDatabase();
  expect(state.status).toBe('ready');
  expect(state.database.manifest.format).toBe('kinh-tang-pali-mobile-text-database');
});
