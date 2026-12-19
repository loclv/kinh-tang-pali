import {
  isNativeTrack,
  isReadingPosition,
  isTrustedPageUrl,
  normalizePageUrl,
  trackKey,
  type NativeTrack,
  type PageInfo,
  type ReadingPosition,
} from '../../../src/lib/native/protocol';
import type { AppLanguage } from './localization';
import { isDailyReminderTime, type DailyReminderTime } from './daily-reminder';

export type RecordKind = 'reading' | 'listening' | 'bookmark' | 'note' | 'preference';

/** The native adapter commits one record atomically; no asynchronous write queue
 * can race a newer position or be abandoned when the app enters the background. */
export interface ProgressBackend {
  get(kind: RecordKind, key: string): string | null;
  put(kind: RecordKind, key: string, value: string, updatedAt: number): void;
  delete(kind: RecordKind, key: string): void;
  list(kind: RecordKind, limit?: number): string[];
  transaction(run: () => void): void;
}

export interface SavedReading extends ReadingPosition { updatedAt: number }
const readingFields = ['pageUrl', 'title', 'uid', 'segmentId', 'segmentOffset', 'scrollRatio', 'mode', 'column', 'textSize'] as const;
export interface SavedListening {
  track: NativeTrack;
  position: number;
  duration: number;
  rate: number;
  completed: boolean;
  updatedAt: number;
}
export interface Bookmark {
  pageUrl: string;
  title: string;
  uid: string | null;
  position?: ReadingPosition;
  updatedAt: number;
}
export interface SuttaNote {
  pageUrl: string;
  title: string;
  uid: string;
  body: string;
  updatedAt: number;
}
export interface ProgressSnapshot {
  format: 'kinh-tang-pali-progress';
  version: 1 | 2;
  exportedAt: number;
  readings: SavedReading[];
  listenings: SavedListening[];
  bookmarks: Bookmark[];
  /** Added in version 2. Version 1 imports remain supported without notes. */
  notes?: SuttaNote[];
}

export class ProgressStorageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ProgressStorageError';
  }
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
function timestamp(value: unknown): value is number {
  return finite(value) && Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;
}
function isSavedReading(value: unknown): value is SavedReading {
  return isReadingPosition(value) && timestamp((value as SavedReading).updatedAt);
}
function isSavedListening(value: unknown): value is SavedListening {
  if (!value || typeof value !== 'object') return false;
  const item = value as SavedListening;
  return isNativeTrack(item.track) && finite(item.position) && item.position >= 0
    && finite(item.duration) && item.duration > 0 && item.position <= item.duration
    && Math.abs(item.duration - item.track.version.duration_seconds) < 0.001
    && finite(item.rate) && item.rate >= 0.5 && item.rate <= 2
    && typeof item.completed === 'boolean' && timestamp(item.updatedAt);
}
function isBookmark(value: unknown): value is Bookmark {
  if (!value || typeof value !== 'object') return false;
  const item = value as Bookmark;
  let pageUrl: URL;
  try { pageUrl = new URL(item.pageUrl); } catch { return false; }
  return ['http:', 'https:'].includes(pageUrl.protocol) && !pageUrl.username && !pageUrl.password
    && typeof item.title === 'string' && item.title.length > 0 && item.title.length <= 2_000
    && (item.uid === null || (typeof item.uid === 'string' && /^[a-z][a-z0-9.-]*$/.test(item.uid)))
    && timestamp(item.updatedAt) && (item.position === undefined || (isReadingPosition(item.position)
      && normalizePageUrl(item.position.pageUrl) === normalizePageUrl(item.pageUrl)));
}
function isSuttaNote(value: unknown): value is SuttaNote {
  if (!value || typeof value !== 'object') return false;
  const item = value as SuttaNote;
  let pageUrl: URL;
  try { pageUrl = new URL(item.pageUrl); } catch { return false; }
  const route = pageUrl.pathname.match(/\/sutta\/(?:dn|mn|sn|an|kn)\/([a-z][a-z0-9.-]*)\/?$/);
  return ['http:', 'https:'].includes(pageUrl.protocol) && !pageUrl.username && !pageUrl.password
    && typeof item.title === 'string' && item.title.length > 0 && item.title.length <= 2_000
    && typeof item.uid === 'string' && /^[a-z][a-z0-9.-]*$/.test(item.uid) && route?.[1] === item.uid
    && typeof item.body === 'string' && item.body.trim().length > 0 && item.body.length <= 4_000
    && timestamp(item.updatedAt);
}
function parse<T>(value: string, validate: (input: unknown) => input is T): T {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!validate(parsed)) throw new Error('Invalid progress record');
    return parsed;
  } catch (cause) {
    // Preserve the original record. Silently replacing it with an empty state
    // would turn a recoverable migration/corruption problem into lost progress.
    throw new ProgressStorageError('Không đọc được tiến độ đã lưu. Dữ liệu gốc vẫn được giữ lại.', { cause });
  }
}

export class ProgressStore {
  constructor(private backend: ProgressBackend, private now: () => number = Date.now) {}

  getAppLanguage(): AppLanguage | null {
    const value = this.backend.get('preference', 'app-language');
    if (value === null) return null;
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed === 'en' || parsed === 'vi' ? parsed : null;
    } catch {
      return null;
    }
  }

  setAppLanguage(language: AppLanguage): void {
    this.backend.put('preference', 'app-language', JSON.stringify(language), this.now());
  }

  getAutoNext(): boolean {
    const value = this.backend.get('preference', 'auto-next');
    if (value === null) return true;
    try {
      const parsed: unknown = JSON.parse(value);
      if (typeof parsed !== 'boolean') throw new Error('Invalid auto-next preference');
      return parsed;
    } catch (cause) {
      throw new ProgressStorageError('Không đọc được cài đặt tự chuyển bài. Dữ liệu gốc vẫn được giữ lại.', { cause });
    }
  }

  setAutoNext(enabled: boolean): void {
    this.backend.put('preference', 'auto-next', JSON.stringify(enabled), this.now());
  }

  /** Opaque local text records for modules that must never be backed up or exported (anonymous usage statistics).
   * Callers namespace their own keys; these records are not part of `exportSnapshot`. */
  getPreferenceText(key: string): string | null {
    return this.backend.get('preference', key);
  }

  setPreferenceText(key: string, value: string): void {
    this.backend.put('preference', key, value, this.now());
  }

  removePreferenceText(key: string): void {
    this.backend.delete('preference', key);
  }

  getDailyReminder(): DailyReminderTime | null {
    const value = this.backend.get('preference', 'daily-reminder');
    if (value === null) return null;
    try {
      const parsed: unknown = JSON.parse(value);
      if (!isDailyReminderTime(parsed)) throw new Error('Invalid daily reminder preference');
      return parsed;
    } catch (cause) {
      throw new ProgressStorageError('Không đọc được giờ nhắc. Dữ liệu gốc vẫn được giữ lại.', { cause });
    }
  }

  setDailyReminder(time: DailyReminderTime | null): void {
    if (time === null) {
      this.backend.delete('preference', 'daily-reminder');
      return;
    }
    if (!isDailyReminderTime(time)) throw new ProgressStorageError('Giờ nhắc hằng ngày không hợp lệ.');
    this.backend.put('preference', 'daily-reminder', JSON.stringify(time), this.now());
  }

  private key(pageUrl: string) {
    try { return normalizePageUrl(pageUrl); }
    catch (cause) { throw new ProgressStorageError('Địa chỉ bài đọc không hợp lệ.', { cause }); }
  }

  getReading(pageUrl: string): SavedReading | null {
    const value = this.backend.get('reading', this.key(pageUrl));
    return value === null ? null : parse(value, isSavedReading);
  }

  saveReading(position: ReadingPosition): SavedReading {
    if (!isReadingPosition(position)) throw new ProgressStorageError('Vị trí bài đọc không hợp lệ.');
    const normalized = { ...position, pageUrl: this.key(position.pageUrl) };
    // Capturing an unchanged retained reader is not new reading activity. In
    // particular it must not give old progress a newer timestamp than a backup.
    // Reading the old value also refuses to overwrite a corrupt record.
    const previous = this.getReading(normalized.pageUrl);
    if (previous && readingFields.every(field => previous[field] === normalized[field])) return previous;
    const value: SavedReading = { ...normalized, updatedAt: this.now() };
    this.backend.put('reading', value.pageUrl, JSON.stringify(value), value.updatedAt);
    return value;
  }

  listReadings(limit = 100): SavedReading[] {
    return this.backend.list('reading', limit).map(value => parse(value, isSavedReading));
  }

  getListening(track: NativeTrack): SavedListening | null {
    const value = this.backend.get('listening', trackKey(track));
    return value === null ? null : parse(value, isSavedListening);
  }

  /** A deferred write keeps the time of the listening activity, not the time of
   * the retry. Never replace a newer backup/local record or unreadable data. */
  saveListening(listening: Omit<SavedListening, 'updatedAt'>, activityAt = this.now()): SavedListening {
    const value = { ...listening, updatedAt: activityAt };
    if (!isSavedListening(value)) throw new ProgressStorageError('Vị trí nghe không hợp lệ.');
    const previous = this.getListening(value.track);
    if (previous && previous.updatedAt > value.updatedAt) return previous;
    this.backend.put('listening', trackKey(value.track), JSON.stringify(value), value.updatedAt);
    return value;
  }

  listListenings(limit = 100): SavedListening[] {
    return this.backend.list('listening', limit).map(value => parse(value, isSavedListening));
  }

  isBookmarked(pageUrl: string): boolean {
    return this.backend.get('bookmark', this.key(pageUrl)) !== null;
  }

  toggleBookmark(page: PageInfo | ReadingPosition): boolean {
    const pageUrl = this.key('pageUrl' in page ? page.pageUrl : page.url);
    if (this.isBookmarked(pageUrl)) {
      this.backend.delete('bookmark', pageUrl);
      return false;
    }
    const value: Bookmark = {
      pageUrl, title: page.title, uid: page.uid, updatedAt: this.now(),
      ...('pageUrl' in page ? { position: page } : {}),
    };
    if (!isBookmark(value)) throw new ProgressStorageError('Không lưu được dấu trang này.');
    this.backend.put('bookmark', pageUrl, JSON.stringify(value), value.updatedAt);
    return true;
  }

  getBookmarks(): Bookmark[] {
    return this.backend.list('bookmark').map(value => parse(value, isBookmark));
  }

  getNote(pageUrl: string): SuttaNote | null {
    const value = this.backend.get('note', this.key(pageUrl));
    return value === null ? null : parse(value, isSuttaNote);
  }

  saveNote(note: Omit<SuttaNote, 'updatedAt'>): SuttaNote {
    const pageUrl = this.key(note.pageUrl);
    // Refuse to overwrite unreadable note data; like reading progress, it must
    // remain available for recovery instead of being silently replaced.
    this.getNote(pageUrl);
    const value = { ...note, pageUrl, body: note.body.trim(), updatedAt: this.now() };
    if (!isSuttaNote(value)) throw new ProgressStorageError('Ghi chú không hợp lệ.');
    this.backend.put('note', value.pageUrl, JSON.stringify(value), value.updatedAt);
    return value;
  }

  deleteNote(pageUrl: string): boolean {
    const key = this.key(pageUrl);
    if (this.backend.get('note', key) === null) return false;
    this.backend.delete('note', key);
    return true;
  }

  listNotes(limit = 100): SuttaNote[] {
    return this.backend.list('note', limit).map(value => parse(value, isSuttaNote));
  }

  exportSnapshot(): ProgressSnapshot {
    return {
      format: 'kinh-tang-pali-progress', version: 2, exportedAt: this.now(),
      readings: this.backend.list('reading').map(value => parse(value, isSavedReading)),
      listenings: this.backend.list('listening').map(value => parse(value, isSavedListening)),
      bookmarks: this.getBookmarks(),
      notes: this.backend.list('note').map(value => parse(value, isSuttaNote)),
    };
  }

  /** Validate the complete file first, then merge only newer records in one
   * transaction. A malformed backup or failed write cannot partially import. */
  importSnapshot(raw: unknown, siteUrl: string): { readings: number; listenings: number; bookmarks: number; notes: number } {
    const invalid = () => new ProgressStorageError('Bản sao lưu không hợp lệ hoặc thuộc phiên bản ứng dụng khác. Dữ liệu hiện tại được giữ nguyên.');
    if (!raw || typeof raw !== 'object') throw invalid();
    const input = raw as ProgressSnapshot;
    const notes = input.version === 2 ? input.notes : [];
    if (input.format !== 'kinh-tang-pali-progress' || ![1, 2].includes(input.version) || !timestamp(input.exportedAt)
      || !Array.isArray(input.readings) || !Array.isArray(input.listenings) || !Array.isArray(input.bookmarks)
      || !Array.isArray(notes) || (input.version === 1 && input.notes !== undefined)
      || input.readings.length + input.listenings.length + input.bookmarks.length + notes.length > 100_000
      || !input.readings.every(item => isSavedReading(item) && isReadingPosition(item, siteUrl))
      || !input.listenings.every(item => isSavedListening(item) && isNativeTrack(item.track, siteUrl))
      || !input.bookmarks.every(item => isBookmark(item) && isTrustedPageUrl(item.pageUrl, siteUrl)
        && (!item.position || isReadingPosition(item.position, siteUrl)))
      || !notes.every(item => isSuttaNote(item) && isTrustedPageUrl(item.pageUrl, siteUrl))) throw invalid();

    const counts = { readings: 0, listenings: 0, bookmarks: 0, notes: 0 };
    this.backend.transaction(() => {
      const merge = <T extends { updatedAt: number }>(
        kind: RecordKind, key: string, item: T, validate: (value: unknown) => value is T,
      ) => {
        const stored = this.backend.get(kind, key);
        if (stored !== null && parse(stored, validate).updatedAt >= item.updatedAt) return false;
        this.backend.put(kind, key, JSON.stringify(item), item.updatedAt);
        return true;
      };
      for (const item of input.readings) {
        const key = this.key(item.pageUrl);
        if (merge('reading', key, { ...item, pageUrl: key }, isSavedReading)) counts.readings++;
      }
      for (const item of input.listenings) {
        if (merge('listening', trackKey(item.track), item, isSavedListening)) counts.listenings++;
      }
      for (const item of input.bookmarks) {
        const key = this.key(item.pageUrl);
        if (merge('bookmark', key, { ...item, pageUrl: key }, isBookmark)) counts.bookmarks++;
      }
      for (const item of notes) {
        const key = this.key(item.pageUrl);
        if (merge('note', key, { ...item, pageUrl: key }, isSuttaNote)) counts.notes++;
      }
    });
    return counts;
  }
}
