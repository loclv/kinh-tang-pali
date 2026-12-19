import { openDatabaseSync } from 'expo-sqlite';
import { openProgressStore, ProgressStorageError } from '../src/storage';

jest.mock('expo-sqlite', () => ({ openDatabaseSync: jest.fn() }));

function database(version: number | null) {
  const records = new Map<string, { value: string; updatedAt: number }>();
  let userVersion = version;
  return {
    execSync: jest.fn((sql: string) => {
      if (sql.includes('PRAGMA user_version = 1')) userVersion = 1;
    }),
    getFirstSync: jest.fn((sql: string, kind?: string, key?: string) => {
      if (sql.includes('PRAGMA user_version')) return { user_version: userVersion };
      return records.get(`${kind}:${key}`) ?? null;
    }),
    getAllSync: jest.fn((sql: string, kind: string, limit: number) => {
      const values = [...records.entries()].filter(([key]) => key.startsWith(`${kind}:`))
        .sort((a, b) => b[1].updatedAt - a[1].updatedAt).map(([, value]) => ({ value: value.value }));
      return limit < 0 ? values : values.slice(0, limit);
    }),
    runSync: jest.fn((sql: string, kind: string, key: string, value?: string, updatedAt?: number) => {
      if (sql.startsWith('DELETE')) records.delete(`${kind}:${key}`);
      else records.set(`${kind}:${key}`, { value: value!, updatedAt: updatedAt! });
    }),
    withTransactionSync: jest.fn((run: () => void) => run()),
  };
}

beforeEach(() => (openDatabaseSync as jest.Mock).mockReset());

test('new local progress database migrates once and persists language and auto-next', () => {
  const db = database(0);
  (openDatabaseSync as jest.Mock).mockReturnValue(db);
  const store = openProgressStore();
  expect(db.execSync).toHaveBeenCalledWith(expect.stringContaining('journal_mode = WAL'));
  expect(db.withTransactionSync).toHaveBeenCalledTimes(1);
  expect(db.execSync).toHaveBeenCalledWith(expect.stringContaining('CREATE TABLE IF NOT EXISTS progress'));

  store.setAppLanguage('vi');
  store.setAutoNext(false);
  expect(store.getAppLanguage()).toBe('vi');
  expect(store.getAutoNext()).toBe(false);
  const note = store.saveNote({ pageUrl: 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/',
    title: 'Kinh mn1', uid: 'mn1', body: 'Suy ngẫm về lòng rộng lượng.' });
  expect(store.getNote(note.pageUrl)).toEqual(note);
  expect(store.listNotes()).toEqual([note]);

  const reopened = openProgressStore();
  expect(db.withTransactionSync).toHaveBeenCalledTimes(1);
  expect(reopened.getNote(note.pageUrl)).toEqual(note);
  expect(reopened.listNotes()).toEqual([note]);
});

test('existing schema skips migration and database adapter supports listing and deletion', () => {
  const db = database(1);
  (openDatabaseSync as jest.Mock).mockReturnValue(db);
  const store = openProgressStore();
  expect(db.withTransactionSync).not.toHaveBeenCalled();
  store.setAppLanguage('en');
  store.setAutoNext(true);
  expect(store.getAppLanguage()).toBe('en');
  expect(store.getAutoNext()).toBe(true);
  expect(store.listReadings()).toEqual([]);
  const bookmark = { url: 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/', title: 'MN 1', uid: 'mn1' };
  expect(store.toggleBookmark(bookmark)).toBe(true);
  expect(store.getBookmarks()).toHaveLength(1);
  expect(store.toggleBookmark(bookmark)).toBe(false);
  expect(store.getBookmarks()).toEqual([]);
  expect(db.runSync).toHaveBeenCalledWith(expect.stringContaining('DELETE'), 'bookmark', expect.any(String));
});

test('missing SQLite user version uses the initial schema and backup imports use one transaction', () => {
  const db = database(null);
  (openDatabaseSync as jest.Mock).mockReturnValue(db);
  const store = openProgressStore();
  expect(db.withTransactionSync).toHaveBeenCalledTimes(1);
  store.importSnapshot(store.exportSnapshot(), 'https://streamentry.github.io/kinh-tang-pali/');
  expect(db.withTransactionSync).toHaveBeenCalledTimes(2);
});

test('newer schema and SQLite open failures become visible storage errors', () => {
  const db = database(2);
  (openDatabaseSync as jest.Mock).mockReturnValueOnce(db);
  expect(() => openProgressStore()).toThrow(ProgressStorageError);
  expect(db.withTransactionSync).not.toHaveBeenCalled();

  (openDatabaseSync as jest.Mock).mockImplementationOnce(() => { throw new Error('disk failure'); });
  expect(() => openProgressStore()).toThrow(ProgressStorageError);
});

test('missing SQLite user-version defaults to the initial schema and backup import is transactional', () => {
  const db = database(null);
  (openDatabaseSync as jest.Mock).mockReturnValue(db);
  const store = openProgressStore();
  expect(db.withTransactionSync).toHaveBeenCalledTimes(1);
  const snapshot = store.exportSnapshot();
  store.importSnapshot(snapshot, 'https://streamentry.github.io/kinh-tang-pali/');
  expect(db.withTransactionSync).toHaveBeenCalledTimes(2);
});
