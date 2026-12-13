import { isTrustedPageUrl, parseAudioManifest, type NativeTrack } from '../../../src/lib/native/protocol';
import { parsePlaylist } from '../../../src/lib/audio/playlist';
import type { OfflineAudioTrack } from './offline-database-core';

type CollectionCode = 'dn' | 'mn' | 'sn' | 'an' | 'kn';
interface AudioRoute { collection: CollectionCode; uid: string }
export interface CurrentAudioPlaylist {
  track: NativeTrack;
  previous: NativeTrack[];
  next: NativeTrack[];
}

/** Use the app's bundled playlist metadata when the live neighboring-track list
 * cannot be refreshed. The current recording still has to pass the live
 * per-sutta metadata check before this fallback may be used. */
export function cachedAudioPlaylist(
  saved: NativeTrack, current: NativeTrack, playlist: OfflineAudioTrack[], siteUrl: string,
): CurrentAudioPlaylist {
  const route = routeFor(saved, siteUrl);
  const activeIndex = playlist.findIndex(item => item.uid === route.uid);
  if (current.uid !== route.uid || current.version.id !== saved.version.id || activeIndex < 0) {
    throw new Error('Danh sách audio ngoại tuyến không khớp bản nghe hiện hành.');
  }
  const toNative = (item: OfflineAudioTrack): NativeTrack | null => {
    const version = item.versions.find(candidate => candidate.id === current.version.id);
    if (!version) return null;
    return {
      uid: item.uid,
      title: item.title,
      pageUrl: new URL(`sutta/${route.collection}/${item.uid}/`, siteUrl).href,
      version,
    };
  };
  const previous: NativeTrack[] = [];
  for (let cursor = activeIndex - 1; cursor >= 0; cursor--) {
    const item = toNative(playlist[cursor]);
    if (!item) break;
    previous.unshift(item);
  }
  const next: NativeTrack[] = [];
  for (let cursor = activeIndex + 1; cursor < playlist.length; cursor++) {
    const item = toNative(playlist[cursor]);
    if (!item) break;
    next.push(item);
  }
  return { track: current, previous, next };
}

function routeFor(saved: NativeTrack, siteUrl: string): AudioRoute {
  if (!isTrustedPageUrl(saved.pageUrl, siteUrl)) throw new Error('Bài nghe thuộc một thư viện khác.');
  const match = new URL(saved.pageUrl).pathname.match(/\/sutta\/(mn|dn|sn|an|kn)\/([a-z][a-z0-9.-]*)\/$/);
  if (!match || match[2] !== saved.uid) throw new Error('Không xác định được bài nghe. Hãy mở lại bài trong thư viện.');
  return { collection: match[1] as CollectionCode, uid: match[2] };
}

export function audioCollectionFor(saved: NativeTrack, siteUrl: string): CollectionCode {
  return routeFor(saved, siteUrl).collection;
}

function abortError(): Error {
  const error = new Error('Đã hủy mở bản audio.');
  error.name = 'AbortError';
  return error;
}

/** Bound metadata latency even when a platform fetch implementation ignores abort. */
async function fetchWithDeadline(
  fetcher: typeof fetch,
  url: string,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<Response> {
  if (signal?.aborted) throw abortError();
  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let removeAbort = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    if (!signal) return;
    const onAbort = () => {
      controller.abort();
      reject(abortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    removeAbort = () => signal.removeEventListener('abort', onAbort);
  });
  const timedOut = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      controller.abort();
      const error = new Error('Audio metadata request timed out.');
      error.name = 'TimeoutError';
      reject(error);
    }, Math.max(1, timeoutMs));
  });
  try {
    const response = await Promise.race([
      fetcher(url, { signal: controller.signal, cache: 'no-cache' }),
      timedOut,
      cancelled,
    ]);
    if (signal?.aborted) throw abortError();
    return response;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    removeAbort();
  }
}

/** Resolve a saved listening record against today's website before resuming.
 * Bookmarks/progress persist locally; cached editorial metadata is not authority. */
export async function currentAudioTrack(
  saved: NativeTrack, siteUrl: string, fetcher: typeof fetch = fetch, signal?: AbortSignal, timeoutMs = 15_000,
): Promise<NativeTrack> {
  const route = routeFor(saved, siteUrl);
  const checkAborted = () => {
    if (signal?.aborted) throw abortError();
  };
  checkAborted();
  const endpoint = new URL(`app/audio/${route.collection}/${saved.uid}.json`, siteUrl);
  const response = await fetchWithDeadline(fetcher, endpoint.href, signal, timeoutMs);
  checkAborted();
  if (!response.ok) throw new Error('Bản audio hiện chưa có trên website. Hãy mở lại bài trong thư viện.');
  const json: unknown = await response.json();
  checkAborted();
  const tracks = parseAudioManifest(json, siteUrl, saved.uid);
  if (!tracks) throw new Error('Thông tin audio không hợp lệ.');
  const track = tracks.find(item => item.version.id === saved.version.id);
  if (!track) throw new Error('Bản audio đã chọn không còn được phát hành. Hãy chọn lại bản nghe trong thư viện.');
  return track;
}

/** Refresh the selected recording and its neighbors from one current playlist. */
export async function currentAudioPlaylist(
  saved: NativeTrack, siteUrl: string, fetcher: typeof fetch = fetch, signal?: AbortSignal, timeoutMs = 8_000,
): Promise<CurrentAudioPlaylist> {
  const route = routeFor(saved, siteUrl);
  const checkAborted = () => {
    if (signal?.aborted) throw abortError();
  };
  checkAborted();
  const endpoint = new URL(`audio-playlists/${route.collection}/all.json`, siteUrl);
  const response = await fetchWithDeadline(fetcher, endpoint.href, signal, timeoutMs);
  checkAborted();
  if (!response.ok) throw new Error('Danh sách audio hiện chưa có trên website.');
  const json: unknown = await response.json();
  checkAborted();
  const count = Array.isArray(json) ? json.length : 0;
  const playlist = parsePlaylist(json, count);
  const index = playlist.findIndex(item => item.uid === route.uid);
  if (index < 0) throw new Error('Bài nghe không còn trong danh sách hiện hành.');

  const asNativeTrack = (item: (typeof playlist)[number]): NativeTrack | null => {
    const version = item.versions.find(candidate => candidate.id === saved.version.id);
    return version ? {
      uid: item.uid, title: item.title,
      pageUrl: new URL(`sutta/${route.collection}/${item.uid}/`, siteUrl).href,
      version,
    } : null;
  };
  const track = asNativeTrack(playlist[index]);
  if (!track) throw new Error('Bản audio đã chọn không còn được phát hành. Hãy chọn lại bản nghe trong thư viện.');

  const previous: NativeTrack[] = [];
  for (let cursor = index - 1; cursor >= 0; cursor--) {
    const item = asNativeTrack(playlist[cursor]);
    if (!item) break;
    previous.unshift(item);
  }
  const next: NativeTrack[] = [];
  for (let cursor = index + 1; cursor < playlist.length; cursor++) {
    const item = asNativeTrack(playlist[cursor]);
    if (!item) break;
    next.push(item);
  }
  return { track, previous, next };
}
