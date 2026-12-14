import assert from 'node:assert/strict';
import test from 'node:test';
import {
  adjacentTexts, AUDIO_VERSION_IDS, consumeContinuation, consumeContinuationVersion,
  orderedAudioItems, playlistIndexFromHash, playlistTrackUrl, readAudioVersion, readAutoNext,
  rememberContinuation, saveAudioVersion, saveAutoNext, stepAudioIndex,
  type StorageLike,
} from '../../src/lib/audio/navigation';
import { locatePart, ReadingPlayer, validParts } from '../../src/lib/audio/parts';
import { completePlaylistVersions, parsePlaylist, type PlayerTrack } from '../../src/lib/audio/playlist';
import type { AudioPart, AudioVersionPlayerData, ReadingMedia } from '../../src/lib/audio/types';

class MemoryStorage implements StorageLike {
  values = new Map<string, string>();
  failRead = false;
  failWrite = false;
  getItem(key: string) { if (this.failRead) throw Error('read failed'); return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { if (this.failWrite) throw Error('write failed'); this.values.set(key, value); }
  removeItem(key: string) { if (this.failWrite) throw Error('remove failed'); this.values.delete(key); }
}

const partList: AudioPart[] = [
  { url: 'https://cdn.example.org/a.mp3', duration_seconds: 10 },
  { url: '/audio/b.mp3', duration_seconds: 20 },
];
const media = (overrides: Partial<ReadingMedia> = {}): ReadingMedia => ({
  url: partList[0].url,
  duration_seconds: 30,
  parts: partList,
  ...overrides,
});
const audioVersion = (overrides: Partial<AudioVersionPlayerData> = {}): AudioVersionPlayerData => ({
  id: 'original', label: 'Original', description: 'Sutta text', kind: 'sutta',
  url: 'https://cdn.example.org/a.mp3', duration_seconds: 60,
  scripture_start_seconds: 0, start_seconds: 0, review_status: 'approved',
  ...overrides,
});
const playerTrack = (overrides: Partial<PlayerTrack> = {}): PlayerTrack => ({
  uid: 'mn1', title: 'The Root of All Things', order: 1,
  url: 'https://cdn.example.org/a.mp3', duration_seconds: 60,
  scripture_start_seconds: 0, review_status: 'approved', versions: [audioVersion()],
  ...overrides,
});

test('audio preferences handle defaults, invalid values, and unavailable storage', () => {
  const storage = new MemoryStorage();
  assert.equal(readAutoNext(storage), true);
  storage.setItem('kinh-tang-pali:audio:auto-next:v1', 'false');
  assert.equal(readAutoNext(storage), false);
  storage.setItem('kinh-tang-pali:audio:auto-next:v1', '0');
  assert.equal(readAutoNext(storage), true);
  storage.failRead = true;
  assert.equal(readAutoNext(storage), true);
  assert.equal(readAudioVersion(storage), 'original');
  storage.failRead = false;

  storage.setItem('kinh-tang-pali:audio:version:v1', 'english-standard');
  assert.equal(readAudioVersion(storage), 'english-standard');
  storage.setItem('kinh-tang-pali:audio:version:v1', 'unknown');
  assert.equal(readAudioVersion(storage), 'original');
  saveAutoNext(storage, false);
  assert.equal(storage.getItem('kinh-tang-pali:audio:auto-next:v1'), 'false');
  saveAudioVersion(storage, 'children');
  assert.equal(storage.getItem('kinh-tang-pali:audio:version:v1'), 'children');
  saveAudioVersion(storage, 'invalid' as never);
  assert.equal(storage.getItem('kinh-tang-pali:audio:version:v1'), 'children');
  storage.failWrite = true;
  assert.doesNotThrow(() => saveAutoNext(storage, true));
  assert.doesNotThrow(() => saveAudioVersion(storage, 'adults'));
});

test('audio continuation expires, validates page and version, then consumes once', () => {
  const storage = new MemoryStorage();
  const path = '/sutta/mn/mn1/';
  rememberContinuation(storage, path, 100, 'english-standard');
  assert.equal(consumeContinuationVersion(storage, path, 101), 'english-standard');
  assert.equal(consumeContinuationVersion(storage, path, 101), null);

  rememberContinuation(storage, path, 100);
  assert.equal(consumeContinuationVersion(storage, path, 100), 'original');
  storage.setItem('kinh-tang-pali:audio:continue:v1', JSON.stringify({ pathname: path, at: 100 }));
  assert.equal(consumeContinuationVersion(storage, path, 101), 'original'); // Legacy marker without a selected version.
  rememberContinuation(storage, path, 100, 'children');
  assert.equal(consumeContinuationVersion(storage, '/sutta/mn/mn2/', 101), null);
  rememberContinuation(storage, path, 100);
  assert.equal(consumeContinuationVersion(storage, path, 99), null);
  rememberContinuation(storage, path, 100);
  assert.equal(consumeContinuationVersion(storage, path, 60_100), null);

  storage.setItem('kinh-tang-pali:audio:continue:v1', '{broken');
  assert.equal(consumeContinuationVersion(storage, path, 101), null);
  storage.setItem('kinh-tang-pali:audio:continue:v1', JSON.stringify({ pathname: path, at: 100, version: 'unknown' }));
  assert.equal(consumeContinuationVersion(storage, path, 101), null);
  assert.equal(consumeContinuation(storage, path, 101), false);
  rememberContinuation(storage, path, 100, 'original');
  assert.equal(consumeContinuation(storage, path, 101), true);
  storage.failWrite = true;
  assert.doesNotThrow(() => rememberContinuation(storage, path, 102));
  assert.equal(consumeContinuationVersion(storage, path, 101), null);
  storage.failRead = true;
  assert.equal(consumeContinuationVersion(storage, path, 101), null);
});

test('audio navigation sorts, filters, respects boundaries, and preserves unrelated URL state', () => {
  const items = [
    { uid: 'later', order: 3, audio: null },
    { uid: 'second', order: 2, audio: {} },
    { uid: 'first', order: 1, audio: {} },
    { uid: 'missing', order: 4, audio: undefined },
  ];
  assert.deepEqual(orderedAudioItems(items).map(item => item.uid), ['first', 'second']);
  assert.deepEqual(items.map(item => item.uid), ['later', 'second', 'first', 'missing']);
  assert.deepEqual(adjacentTexts(items, 'second'), {
    previous: items[2], next: items[0],
  });
  assert.deepEqual(adjacentTexts([], 'none'), { previous: undefined, next: undefined });
  assert.deepEqual(adjacentTexts(items, 'missing'), { previous: items[0], next: undefined });

  assert.equal(stepAudioIndex(1, 3, -1), 0);
  assert.equal(stepAudioIndex(1, 3, 1), 2);
  for (const [index, count] of [[0, 1], [-1, 3], [3, 3], [0.5, 3], [1, 0]] as const) {
    assert.equal(stepAudioIndex(index, count, 1), null);
  }
  assert.equal(stepAudioIndex(0, 3, -1), null);
  assert.equal(stepAudioIndex(2, 3, 1), null);

  const tracks = [{ uid: 'mn1' }, { uid: 'mn2' }];
  assert.equal(playlistIndexFromHash('#play=mn2', tracks), 1);
  assert.equal(playlistIndexFromHash('#tab=1&play=mn1', tracks), 0);
  assert.equal(playlistIndexFromHash('#play=', tracks), null);
  assert.equal(playlistIndexFromHash('#play=mn1&play=mn2', tracks), null);
  assert.equal(playlistIndexFromHash('#play=unknown', tracks), null);
  const url = playlistTrackUrl('https://site.example/path?q=1#old', 'mn 1');
  assert.equal(url, 'https://site.example/path?q=1#play=mn%201');
  assert.equal(AUDIO_VERSION_IDS.includes('english-standard'), true);
  assert.throws(() => playlistTrackUrl('bad url', 'mn1'));
});

test('multipart media validation covers legacy tracks, malformed parts, and strict totals', () => {
  assert.equal(validParts(media({ parts: undefined })), true);
  assert.equal(validParts(media()), true);
  assert.equal(validParts(media({ parts: [partList[0]] })), false);
  assert.equal(validParts(media({ parts: [{ ...partList[0], url: 'http://cdn.example.org/a.mp3' }, partList[1]] })), false);
  assert.equal(validParts(media({ parts: [{ ...partList[0], url: '/audio/a.m4a' }, partList[1]] })), false);
  assert.equal(validParts(media({ parts: [partList[0], { ...partList[0] }] })), false);
  assert.equal(validParts(media({ parts: [{ ...partList[0], duration_seconds: 0 }, partList[1]] })), false);
  assert.equal(validParts(media({ parts: [{ ...partList[0], duration_seconds: 1801 }, partList[1]] })), false);
  assert.equal(validParts(media({ url: '/audio/not-first.mp3' })), false);
  assert.equal(validParts(media({ duration_seconds: 31 })), false);
  assert.deepEqual(locatePart(partList, -2), { index: 0, time: 0 });
  assert.deepEqual(locatePart(partList, 10), { index: 1, time: 0 });
  assert.deepEqual(locatePart(partList, 40), { index: 1, time: 20 });
  assert.throws(() => locatePart([], 0), /Empty reading/);
});

class FakeAudio extends EventTarget {
  playbackRate = 1;
  currentTime = 0;
  duration = 17;
  ended = false;
  paused = true;
  src = '';
  loads = 0;
  pauses = 0;
  plays = 0;
  removedSource = false;
  playError: Error | null = null;
  load() { this.loads++; }
  pause() { this.pauses++; this.paused = true; }
  play() {
    this.plays++; this.paused = false;
    return this.playError ? Promise.reject(this.playError) : Promise.resolve();
  }
  removeAttribute(name: string) { if (name === 'src') { this.removedSource = true; this.src = ''; } }
}

test('ReadingPlayer loads on demand, seeks across parts, resumes and releases listeners', async () => {
  const unopenedAudio = new FakeAudio();
  const unopened = new ReadingPlayer(unopenedAudio as unknown as HTMLAudioElement, media(), () => {});
  let unopenedEnded = 0;
  unopenedAudio.addEventListener('ended', () => unopenedEnded++);
  unopenedAudio.dispatchEvent(new Event('ended'));
  assert.equal(unopened.partNumber, 1);
  assert.equal(unopenedEnded, 1);
  unopened.destroy();

  const audio = new FakeAudio();
  const errors: unknown[] = [];
  const track = media();
  const player = new ReadingPlayer(audio as unknown as HTMLAudioElement, track, error => errors.push(error));
  assert.equal(player.url, partList[0].url);
  assert.equal(player.duration, 30);
  assert.equal(player.partNumber, 1);
  assert.equal(player.partCount, 2);
  assert.equal(player.ended, false);
  player.setPlaybackRate(1.25);
  player.seek(2);
  assert.equal(player.currentTime, 2);
  player.load();
  player.load();
  assert.equal(audio.loads, 1);
  assert.equal(audio.src, partList[0].url);
  audio.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(audio.currentTime, 2);
  assert.equal(audio.playbackRate, 1.25);
  assert.equal(player.currentTime, 2);
  audio.paused = false;
  audio.playError = Error('network stopped');
  let pageEnded = 0;
  audio.addEventListener('ended', () => pageEnded++);
  audio.dispatchEvent(new Event('ended'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(player.partNumber, 2);
  assert.equal(player.url, partList[1].url);
  assert.equal(player.currentTime, 10);
  assert.equal(audio.src, partList[1].url);
  assert.equal(audio.plays, 1);
  assert.equal(pageEnded, 0);
  assert.equal(errors.length, 1);
  audio.playError = null;
  audio.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(audio.currentTime, 0);
  audio.paused = false;
  player.seek(15);
  assert.equal(audio.currentTime, 5);
  assert.equal(player.currentTime, 15);
  audio.dispatchEvent(new Event('loadedmetadata'));
  audio.duration = Number.NaN;
  assert.equal(player.duration, 30);
  audio.ended = true;
  assert.equal(player.ended, true);
  audio.dispatchEvent(new Event('ended'));
  assert.equal(pageEnded, 1);
  player.destroy();
  assert.equal(audio.paused, true);
  audio.dispatchEvent(new Event('ended'));
  assert.equal(player.partNumber, 2);

  const pendingAudio = new FakeAudio();
  const pending = new ReadingPlayer(pendingAudio as unknown as HTMLAudioElement, track, () => {});
  pending.seek(12);
  pending.seek(14); // A second seek before load updates the pending offset in the selected part.
  assert.equal(pending.partNumber, 2);
  assert.equal(pending.currentTime, 14);
  pending.load();
  assert.equal(pendingAudio.src, partList[1].url);
  pendingAudio.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(pendingAudio.currentTime, 4);
  assert.equal(pending.currentTime, 14);
  pending.destroy();

  const pausedAudio = new FakeAudio();
  const pausedPlayer = new ReadingPlayer(pausedAudio as unknown as HTMLAudioElement, track, () => {});
  pausedPlayer.load();
  pausedPlayer.seek(12); // Switch parts while paused; do not resume automatically.
  assert.equal(pausedAudio.src, partList[1].url);
  assert.equal(pausedAudio.plays, 0);
  pausedAudio.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(pausedPlayer.currentTime, 12);
  pausedPlayer.destroy();

  const errorCountBeforeSingle = errors.length;
  const singleAudio = new FakeAudio();
  const single = new ReadingPlayer(singleAudio as unknown as HTMLAudioElement, media({ parts: undefined }), error => errors.push(error));
  single.load();
  single.load();
  assert.equal(singleAudio.loads, 1);
  singleAudio.duration = 42;
  singleAudio.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(single.duration, 42);
  singleAudio.duration = Number.NaN;
  assert.equal(single.duration, 30);
  single.seek(Number.NaN);
  assert.equal(single.currentTime, 0);
  single.select(media({ ...media(), url: partList[1].url, parts: undefined }));
  assert.equal(single.partNumber, 1);
  assert.equal(singleAudio.removedSource, true);
  assert.equal(singleAudio.paused, true);
  singleAudio.duration = 0;
  singleAudio.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(single.duration, 30);
  singleAudio.playError = Error('offline');
  singleAudio.dispatchEvent(new Event('ended'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(errors.length, errorCountBeforeSingle);
  single.destroy();
});

test('audio playlist exposes only complete language versions and normalizes legacy items', () => {
  const original = audioVersion();
  const english = audioVersion({
    id: 'english-standard', label: 'English', kind: 'english',
    url: 'https://cdn.example.org/en.mp3', duration_seconds: 60,
  });
  const children = audioVersion({
    id: 'children', label: 'For children', kind: 'explanation',
    url: 'https://cdn.example.org/children.mp3', duration_seconds: 60,
  });
  assert.deepEqual(completePlaylistVersions([], 0), []);
  assert.deepEqual(completePlaylistVersions([{ versions: [original] }], 1), ['original']);
  assert.deepEqual(completePlaylistVersions([{ versions: [original, english] }], 2), ['original']);
  assert.deepEqual(completePlaylistVersions([
    { versions: [original, english, children] }, { versions: [original, english, children] },
  ], 2), ['original', 'children', 'english-standard']);
  assert.deepEqual(completePlaylistVersions([{ versions: [original, children] }], 1), ['original', 'children']);
  assert.deepEqual(completePlaylistVersions([{ versions: [original, english] }, { versions: [original, english] }], 0), ['original']);
  assert.deepEqual(completePlaylistVersions([{ versions: [original, english] }, { versions: [original, english] }], 2.5), ['original']);

  const legacy = playerTrack({ versions: undefined as never });
  const parsed = parsePlaylist([{ ...legacy, versions: undefined }], 1);
  assert.equal(parsed[0].versions[0].id, 'original');
  const legacyMultipart = playerTrack({ parts: partList, url: partList[0].url, duration_seconds: 30, versions: undefined as never });
  assert.deepEqual(parsePlaylist([{ ...legacyMultipart, versions: undefined }], 1)[0].versions[0].parts, partList);
  const allVersions = playerTrack({ versions: [original, children, english] });
  assert.deepEqual(parsePlaylist([allVersions], 1)[0].versions.map(version => version.id), [
    'original', 'children', 'english-standard',
  ]);
  assert.throws(() => parsePlaylist(null, 1), /Playlist count differs/);
  assert.throws(() => parsePlaylist([], 0), /Playlist count differs/);
  assert.throws(() => parsePlaylist([legacy], 2), /Playlist count differs/);
  assert.throws(() => parsePlaylist([{ ...legacy, uid: '' }], 1), /Invalid playlist track/);
  assert.throws(() => parsePlaylist([legacy, { ...legacy }], 2), /Invalid playlist track/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [] }], 1), /Invalid playlist audio versions/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [null as never] }], 1), /Invalid playlist audio versions/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [audioVersion({ label: '' })] }], 1), /Invalid playlist audio versions/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [audioVersion({ label: '   ' })] }], 1), /Invalid playlist audio versions/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [audioVersion({ description: null as never })] }], 1), /Invalid playlist audio versions/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [audioVersion({ id: 'children', kind: 'sutta' })] }], 1), /Invalid playlist audio versions/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [audioVersion({ kind: 'unknown' as never })] }], 1), /Invalid playlist audio versions/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [audioVersion({ url: 'http://cdn.example.org/a.mp3' })] }], 1), /Invalid playlist audio versions/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [audioVersion({ parts: [partList[0]] })] }], 1), /Invalid playlist audio versions/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [audioVersion({ duration_seconds: Number.NaN })] }], 1), /Invalid playlist audio versions/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [audioVersion({ scripture_start_seconds: 60 })] }], 1), /Invalid playlist audio versions/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [audioVersion({ start_seconds: 60 })] }], 1), /Invalid playlist audio versions/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [audioVersion({ review_status: 'draft' as never })] }], 1), /Invalid playlist audio versions/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [original, original] }], 1), /Invalid playlist audio versions/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [audioVersion({ id: 'unknown' as never })] }], 1), /Invalid playlist audio versions/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [audioVersion({ url: 'https://cdn.example.org/other.mp3' })] }], 1), /Original playlist track differs/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [audioVersion({ duration_seconds: 61 })] }], 1), /Original playlist track differs/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [audioVersion({ scripture_start_seconds: 9 })] }], 1), /Original playlist track differs/);
  assert.throws(() => parsePlaylist([{ ...legacy, versions: [audioVersion({ review_status: 'pending' })] }], 1), /Original playlist track differs/);
});
