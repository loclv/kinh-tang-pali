import { ProgressStore, ProgressStorageError } from '../src/storage-core';
import { MemoryBackend, reading, siteUrl, track } from '../../../tests/helpers/mobile';
import { trackKey } from '../../../src/lib/native/protocol';

test('reading positions survive a store restart and normalize URL query and hash', () => {
  const backend = new MemoryBackend();
  const store = new ProgressStore(backend, () => 100);
  const position = reading();
  store.saveReading({ ...position, pageUrl: `${position.pageUrl}?app=1#mn1:1.2` });
  expect(new ProgressStore(backend).getReading(position.pageUrl)).toEqual({ ...position, updatedAt: 100 });
});

test('language preference persists locally and is excluded from progress backups', () => {
  const backend = new MemoryBackend();
  const store = new ProgressStore(backend, () => 42);
  expect(store.getAppLanguage()).toBeNull();
  store.setAppLanguage('en');
  expect(new ProgressStore(backend).getAppLanguage()).toBe('en');
  const restored = new ProgressStore(new MemoryBackend());
  restored.importSnapshot(store.exportSnapshot(), siteUrl);
  expect(restored.getAppLanguage()).toBeNull();
  backend.put('preference', 'app-language', '"fr"', 43);
  expect(store.getAppLanguage()).toBeNull();
});

test('daily reminder time is device-local, validated, and excluded from progress backups', () => {
  const backend = new MemoryBackend();
  const store = new ProgressStore(backend, () => 50);
  expect(store.getDailyReminder()).toBeNull();
  store.setDailyReminder({ hour: 20, minute: 30 });
  expect(new ProgressStore(backend).getDailyReminder()).toEqual({ hour: 20, minute: 30 });
  const restored = new ProgressStore(new MemoryBackend());
  restored.importSnapshot(store.exportSnapshot(), siteUrl);
  expect(restored.getDailyReminder()).toBeNull();
  expect(() => store.setDailyReminder({ hour: 24, minute: 0 })).toThrow(ProgressStorageError);
  backend.put('preference', 'daily-reminder', '{broken', 51);
  expect(() => store.getDailyReminder()).toThrow(ProgressStorageError);
  expect(backend.get('preference', 'daily-reminder')).toBe('{broken');
});

test('daily reminder time persists locally and is excluded from progress backups', () => {
  const backend = new MemoryBackend();
  const store = new ProgressStore(backend, () => 50);
  expect(store.getDailyReminder()).toBeNull();
  store.setDailyReminder({ hour: 20, minute: 30 });
  expect(new ProgressStore(backend).getDailyReminder()).toEqual({ hour: 20, minute: 30 });
  const restored = new ProgressStore(new MemoryBackend());
  restored.importSnapshot(store.exportSnapshot(), siteUrl);
  expect(restored.getDailyReminder()).toBeNull();
  expect(() => store.setDailyReminder({ hour: 24, minute: 0 })).toThrow(ProgressStorageError);
  backend.put('preference', 'daily-reminder', '{broken', 51);
  expect(() => store.getDailyReminder()).toThrow(ProgressStorageError);
  expect(backend.get('preference', 'daily-reminder')).toBe('{broken');
});

test('reading, bookmarks, audio variants, and changed recordings remain independent', () => {
  const store = new ProgressStore(new MemoryBackend(), () => 100);
  const original = track();
  const children = { ...original, version: { ...original.version, id: 'children' as const, kind: 'explanation' as const } };
  store.saveReading(reading());
  store.saveListening({ track: original, position: 35, duration: 120, rate: 1, completed: false });
  store.saveListening({ track: children, position: 66, duration: 120, rate: 1.25, completed: false });
  expect(store.getListening(original)?.position).toBe(35);
  expect(store.getListening(children)?.position).toBe(66);
  expect(store.getListening({ ...original, version: { ...original.version, url: 'https://audio.example.org/mn1-v2.mp3' } })).toBeNull();
  expect(store.toggleBookmark(reading())).toBe(true);
  expect(store.getBookmarks()[0].position?.segmentId).toBe('mn1:1.2');
  expect(store.toggleBookmark(reading())).toBe(false);
  expect(store.getReading(reading().pageUrl)?.scrollRatio).toBe(0.4);
});

test('invalid progress is rejected and corrupt records are preserved for recovery', () => {
  const backend = new MemoryBackend();
  const store = new ProgressStore(backend);
  expect(() => store.saveReading({ ...reading(), scrollRatio: Number.NaN })).toThrow(ProgressStorageError);
  expect(() => store.saveListening({ track: track(), position: 1_000, duration: 10_000, rate: 1, completed: false })).toThrow(ProgressStorageError);
  backend.put('reading', reading().pageUrl, '{broken', 1);
  expect(() => store.getReading(reading().pageUrl)).toThrow(ProgressStorageError);
  expect(() => store.saveReading(reading())).toThrow(ProgressStorageError);
  expect(backend.get('reading', reading().pageUrl)).toBe('{broken');
  backend.put('listening', trackKey(track()), '{broken', 1);
  expect(() => store.getListening(track())).toThrow(ProgressStorageError);
  expect(() => store.saveListening({ track: track(), position: 0, duration: 120, rate: 1, completed: false })).toThrow(ProgressStorageError);
  expect(backend.get('listening', trackKey(track()))).toBe('{broken');
});

test('deferred listening writes preserve their timestamps and newer stored progress', () => {
  const store = new ProgressStore(new MemoryBackend(), () => 1_000);
  const item = track();
  store.saveListening({ track: item, position: 30, duration: 120, rate: 1, completed: false }, 100);
  expect(store.getListening(item)?.updatedAt).toBe(100);
  const latest = store.saveListening({ track: item, position: 80, duration: 120, rate: 1.5, completed: false }, 300);
  const retained = store.saveListening({ track: item, position: 40, duration: 120, rate: 1, completed: false }, 200);
  expect(retained).toEqual(latest);
  expect(store.getListening(item)).toEqual(latest);
  expect(() => store.saveListening({ track: item, position: 40, duration: 120, rate: 1, completed: false }, Number.NaN)).toThrow(ProgressStorageError);
});

test('capturing an unchanged hidden reader does not outrank newer imported progress', () => {
  let now = 100;
  const local = new ProgressStore(new MemoryBackend(), () => now);
  const remote = new ProgressStore(new MemoryBackend(), () => 200);
  local.saveReading(reading());
  remote.saveReading({ ...reading(), segmentId: 'mn1:3.1', scrollRatio: 0.8 });
  now = 300;
  const captured = local.saveReading({ ...reading(), pageUrl: `${reading().pageUrl}?app=1#mn1:1.2` });
  expect(captured.updatedAt).toBe(100);
  expect(local.importSnapshot(remote.exportSnapshot(), siteUrl).readings).toBe(1);
  expect(local.getReading(reading().pageUrl)).toMatchObject({ segmentId: 'mn1:3.1', updatedAt: 200 });
  now = 400;
  local.saveReading({ ...reading(), segmentId: 'mn1:4.1', mode: 'compare' });
  expect(local.getReading(reading().pageUrl)?.updatedAt).toBe(400);
  expect(local.importSnapshot(remote.exportSnapshot(), siteUrl).readings).toBe(0);
});

test('backup roundtrip keeps all records beyond recent-history display limits', () => {
  const source = new ProgressStore(new MemoryBackend(), () => 200);
  for (let index = 1; index <= 110; index++) source.saveReading(reading(`mn${index}`));
  source.saveListening({ track: track(), position: 88, duration: 120, rate: 1.5, completed: false });
  source.toggleBookmark(reading());
  expect(source.listReadings()).toHaveLength(100);
  const destination = new ProgressStore(new MemoryBackend());
  const counts = destination.importSnapshot(JSON.parse(JSON.stringify(source.exportSnapshot())), siteUrl);
  expect(counts).toEqual({ readings: 110, listenings: 1, bookmarks: 1, notes: 0 });
  expect(destination.getReading(reading('mn110').pageUrl)?.segmentId).toBe('mn110:1.2');
  expect(destination.getListening(track())?.rate).toBe(1.5);
});

test('per-sutta notes persist, normalize their URL, and round-trip in version-2 backups', () => {
  const backend = new MemoryBackend();
  const source = new ProgressStore(backend, () => 200);
  const page = reading();
  const note = source.saveNote({ pageUrl: `${page.pageUrl}?source=app#mn1:1.2`, title: page.title, uid: page.uid!, body: '  Reflect on generosity.  ' });
  expect(note).toEqual({ pageUrl: page.pageUrl, title: page.title, uid: page.uid, body: 'Reflect on generosity.', updatedAt: 200 });
  expect(source.getNote(`${page.pageUrl}?tab=notes`)).toEqual(note);
  expect(source.listNotes()).toEqual([note]);

  const snapshot = source.exportSnapshot();
  expect(snapshot.version).toBe(2);
  expect(snapshot.notes).toEqual([note]);
  const destination = new ProgressStore(new MemoryBackend());
  expect(destination.importSnapshot(snapshot, siteUrl)).toEqual({ readings: 0, listenings: 0, bookmarks: 0, notes: 1 });
  expect(destination.getNote(page.pageUrl)).toEqual(note);

  const legacy = { ...snapshot, version: 1 };
  delete legacy.notes;
  expect(destination.importSnapshot(legacy, siteUrl)).toEqual({ readings: 0, listenings: 0, bookmarks: 0, notes: 0 });
  expect(source.deleteNote(page.pageUrl)).toBe(true);
  expect(source.deleteNote(page.pageUrl)).toBe(false);
  expect(source.getNote(page.pageUrl)).toBeNull();
});

test('note backups validate their text and site before merging and retain newer local notes', () => {
  const local = new ProgressStore(new MemoryBackend(), () => 300);
  const remote = new ProgressStore(new MemoryBackend(), () => 200);
  const page = reading();
  local.saveNote({ pageUrl: page.pageUrl, title: page.title, uid: page.uid!, body: 'Newer local note.' });
  remote.saveNote({ pageUrl: page.pageUrl, title: page.title, uid: page.uid!, body: 'Older backed-up note.' });
  expect(local.importSnapshot(remote.exportSnapshot(), siteUrl)).toEqual({ readings: 0, listenings: 0, bookmarks: 0, notes: 0 });
  expect(local.getNote(page.pageUrl)?.body).toBe('Newer local note.');

  const malformed = remote.exportSnapshot();
  malformed.notes![0].body = '   ';
  const empty = new ProgressStore(new MemoryBackend());
  expect(() => empty.importSnapshot(malformed, siteUrl)).toThrow(ProgressStorageError);
  expect(() => empty.importSnapshot(remote.exportSnapshot(), 'https://example.org/')).toThrow(ProgressStorageError);
  expect(() => empty.saveNote({ pageUrl: page.pageUrl, title: page.title, uid: 'mn2', body: 'Wrong UID.' })).toThrow(ProgressStorageError);
  expect(() => empty.saveNote({ pageUrl: page.pageUrl, title: page.title, uid: page.uid!, body: ' '.repeat(4_001) })).toThrow(ProgressStorageError);
  expect(empty.listNotes()).toHaveLength(0);
  const corruptBackend = new MemoryBackend();
  corruptBackend.put('note', page.pageUrl, '{broken', 1);
  const corruptStore = new ProgressStore(corruptBackend);
  expect(() => corruptStore.getNote(page.pageUrl)).toThrow(ProgressStorageError);
  expect(() => corruptStore.saveNote({ pageUrl: page.pageUrl, title: page.title, uid: page.uid!, body: 'Replacement.' })).toThrow(ProgressStorageError);
  expect(corruptBackend.get('note', page.pageUrl)).toBe('{broken');
});

test('offline sutta notes persist and version-2 backups import them without breaking version-1 backups', () => {
  const source = new ProgressStore(new MemoryBackend(), () => 200);
  const page = reading();
  const note = source.saveNote({ pageUrl: `${page.pageUrl}?app=1#mn1:1.2`, title: page.title, uid: page.uid!, body: '  Reflect on generosity.  ' });
  expect(note).toEqual({ pageUrl: page.pageUrl, title: page.title, uid: page.uid, body: 'Reflect on generosity.', updatedAt: 200 });
  expect(source.getNote(page.pageUrl)).toEqual(note);
  expect(source.listNotes()).toEqual([note]);

  const snapshot = source.exportSnapshot();
  expect(snapshot.version).toBe(2);
  expect(snapshot.notes).toEqual([note]);
  const destination = new ProgressStore(new MemoryBackend());
  expect(destination.importSnapshot(snapshot, siteUrl)).toEqual({ readings: 0, listenings: 0, bookmarks: 0, notes: 1 });
  expect(destination.getNote(page.pageUrl)).toEqual(note);

  const legacy = { ...snapshot, version: 1 };
  delete legacy.notes;
  expect(destination.importSnapshot(legacy, siteUrl)).toEqual({ readings: 0, listenings: 0, bookmarks: 0, notes: 0 });
  expect(source.deleteNote(page.pageUrl)).toBe(true);
  expect(source.deleteNote(page.pageUrl)).toBe(false);
});

test('note backup rejects malformed and foreign-site notes and does not replace newer local notes', () => {
  const page = reading();
  const local = new ProgressStore(new MemoryBackend(), () => 300);
  const remote = new ProgressStore(new MemoryBackend(), () => 200);
  local.saveNote({ pageUrl: page.pageUrl, title: page.title, uid: page.uid!, body: 'New local note.' });
  remote.saveNote({ pageUrl: page.pageUrl, title: page.title, uid: page.uid!, body: 'Older note.' });
  expect(local.importSnapshot(remote.exportSnapshot(), siteUrl)).toEqual({ readings: 0, listenings: 0, bookmarks: 0, notes: 0 });
  expect(local.getNote(page.pageUrl)?.body).toBe('New local note.');

  const invalid = remote.exportSnapshot();
  invalid.notes![0].body = '   ';
  const empty = new ProgressStore(new MemoryBackend());
  expect(() => empty.importSnapshot(invalid, siteUrl)).toThrow(ProgressStorageError);
  expect(() => empty.importSnapshot(remote.exportSnapshot(), 'https://example.org/')).toThrow(ProgressStorageError);
  expect(() => empty.saveNote({ pageUrl: page.pageUrl, title: page.title, uid: page.uid!, body: ' '.repeat(4_001) })).toThrow(ProgressStorageError);
  expect(empty.listNotes()).toHaveLength(0);
});



test('malformed stored note shapes fail closed without replacing their original bytes', () => {
  const page = reading();
  const valid = { pageUrl: page.pageUrl, title: page.title, uid: 'mn1', body: 'A valid note.', updatedAt: 100 };
  const invalidRecords: unknown[] = [
    null, 'not a note', [], {},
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
    expect(() => store.getNote(page.pageUrl)).toThrow(ProgressStorageError);
    expect(backend.get('note', page.pageUrl)).toBe(raw);
  }
});

test('backup merge keeps newer local state, imports newer remote state, and remains idempotent', () => {
  const local = new ProgressStore(new MemoryBackend(), () => 300);
  const remote = new ProgressStore(new MemoryBackend(), () => 200);
  local.saveReading({ ...reading(), scrollRatio: 0.8 });
  remote.saveReading(reading());
  remote.saveReading(reading('mn2'));
  expect(local.importSnapshot(remote.exportSnapshot(), siteUrl)).toEqual({ readings: 1, listenings: 0, bookmarks: 0, notes: 0 });
  expect(local.getReading(reading().pageUrl)?.scrollRatio).toBe(0.8);
  expect(local.importSnapshot(remote.exportSnapshot(), siteUrl)).toEqual({ readings: 0, listenings: 0, bookmarks: 0, notes: 0 });
});

test('malformed, future-schema, and foreign-site backups fail before writes', () => {
  const remote = new ProgressStore(new MemoryBackend(), () => 100);
  remote.saveReading(reading());
  remote.saveReading(reading('mn2'));
  const store = new ProgressStore(new MemoryBackend());
  const malformed = remote.exportSnapshot();
  malformed.readings[1].scrollRatio = 2;
  expect(() => store.importSnapshot(malformed, siteUrl)).toThrow(ProgressStorageError);
  expect(store.listReadings()).toHaveLength(0);
  expect(() => store.importSnapshot({ ...remote.exportSnapshot(), version: 3 }, siteUrl)).toThrow(ProgressStorageError);
  expect(() => store.importSnapshot(remote.exportSnapshot(), 'https://example.org/')).toThrow(ProgressStorageError);
  expect(store.listReadings()).toHaveLength(0);
});

test('failed writes roll back the whole snapshot merge', () => {
  const remote = new ProgressStore(new MemoryBackend(), () => 100);
  remote.saveReading(reading());
  remote.saveReading(reading('mn2'));
  remote.saveNote({ pageUrl: reading('mn3').pageUrl, title: reading('mn3').title, uid: 'mn3', body: 'Atomic note.' });
  const backend = new MemoryBackend();
  backend.failKey = reading('mn3').pageUrl;
  const local = new ProgressStore(backend);
  expect(() => local.importSnapshot(remote.exportSnapshot(), siteUrl)).toThrow('Disk full');
  expect(local.listReadings()).toHaveLength(0);
  expect(local.listNotes()).toHaveLength(0);
});

test('corrupt preference JSON is explicit for auto-next and safely defaults language', () => {
  const backend = new MemoryBackend();
  const store = new ProgressStore(backend);
  backend.put('preference', 'app-language', '{broken', 1);
  expect(store.getAppLanguage()).toBeNull();
  backend.put('preference', 'auto-next', '"false"', 1);
  expect(() => store.getAutoNext()).toThrow(ProgressStorageError);
  backend.put('preference', 'auto-next', '{broken', 2);
  expect(() => store.getAutoNext()).toThrow(ProgressStorageError);
});

test('listening history validates every record before returning it', () => {
  const backend = new MemoryBackend();
  const store = new ProgressStore(backend);
  store.saveListening({ track: track(), position: 20, duration: 120, rate: 1, completed: false });
  expect(store.listListenings()).toHaveLength(1);
  backend.put('listening', trackKey(track()), '{broken', 1);
  expect(() => store.listListenings()).toThrow(ProgressStorageError);
});
