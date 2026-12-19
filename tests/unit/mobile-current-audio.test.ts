import test from 'node:test';
import assert from 'node:assert/strict';
import { audioCollectionFor, cachedAudioPlaylist, currentAudioPlaylist, currentAudioTrack } from '../../apps/mobile/src/current-audio';
import type { OfflineAudioTrack } from '../../apps/mobile/src/offline-database-core';
import { trackKey } from '../../src/lib/native/protocol';
import { siteUrl, track } from '../helpers/mobile';

const manifest = (source = track()) => ({
  v: 1, uid: source.uid, title: source.title,
  pagePath: `/kinh-tang-pali/sutta/mn/${source.uid}/`, versions: [source.version],
});
const fetchJson = (data: unknown, status = 200): typeof fetch => async () => new Response(JSON.stringify(data), { status });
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

test('saved listening refreshes the current website manifest before selecting the same variant', async () => {
  const saved = track();
  const current = { ...saved, title: 'Tiêu đề đã cập nhật', version: { ...saved.version, url: 'https://audio.example.org/mn1-new.mp3' } };
  let requested = '';
  const resolved = await currentAudioTrack(saved, siteUrl, async (input, init) => {
    requested = String(input);
    assert.equal(init?.cache, 'no-cache');
    return fetchJson(manifest(current))(input, init);
  });
  assert.equal(requested, `${siteUrl}app/audio/mn/mn1.json`);
  assert.equal(resolved.title, current.title);
  assert.notEqual(trackKey(resolved), trackKey(saved));
});

test('current playlist uses the platform fetch when no fetcher is supplied', async t => {
  const rows = [playlistItem(track('mn2'), 1)];
  const originalFetch = globalThis.fetch;
  let requested = '';
  let cache: RequestCache | undefined;
  globalThis.fetch = async (input, init) => {
    requested = String(input);
    cache = init?.cache;
    return new Response(JSON.stringify(rows));
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const resolved = await currentAudioPlaylist(track('mn2'), siteUrl);
  assert.equal(requested, `${siteUrl}audio-playlists/mn/all.json`);
  assert.equal(cache, 'no-cache');
  assert.equal(resolved.track.uid, 'mn2');
});

test('saved listening refreshes a full playlist and gets same-version previous and next tracks', async () => {
  const saved = track('mn2');
  const rows = [track('mn1'), { ...track('mn2'), title: 'Kinh MN2 mới' }, track('mn3'), track('mn4')]
    .map((item, index) => playlistItem(item, index + 1));
  rows[1].versions[0] = { ...rows[1].versions[0], url: 'https://audio.example.org/mn2-current.mp3' };
  rows[1].url = rows[1].versions[0].url;
  const requested: string[] = [];
  const resolved = await currentAudioPlaylist(saved, siteUrl, async (input, init) => {
    requested.push(String(input));
    assert.equal(init?.cache, 'no-cache');
    return fetchJson(rows)(input, init);
  });
  assert.deepEqual(requested, [`${siteUrl}audio-playlists/mn/all.json`]);
  assert.equal(audioCollectionFor(saved, siteUrl), 'mn');
  assert.equal(resolved.track.title, 'Kinh MN2 mới');
  assert.equal(resolved.track.version.url, 'https://audio.example.org/mn2-current.mp3');
  assert.deepEqual(resolved.previous.map(item => item.uid), ['mn1']);
  assert.deepEqual(resolved.next.map(item => item.uid), ['mn3', 'mn4']);
});

test('a live playlist outage falls back to the bundled same-version neighbors', () => {
  const saved = track('mn2');
  const current = { ...saved, version: { ...saved.version, url: 'https://audio.example.org/mn2-live.mp3' } };
  const rows = [track('mn1'), saved, track('mn3'), track('mn4')]
    .map((item, index) => playlistItem(item, index + 1));
  const resolved = cachedAudioPlaylist(saved, current, rows, siteUrl);
  assert.equal(resolved.track.version.url, 'https://audio.example.org/mn2-live.mp3');
  assert.deepEqual(resolved.previous.map(item => item.uid), ['mn1']);
  assert.deepEqual(resolved.next.map(item => item.uid), ['mn3', 'mn4']);
  assert.ok(resolved.next.every(item => item.version.id === saved.version.id));
});

test('cached audio queues reject a mismatched UID, version, or missing current row', () => {
  const saved = track('mn2');
  const rows = [track('mn1'), saved, track('mn3')].map((item, index) => playlistItem(item, index + 1));
  const live = { ...saved, version: { ...saved.version, url: 'https://audio.example.org/mn2-live.mp3' } };
  assert.throws(() => cachedAudioPlaylist(saved, { ...live, uid: 'mn3' }, rows, siteUrl), /không khớp/);
  assert.throws(() => cachedAudioPlaylist(saved, {
    ...live, version: { ...live.version, id: 'children' as const, kind: 'explanation' as const },
  }, rows, siteUrl), /không khớp/);
  assert.throws(() => cachedAudioPlaylist(saved, live, rows.filter(item => item.uid !== saved.uid), siteUrl), /không khớp/);
});

test('cached audio neighbors stop at the first sutta without the selected version', () => {
  const first = track('mn1');
  const current = track('mn2');
  const next = track('mn3');
  const last = track('mn4');
  const childrenVersion = (source: ReturnType<typeof track>) => ({ ...source.version,
    id: 'children' as const, label: 'Trẻ em', kind: 'explanation' as const,
    url: `https://audio.example.org/${source.uid}-children.mp3`,
  });
  const selected = childrenVersion(current);
  const rows = [
    playlistItem(first, 1),
    playlistItemWithChildren(current, 2),
    playlistItemWithChildren(next, 3),
    playlistItem(last, 4),
  ] as unknown as OfflineAudioTrack[];
  const saved = { ...current, version: selected };
  const resolved = cachedAudioPlaylist(saved, saved, rows, siteUrl);
  assert.deepEqual(resolved.previous, []);
  assert.deepEqual(resolved.next.map(item => item.uid), ['mn3']);
});

test('playlist navigation stops at the first neighboring track without the selected version', async () => {
  const base = track('mn2');
  const selected = { ...base.version, id: 'children' as const, label: 'Trẻ em', kind: 'explanation' as const,
    url: 'https://audio.example.org/mn2-children.mp3' };
  const saved = { ...base, version: selected };
  const before = track('mn1');
  const afterGap = track('mn3');
  const after = track('mn4');
  const rows = [
    playlistItemWithChildren(before, 1),
    playlistItemWithChildren(base, 2),
    playlistItem(afterGap, 3),
    playlistItemWithChildren(after, 4),
  ];
  const resolved = await currentAudioPlaylist(saved, siteUrl, fetchJson(rows));
  assert.deepEqual(resolved.previous.map(item => item.uid), ['mn1']);
  assert.deepEqual(resolved.next, []);
});

test('playlist navigation also stops before a previous track without the selected version', async () => {
  const base = track('mn2');
  const selected = { ...base.version, id: 'children' as const, label: 'Trẻ em', kind: 'explanation' as const,
    url: 'https://audio.example.org/mn2-children.mp3' };
  const before = track('mn1');
  const after = track('mn3');
  const rows = [playlistItem(before, 1), playlistItemWithChildren(base, 2), playlistItemWithChildren(after, 3)];
  const resolved = await currentAudioPlaylist({ ...base, version: selected }, siteUrl, fetchJson(rows));
  assert.deepEqual(resolved.previous, []);
  assert.deepEqual(resolved.next.map(item => item.uid), ['mn3']);
});

test('current playlist rejects unavailable, malformed, missing and removed current entries', async () => {
  const saved = track('mn2');
  const row = playlistItem(saved, 1);
  await assert.rejects(currentAudioPlaylist(saved, siteUrl, fetchJson([row], 503)), /chưa có trên website/);
  await assert.rejects(currentAudioPlaylist(saved, siteUrl, fetchJson({})), /Playlist count differs/);
  await assert.rejects(currentAudioPlaylist(track('mn9'), siteUrl, fetchJson([row])), /không còn trong danh sách/);

  const removed = { ...saved, version: { ...saved.version,
    id: 'children' as const, label: 'Trẻ em', kind: 'explanation' as const,
    url: 'https://audio.example.org/mn2-children.mp3',
  } };
  await assert.rejects(currentAudioPlaylist(removed, siteUrl, fetchJson([row])), /không còn được phát hành/);
});

test('current playlist cancellation after reading its response body fails closed', async () => {
  const controller = new AbortController();
  const rows = [playlistItem(track('mn2'), 1)];
  const fetcher: typeof fetch = async () => ({
    ok: true,
    json: async () => { controller.abort(); return rows; },
  } as Response);
  await assert.rejects(currentAudioPlaylist(track('mn2'), siteUrl, fetcher, controller.signal), { name: 'AbortError' });
});

test('current playlist rechecks cancellation after fetch and before parsing', async () => {
  const rows = [playlistItem(track('mn2'), 1)];
  const signalAbortingOnRead = (abortAt: number) => {
    let reads = 0;
    return {
      get aborted() { return ++reads >= abortAt; },
      addEventListener() {},
      removeEventListener() {},
    } as unknown as AbortSignal;
  };
  await assert.rejects(currentAudioPlaylist(track('mn2'), siteUrl, fetchJson(rows), signalAbortingOnRead(2)), {
    name: 'AbortError',
  });
  await assert.rejects(currentAudioPlaylist(track('mn2'), siteUrl, fetchJson(rows), signalAbortingOnRead(3)), {
    name: 'AbortError',
  });
});

test('a malformed playlist fails closed and a foreign page makes no request', async () => {
  const saved = track('mn1');
  const rows = [playlistItem(saved, 1)];
  await assert.rejects(currentAudioPlaylist(saved, siteUrl, fetchJson([rows[0], rows[0]])), /Invalid playlist track/);
  let requests = 0;
  const foreign = { ...saved, pageUrl: 'https://example.org/kinh-tang-pali/sutta/mn/mn1/' };
  await assert.rejects(currentAudioPlaylist(foreign, siteUrl, async () => {
    requests++;
    return new Response();
  }), /thư viện khác/);
  assert.equal(requests, 0);
});

test('removed variants never silently fall back to the original recording', async () => {
  const saved = track();
  saved.version = { ...saved.version, id: 'children', kind: 'explanation' };
  await assert.rejects(currentAudioTrack(saved, siteUrl, fetchJson(manifest())), /không còn được phát hành/);
});

test('saved English resumes from a five-version current manifest without switching to Vietnamese', async () => {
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
  const resolved = await currentAudioTrack(saved, siteUrl, fetchJson(current));
  assert.equal(resolved.version.id, 'english-standard');
  assert.equal(resolved.version.kind, 'english');
  assert.equal(resolved.version.url, 'https://audio.example.org/mn1-en-current.mp3');
});

test('removed or malformed current metadata cannot replay a cached recording', async () => {
  await assert.rejects(currentAudioTrack(track(), siteUrl, fetchJson({}, 404)), /chưa có/);
  await assert.rejects(currentAudioTrack(track(), siteUrl, fetchJson({ ...manifest(), uid: 'mn2' })), /không hợp lệ/);
  await assert.rejects(currentAudioTrack(track(), siteUrl, fetchJson({ ...manifest(), pagePath: 'https://example.org/mn1/' })), /không hợp lệ/);
});

test('a saved audio UID must agree with the trusted route', async () => {
  const saved = { ...track('mn1'), pageUrl: `${siteUrl}sutta/mn/mn2/` };
  await assert.rejects(currentAudioPlaylist(saved, siteUrl, fetchJson([])), /Không xác định được bài nghe/);
});

test('development origin is used for both metadata and returned reader URL', async () => {
  const local = 'http://192.168.1.10:4321/kinh-tang-pali/';
  const saved = { ...track(), pageUrl: `${local}sutta/mn/mn1/` };
  const resolved = await currentAudioTrack(saved, local, fetchJson(manifest()));
  assert.equal(resolved.pageUrl, saved.pageUrl);
});

test('foreign saved pages cannot issue a current-audio request', async () => {
  let requests = 0;
  const saved = { ...track(), pageUrl: 'https://example.org/kinh-tang-pali/sutta/mn/mn1/' };
  await assert.rejects(currentAudioTrack(saved, siteUrl, async () => {
    ++requests; return new Response();
  }), /thư viện khác/);
  assert.equal(requests, 0);
});

test('an already-cancelled resume does not start a network request', async () => {
  const controller = new AbortController(); controller.abort();
  let requests = 0;
  await assert.rejects(currentAudioTrack(track(), siteUrl, async () => {
    ++requests; return new Response();
  }, controller.signal), { name: 'AbortError' });
  assert.equal(requests, 0);
});

test('audio metadata deadlines reject even when the platform fetch ignores AbortSignal', async () => {
  const never: typeof fetch = async () => new Promise<Response>(() => {});
  await assert.rejects(currentAudioPlaylist(track(), siteUrl, never, undefined, 5), { name: 'TimeoutError' });
  await assert.rejects(currentAudioTrack(track(), siteUrl, never, undefined, 5), { name: 'TimeoutError' });
});

test('cancellation rejects promptly when the platform fetch never settles', async () => {
  const controller = new AbortController();
  const never: typeof fetch = async () => new Promise<Response>(() => {});
  const pending = currentAudioPlaylist(track(), siteUrl, never, controller.signal, 5_000);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});

test('explicit cancellation propagates to fetch and rejects even if fetch ignores the abort', async () => {
  const controller = new AbortController();
  let resolve!: (response: Response) => void;
  let requestSignal: AbortSignal | null = null;
  const pending = currentAudioTrack(track(), siteUrl, async (_url, init) => {
    requestSignal = init?.signal ?? null;
    return new Promise<Response>(complete => { resolve = complete; });
  }, controller.signal);
  controller.abort();
  assert.equal((requestSignal as AbortSignal | null)?.aborted, true);
  resolve(new Response(JSON.stringify(manifest())));
  await assert.rejects(pending, { name: 'AbortError' });
});

test('cancellation while reading the manifest body cannot return a playable track', async () => {
  const controller = new AbortController();
  const fetcher: typeof fetch = async () => ({
    ok: true,
    json: async () => { controller.abort(); return manifest(); },
  } as Response);
  await assert.rejects(currentAudioTrack(track(), siteUrl, fetcher, controller.signal), { name: 'AbortError' });
});
