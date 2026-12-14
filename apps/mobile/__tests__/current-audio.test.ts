import { audioCollectionFor, cachedAudioPlaylist, currentAudioPlaylist, currentAudioTrack } from '../src/current-audio';
import { track, siteUrl } from '../../../tests/helpers/mobile';
import { trackKey } from '../../../src/lib/native/protocol';

const manifest = (source = track()) => ({
  v: 1, uid: source.uid, title: source.title,
  pagePath: `/kinh-tang-pali/sutta/mn/${source.uid}/`, versions: [source.version],
});
const fetchJson = (data: unknown, status = 200): typeof fetch => async () => ({
  ok: status >= 200 && status < 300,
  json: async () => data,
} as Response);
const playlistItem = (source: ReturnType<typeof track>, order: number) => ({
  uid: source.uid, title: source.title, order,
  url: source.version.url, duration_seconds: source.version.duration_seconds,
  scripture_start_seconds: source.version.scripture_start_seconds,
  review_status: source.version.review_status, versions: [source.version],
});
const playlistItemWithChildren = (source: ReturnType<typeof track>, order: number) => {
  const item = playlistItem(source, order);
  item.versions.push({ ...source.version, id: 'children', label: 'Trẻ em', kind: 'explanation',
    url: `https://audio.example.org/${source.uid}-children.mp3` });
  return item;
};

test('saved listening refreshes the pinned route and keeps its selected version', async () => {
  const saved = track();
  const current = { ...saved, title: 'Updated MN 1', version: { ...saved.version, url: 'https://audio.example.org/mn1-new.mp3' } };
  let requested = '';
  const resolved = await currentAudioTrack(saved, siteUrl, async (input, init) => {
    requested = String(input);
    expect(init?.cache).toBe('no-cache');
    return fetchJson(manifest(current))(input, init);
  });
  expect(requested).toBe(`${siteUrl}app/audio/mn/mn1.json`);
  expect(resolved.title).toBe('Updated MN 1');
  expect(trackKey(resolved)).not.toBe(trackKey(saved));
});

test('current playlist returns neighbors in order and preserves the selected version', async () => {
  const saved = track('mn2');
  const rows = [track('mn1'), { ...track('mn2'), title: 'Updated MN 2' }, track('mn3'), track('mn4')]
    .map((item, index) => playlistItem(item, index + 1));
  rows[1].versions[0] = { ...rows[1].versions[0], url: 'https://audio.example.org/mn2-current.mp3' };
  rows[1].url = rows[1].versions[0].url;
  const requested: string[] = [];
  const resolved = await currentAudioPlaylist(saved, siteUrl, async (input, init) => {
    requested.push(String(input));
    expect(init?.cache).toBe('no-cache');
    return fetchJson(rows)(input, init);
  });
  expect(requested).toEqual([`${siteUrl}audio-playlists/mn/all.json`]);
  expect(audioCollectionFor(saved, siteUrl)).toBe('mn');
  expect(resolved.track.title).toBe('Updated MN 2');
  expect(resolved.track.version.url).toBe('https://audio.example.org/mn2-current.mp3');
  expect(resolved.previous.map(item => item.uid)).toEqual(['mn1']);
  expect(resolved.next.map(item => item.uid)).toEqual(['mn3', 'mn4']);
});

test('cached queue fallback uses the refreshed current track and same-version neighbors', () => {
  const saved = track('mn2');
  const current = { ...saved, version: { ...saved.version, url: 'https://audio.example.org/mn2-live.mp3' } };
  const rows = [track('mn1'), saved, track('mn3'), track('mn4')]
    .map((item, index) => playlistItem(item, index + 1));
  const resolved = cachedAudioPlaylist(saved, current, rows, siteUrl);
  expect(resolved.track.version.url).toBe('https://audio.example.org/mn2-live.mp3');
  expect(resolved.previous.map(item => item.uid)).toEqual(['mn1']);
  expect(resolved.next.map(item => item.uid)).toEqual(['mn3', 'mn4']);
  expect(resolved.next.every(item => item.version.id === saved.version.id)).toBe(true);
});

test('playlist neighbors stop at a track without the selected version', async () => {
  const base = track('mn2');
  const selected = { ...base.version, id: 'children' as const, label: 'For children', kind: 'explanation' as const,
    url: 'https://audio.example.org/mn2-children.mp3' };
  const saved = { ...base, version: selected };
  const rows = [
    playlistItemWithChildren(track('mn1'), 1), playlistItemWithChildren(base, 2),
    playlistItem(track('mn3'), 3), playlistItemWithChildren(track('mn4'), 4),
  ];
  const resolved = await currentAudioPlaylist(saved, siteUrl, fetchJson(rows));
  expect(resolved.previous.map(item => item.uid)).toEqual(['mn1']);
  expect(resolved.next).toEqual([]);
});

test('malformed playlists and foreign saved pages fail without unsafe requests', async () => {
  const saved = track('mn1');
  const row = playlistItem(saved, 1);
  await expect(currentAudioPlaylist(saved, siteUrl, fetchJson([row, row]))).rejects.toThrow(/Invalid playlist track/);
  let requests = 0;
  const foreign = { ...saved, pageUrl: 'https://example.org/kinh-tang-pali/sutta/mn/mn1/' };
  await expect(currentAudioPlaylist(foreign, siteUrl, async () => {
    requests++;
    return { ok: true, json: async () => [] } as Response;
  })).rejects.toThrow(/thư viện khác/);
  await expect(currentAudioTrack(foreign, siteUrl, async () => {
    requests++;
    return { ok: true, json: async () => manifest() } as Response;
  })).rejects.toThrow(/thư viện khác/);
  expect(requests).toBe(0);
});

test('missing, malformed, or removed current versions fail closed', async () => {
  await expect(currentAudioTrack(track(), siteUrl, fetchJson({}, 404))).rejects.toThrow(/chưa có/);
  await expect(currentAudioTrack(track(), siteUrl, fetchJson({ ...manifest(), uid: 'mn2' }))).rejects.toThrow(/không hợp lệ/);
  await expect(currentAudioTrack(track(), siteUrl, fetchJson({ ...manifest(), pagePath: 'https://example.org/mn1/' }))).rejects.toThrow(/không hợp lệ/);
  const saved = { ...track(), version: { ...track().version, id: 'children' as const, kind: 'explanation' as const } };
  await expect(currentAudioTrack(saved, siteUrl, fetchJson(manifest()))).rejects.toThrow(/không còn được phát hành/);
});

test('saved English resolves to the current English recording, and development origins stay local', async () => {
  const original = track();
  const saved = { ...original, version: { ...original.version, id: 'english-standard' as const, label: 'English translation', kind: 'english' as const } };
  const versions = [
    original.version,
    { ...original.version, id: 'children' as const, kind: 'explanation' as const },
    { ...original.version, id: 'adults' as const, kind: 'explanation' as const },
    { ...original.version, id: 'older-adults' as const, kind: 'explanation' as const },
    { ...saved.version, url: 'https://audio.example.org/mn1-en-current.mp3' },
  ];
  const current = { ...manifest(original), versions };
  const english = await currentAudioTrack(saved, siteUrl, fetchJson(current));
  expect(english.version.id).toBe('english-standard');
  expect(english.version.kind).toBe('english');
  expect(english.version.url).toBe('https://audio.example.org/mn1-en-current.mp3');

  const localSite = 'http://192.168.1.10:4321/kinh-tang-pali/';
  const localTrack = { ...track(), pageUrl: `${localSite}sutta/mn/mn1/` };
  const resolved = await currentAudioTrack(localTrack, localSite, fetchJson(manifest()));
  expect(resolved.pageUrl).toBe(localTrack.pageUrl);
});

test('cancellation and metadata deadlines abort promptly, including during body reads', async () => {
  const cancelled = new AbortController();
  cancelled.abort();
  let requests = 0;
  await expect(currentAudioTrack(track(), siteUrl, async () => {
    requests++;
    return { ok: true, json: async () => manifest() } as Response;
  }, cancelled.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(requests).toBe(0);

  const never: typeof fetch = async () => new Promise<Response>(() => {});
  await expect(currentAudioPlaylist(track(), siteUrl, never, undefined, 5)).rejects.toMatchObject({ name: 'TimeoutError' });
  await expect(currentAudioTrack(track(), siteUrl, never, undefined, 5)).rejects.toMatchObject({ name: 'TimeoutError' });

  const bodyController = new AbortController();
  const abortDuringBody: typeof fetch = async () => ({
    ok: true, json: async () => { bodyController.abort(); return manifest(); },
  } as Response);
  await expect(currentAudioTrack(track(), siteUrl, abortDuringBody, bodyController.signal)).rejects.toMatchObject({ name: 'AbortError' });
});
