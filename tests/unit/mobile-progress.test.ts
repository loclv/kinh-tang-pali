import assert from 'node:assert/strict';
import test from 'node:test';
import { ProgressStore, ProgressStorageError } from '../../apps/mobile/src/storage-core';
import { MemoryBackend, reading, siteUrl, track } from '../helpers/mobile';
import { trackKey } from '../../src/lib/native/protocol';

test('reading positions survive a store restart and normalize query/hash without losing context', () => {
  const backend = new MemoryBackend();
  const store = new ProgressStore(backend, () => 100);
  const position = reading();
  store.saveReading({ ...position, pageUrl: `${position.pageUrl}?app=1#mn1:1.2` });
  assert.deepEqual(new ProgressStore(backend).getReading(position.pageUrl), { ...position, updatedAt: 100 });
});

test('app language preference persists locally and is not included in progress backups', () => {
  const backend = new MemoryBackend();
  const store = new ProgressStore(backend, () => 42);
  assert.equal(store.getAppLanguage(), null);
  store.setAppLanguage('en');
  assert.equal(new ProgressStore(backend).getAppLanguage(), 'en');

  const restored = new ProgressStore(new MemoryBackend());
  restored.importSnapshot(store.exportSnapshot(), siteUrl);
  assert.equal(restored.getAppLanguage(), null);

  backend.put('preference', 'app-language', '"fr"', 43);
  assert.equal(store.getAppLanguage(), null);
  backend.put('preference', 'app-language', '{broken', 44);
  assert.equal(store.getAppLanguage(), null);
});

test('daily reminder preference stays local, validates its time, and leaves backups untouched', () => {
  const backend = new MemoryBackend();
  const store = new ProgressStore(backend, () => 42);
  assert.equal(store.getDailyReminder(), null);

  store.setDailyReminder({ hour: 20, minute: 30 });
  assert.deepEqual(new ProgressStore(backend).getDailyReminder(), { hour: 20, minute: 30 });
  assert.equal(JSON.stringify(store.exportSnapshot()).includes('daily-reminder'), false);

  store.setDailyReminder(null);
  assert.equal(store.getDailyReminder(), null);
  assert.throws(() => store.setDailyReminder({ hour: 24, minute: 0 }), ProgressStorageError);

  backend.put('preference', 'daily-reminder', '{broken', 43);
  assert.throws(() => store.getDailyReminder(), ProgressStorageError);
  backend.put('preference', 'daily-reminder', '{"hour":24,"minute":0}', 44);
  assert.throws(() => store.getDailyReminder(), ProgressStorageError);
});

test('invalid auto-next preferences and reading URLs fail with storage errors', () => {
  const backend = new MemoryBackend();
  const store = new ProgressStore(backend);
  backend.put('preference', 'auto-next', '{broken', 1);
  assert.throws(() => store.getAutoNext(), ProgressStorageError);
  backend.put('preference', 'auto-next', '"yes"', 2);
  assert.throws(() => store.getAutoNext(), ProgressStorageError);
  assert.throws(() => store.getReading('not a URL'), ProgressStorageError);
});

test('reading, bookmarks, audio variants and changed recordings remain independent', () => {
  const store = new ProgressStore(new MemoryBackend(), () => 100);
  const original = track();
  const children = { ...original, version: { ...original.version, id: 'children' as const, kind: 'explanation' as const } };
  store.saveReading(reading());
  store.saveListening({ track: original, position: 35, duration: 120, rate: 1, completed: false });
  store.saveListening({ track: children, position: 66, duration: 120, rate: 1.25, completed: false });
  assert.equal(store.getListening(original)?.position, 35);
  assert.equal(store.getListening(children)?.position, 66);
  assert.equal(store.getListening({ ...original, version: { ...original.version, url: 'https://audio.example.org/mn1-v2.mp3' } }), null);
  assert.equal(store.toggleBookmark(reading()), true);
  assert.equal(store.getBookmarks()[0].position?.segmentId, 'mn1:1.2');
  assert.equal(store.toggleBookmark(reading()), false);
  assert.equal(store.getReading(reading().pageUrl)?.scrollRatio, 0.4);
});

test('invalid progress is rejected and corrupt stored data is never silently discarded', () => {
  const backend = new MemoryBackend();
  const store = new ProgressStore(backend);
  assert.throws(() => store.saveReading({ ...reading(), scrollRatio: NaN }), ProgressStorageError);
  assert.throws(() => store.saveListening({ track: track(), position: 1_000, duration: 10_000, rate: 1, completed: false }), ProgressStorageError);
  backend.put('reading', reading().pageUrl, '{broken', 1);
  assert.throws(() => store.getReading(reading().pageUrl), ProgressStorageError);
  assert.throws(() => store.saveReading(reading()), ProgressStorageError);
  assert.equal(backend.get('reading', reading().pageUrl), '{broken');
  backend.put('listening', trackKey(track()), '{broken', 1);
  assert.throws(() => store.getListening(track()), ProgressStorageError);
  assert.throws(() => store.saveListening({ track: track(), position: 0, duration: 120, rate: 1, completed: false }), ProgressStorageError);
  assert.equal(backend.get('listening', trackKey(track())), '{broken');
});

test('wrong stored record types and malformed bookmark URLs stay recoverable errors', () => {
  const listeningBackend = new MemoryBackend();
  listeningBackend.put('listening', trackKey(track()), 'null', 1);
  assert.throws(() => new ProgressStore(listeningBackend).getListening(track()), ProgressStorageError);

  const bookmarkBackend = new MemoryBackend();
  bookmarkBackend.put('bookmark', 'bad', '"not a bookmark"', 1);
  assert.throws(() => new ProgressStore(bookmarkBackend).getBookmarks(), ProgressStorageError);
  bookmarkBackend.put('bookmark', 'bad', JSON.stringify({ pageUrl: 'not a URL', title: 'MN1', uid: 'mn1', updatedAt: 1 }), 1);
  assert.throws(() => new ProgressStore(bookmarkBackend).getBookmarks(), ProgressStorageError);
});

test('page bookmarks need no reading position while reading bookmarks retain their anchor', () => {
  const store = new ProgressStore(new MemoryBackend(), () => 10);
  assert.equal(store.toggleBookmark({ url: reading().pageUrl, title: 'MN1', uid: 'mn1' }), true);
  assert.equal(store.getBookmarks()[0].position, undefined);
  assert.equal(store.toggleBookmark(reading('mn2')), true);
  assert.equal(store.getBookmarks().find(item => item.uid === 'mn2')?.position?.segmentId, 'mn2:1.2');
  assert.throws(() => store.toggleBookmark({ url: 'https://user:pass@example.org/mn3/', title: 'MN3', uid: 'mn3' }), ProgressStorageError);
  assert.throws(() => store.toggleBookmark({ url: 'not a URL', title: 'MN3', uid: 'mn3' }), ProgressStorageError);
});

test('deferred listening writes keep their activity date and never replace a newer stored record', () => {
  const store = new ProgressStore(new MemoryBackend(), () => 1_000);
  const item = track();
  store.saveListening({ track: item, position: 30, duration: 120, rate: 1, completed: false }, 100);
  assert.equal(store.getListening(item)?.updatedAt, 100);
  const latest = store.saveListening({ track: item, position: 80, duration: 120, rate: 1.5, completed: false }, 300);
  const retained = store.saveListening({ track: item, position: 40, duration: 120, rate: 1, completed: false }, 200);
  assert.deepEqual(retained, latest);
  assert.deepEqual(store.getListening(item), latest);
  assert.throws(() => store.saveListening({ track: item, position: 40, duration: 120, rate: 1, completed: false }, NaN), ProgressStorageError);
});

test('capturing unchanged hidden reading before import preserves recency so newer backup progress wins', () => {
  let now = 100;
  const local = new ProgressStore(new MemoryBackend(), () => now);
  const remote = new ProgressStore(new MemoryBackend(), () => 200);
  local.saveReading(reading());
  remote.saveReading({ ...reading(), segmentId: 'mn1:3.1', scrollRatio: 0.8 });
  now = 300;
  const captured = local.saveReading({ ...reading(), pageUrl: `${reading().pageUrl}?app=1#mn1:1.2` });
  assert.equal(captured.updatedAt, 100);
  assert.equal(local.importSnapshot(remote.exportSnapshot(), siteUrl).readings, 1);
  assert.equal(local.getReading(reading().pageUrl)?.segmentId, 'mn1:3.1');
  assert.equal(local.getReading(reading().pageUrl)?.updatedAt, 200);
  now = 400;
  local.saveReading({ ...reading(), segmentId: 'mn1:4.1', mode: 'compare' });
  assert.equal(local.getReading(reading().pageUrl)?.updatedAt, 400);
  assert.equal(local.importSnapshot(remote.exportSnapshot(), siteUrl).readings, 0);
});

test('backup roundtrip includes all records even beyond the recent-history display limit', () => {
  const source = new ProgressStore(new MemoryBackend(), () => 200);
  for (let index = 1; index <= 110; index++) source.saveReading(reading(`mn${index}`));
  source.saveListening({ track: track(), position: 88, duration: 120, rate: 1.5, completed: false });
  source.toggleBookmark(reading());
  assert.equal(source.listReadings().length, 100);
  const destination = new ProgressStore(new MemoryBackend());
  const counts = destination.importSnapshot(JSON.parse(JSON.stringify(source.exportSnapshot())), siteUrl);
  assert.deepEqual(counts, { readings: 110, listenings: 1, bookmarks: 1, notes: 0 });
  assert.equal(destination.getReading(reading('mn110').pageUrl)?.segmentId, 'mn110:1.2');
  assert.equal(destination.getListening(track())?.rate, 1.5);
});

test('sutta notes are local, versioned in backups, and legacy backups still import', () => {
  const source = new ProgressStore(new MemoryBackend(), () => 200);
  const page = reading();
  const note = source.saveNote({ pageUrl: `${page.pageUrl}?app=1#mn1:1.2`, title: page.title, uid: page.uid!, body: '  Practice patience.  ' });
  assert.deepEqual(note, { pageUrl: page.pageUrl, title: page.title, uid: page.uid, body: 'Practice patience.', updatedAt: 200 });
  assert.deepEqual(source.getNote(page.pageUrl), note);
  assert.deepEqual(source.listNotes(), [note]);

  const snapshot = source.exportSnapshot();
  assert.equal(snapshot.version, 2);
  assert.deepEqual(snapshot.notes, [note]);
  const restored = new ProgressStore(new MemoryBackend());
  assert.deepEqual(restored.importSnapshot(snapshot, siteUrl), { readings: 0, listenings: 0, bookmarks: 0, notes: 1 });
  assert.deepEqual(restored.getNote(page.pageUrl), note);

  const legacy = { ...snapshot, version: 1 };
  delete legacy.notes;
  assert.deepEqual(restored.importSnapshot(legacy, siteUrl), { readings: 0, listenings: 0, bookmarks: 0, notes: 0 });
  assert.equal(source.deleteNote(page.pageUrl), true);
  assert.equal(source.deleteNote(page.pageUrl), false);
  assert.equal(source.getNote(page.pageUrl), null);
});

test('note backups reject invalid text and foreign sites while keeping newer local notes', () => {
  const page = reading();
  const local = new ProgressStore(new MemoryBackend(), () => 300);
  const remote = new ProgressStore(new MemoryBackend(), () => 200);
  local.saveNote({ pageUrl: page.pageUrl, title: page.title, uid: page.uid!, body: 'New local note.' });
  remote.saveNote({ pageUrl: page.pageUrl, title: page.title, uid: page.uid!, body: 'Older remote note.' });
  assert.deepEqual(local.importSnapshot(remote.exportSnapshot(), siteUrl), { readings: 0, listenings: 0, bookmarks: 0, notes: 0 });
  assert.equal(local.getNote(page.pageUrl)?.body, 'New local note.');
  const invalid = remote.exportSnapshot();
  invalid.notes![0].body = '';
  const empty = new ProgressStore(new MemoryBackend());
  assert.throws(() => empty.importSnapshot(invalid, siteUrl), ProgressStorageError);
  assert.throws(() => empty.importSnapshot(remote.exportSnapshot(), 'https://example.org/'), ProgressStorageError);
  assert.throws(() => empty.saveNote({ pageUrl: page.pageUrl, title: page.title, uid: 'mn2', body: 'Wrong UID.' }), ProgressStorageError);
  assert.throws(() => empty.saveNote({ pageUrl: page.pageUrl, title: page.title, uid: page.uid!, body: ' '.repeat(4_001) }), ProgressStorageError);
  assert.equal(empty.listNotes().length, 0);
  const corruptBackend = new MemoryBackend();
  corruptBackend.put('note', page.pageUrl, '{broken', 1);
  const corruptStore = new ProgressStore(corruptBackend);
  assert.throws(() => corruptStore.getNote(page.pageUrl), ProgressStorageError);
  assert.throws(() => corruptStore.saveNote({ pageUrl: page.pageUrl, title: page.title, uid: page.uid!, body: 'Replacement.' }), ProgressStorageError);
  assert.equal(corruptBackend.get('note', page.pageUrl), '{broken');
});


test('malformed note record shapes fail closed without replacing stored bytes', () => {
  const page = reading();
  const valid = {
    pageUrl: page.pageUrl, title: page.title, uid: 'mn1', body: 'A valid note.', updatedAt: 100,
  };
  const invalidRecords: unknown[] = [
    null,
    'not a note',
    [],
    {},
    { ...valid, pageUrl: 'not a URL' },
    { ...valid, pageUrl: 'https://example.org/not-a-sutta/' },
    { ...valid, pageUrl: 'ftp://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/' },
    { ...valid, pageUrl: 'https://user:password@streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/' },
    { ...valid, title: '' },
    { ...valid, title: 'x'.repeat(2_001) },
    { ...valid, uid: 'MN1' },
    { ...valid, uid: 'mn2' },
    { ...valid, body: '   ' },
    { ...valid, body: 'x'.repeat(4_001) },
    { ...valid, updatedAt: -1 },
  ];

  for (const record of invalidRecords) {
    const backend = new MemoryBackend();
    const raw = JSON.stringify(record);
    backend.put('note', page.pageUrl, raw, 100);
    const store = new ProgressStore(backend);
    assert.throws(() => store.getNote(page.pageUrl), ProgressStorageError);
    assert.equal(backend.get('note', page.pageUrl), raw);
  }
});

test('backup merge preserves newer local progress, imports newer remote positions, and is idempotent', () => {
  const local = new ProgressStore(new MemoryBackend(), () => 300);
  const remote = new ProgressStore(new MemoryBackend(), () => 200);
  local.saveReading({ ...reading(), scrollRatio: 0.8 });
  remote.saveReading(reading());
  remote.saveReading(reading('mn2'));
  assert.deepEqual(local.importSnapshot(remote.exportSnapshot(), siteUrl), { readings: 1, listenings: 0, bookmarks: 0, notes: 0 });
  assert.equal(local.getReading(reading().pageUrl)?.scrollRatio, 0.8);
  assert.deepEqual(local.importSnapshot(remote.exportSnapshot(), siteUrl), { readings: 0, listenings: 0, bookmarks: 0, notes: 0 });
});

test('malformed, future-schema and foreign-site backups fail before writing any records', () => {
  const remote = new ProgressStore(new MemoryBackend(), () => 100);
  remote.saveReading(reading());
  remote.saveReading(reading('mn2'));
  const store = new ProgressStore(new MemoryBackend());
  assert.throws(() => store.importSnapshot(null, siteUrl), ProgressStorageError);
  assert.throws(() => store.importSnapshot('not a backup', siteUrl), ProgressStorageError);
  const malformed = remote.exportSnapshot();
  malformed.readings[1].scrollRatio = 2;
  assert.throws(() => store.importSnapshot(malformed, siteUrl));
  assert.equal(store.listReadings().length, 0);
  assert.throws(() => store.importSnapshot({ ...remote.exportSnapshot(), version: 3 }, siteUrl));
  assert.throws(() => store.importSnapshot(remote.exportSnapshot(), 'https://example.org/'));
  assert.equal(store.listReadings().length, 0);
});

test('a failed write rolls back the whole backup merge', () => {
  const remote = new ProgressStore(new MemoryBackend(), () => 100);
  remote.saveReading(reading());
  remote.saveReading(reading('mn2'));
  remote.saveNote({ pageUrl: reading('mn3').pageUrl, title: reading('mn3').title, uid: 'mn3', body: 'Atomic note.' });
  const backend = new MemoryBackend();
  backend.failKey = reading('mn3').pageUrl;
  const local = new ProgressStore(backend);
  assert.throws(() => local.importSnapshot(remote.exportSnapshot(), siteUrl), /Disk full/);
  assert.equal(local.listReadings().length, 0);
  assert.equal(local.listNotes().length, 0);
});
