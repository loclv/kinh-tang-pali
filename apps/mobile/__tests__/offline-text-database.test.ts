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

test('document cache stays bounded and an absent audio collection has a clear error', async () => {
  const database = new OfflineTextDatabase();
  for (const uid of ['mn1', 'mn2', 'mn3', 'mn4', 'mn5']) await database.getDocument('mn', uid);
  const cache = (database as unknown as { documentCache: Map<string, unknown> }).documentCache;
  expect(cache.size).toBe(4);
  expect(cache.has('mn/mn1')).toBe(false);
  await expect(database.getAudioPlaylist('xx' as never)).rejects.toThrow('Danh sách audio XX chưa có trong ứng dụng.');
});

test('offline audio and search indexes are loaded on demand and cached', async () => {
  const database = new OfflineTextDatabase();
  const first = await database.getAudioPlaylist('mn');
  const cached = await database.getAudioPlaylist('mn');
  expect(cached).toBe(first);

  const results = await database.search('sammadiṭṭhi');
  expect(results.length).toBeGreaterThan(0);
  expect((await database.search('sammadiṭṭhi')).map(item => item.uid)).toEqual(results.map(item => item.uid));
  expect((await database.search('sammadiṭṭhi', 1))).toHaveLength(1);
});

test('document cache evicts the oldest entry and missing bundled audio stays an explicit error', async () => {
  const database = new OfflineTextDatabase();
  for (const uid of ['mn1', 'mn2', 'mn3', 'mn4', 'mn5']) await database.getDocument('mn', uid);
  const cache = (database as unknown as { documentCache: Map<string, unknown> }).documentCache;
  expect(cache.size).toBe(4);
  expect(cache.has('mn/mn1')).toBe(false);
  await expect(database.getAudioPlaylist('xx' as never)).rejects.toThrow('Danh sách audio XX chưa có trong ứng dụng.');
});

test('the app hook returns the ready bundled database without a download step', () => {
  const state = useOfflineTextDatabase();
  expect(state.status).toBe('ready');
  expect(state.database.manifest.format).toBe('kinh-tang-pali-mobile-text-database');
});
