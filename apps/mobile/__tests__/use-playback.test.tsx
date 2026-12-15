import { act, renderHook, waitFor } from '@testing-library/react-native';
import { createAudioPlayer, createAudioPlaylist, setAudioModeAsync } from 'expo-audio';
import { usePlayback } from '../src/usePlayback';

jest.mock('expo-audio', () => ({
  createAudioPlayer: jest.fn(),
  createAudioPlaylist: jest.fn(),
  setAudioModeAsync: jest.fn(async () => {}),
}));

const track = {
  uid: 'mn1', title: 'The Root of All Things',
  pageUrl: 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/',
  version: {
    id: 'original', label: 'Vietnamese 2026', description: 'Sutta', kind: 'sutta',
    url: 'https://audio.example.org/mn1.mp3', duration_seconds: 120,
    scripture_start_seconds: 0, start_seconds: 10, review_status: 'approved',
  },
};

function makeStore(autoNext = true) {
  return {
    getAutoNext: jest.fn(() => autoNext),
    setAutoNext: jest.fn(),
    getListening: jest.fn(() => null),
    saveListening: jest.fn(),
  };
}

function singlePlayer() {
  const listeners = new Map<string, (status: unknown) => void>();
  const player: any = {
    isLoaded: true, currentTime: 0, duration: 120, playing: false, isBuffering: false, playbackRate: 1,
    play: jest.fn(() => {
      player.playing = true;
      listeners.get('playbackStatusUpdate')?.({
        isLoaded: true, currentTime: player.currentTime, duration: 120,
        playing: true, isBuffering: false, didJustFinish: false, error: null,
      });
    }),
    pause: jest.fn(() => { player.playing = false; }),
    seekTo: jest.fn(async (seconds: number) => { player.currentTime = seconds; }),
    setPlaybackRate: jest.fn((rate: number) => { player.playbackRate = rate; }),
    setActiveForLockScreen: jest.fn(),
    addListener: jest.fn((event: string, listener: (status: unknown) => void) => {
      listeners.set(event, listener);
      return { remove: jest.fn(() => listeners.delete(event)) };
    }),
    release: jest.fn(),
  };
  return { player, listeners };
}

test('hydration restores the auto-next preference without starting audio', async () => {
  const store = makeStore(false);
  const hook = await renderHook(() => usePlayback(store as never));
  expect(hook.result.current.track).toBeNull();
  expect(hook.result.current.status.autoNext).toBe(false);
  expect(createAudioPlayer).not.toHaveBeenCalled();
  expect(createAudioPlaylist).not.toHaveBeenCalled();
  expect(setAudioModeAsync).not.toHaveBeenCalled();

  await act(async () => { hook.result.current.setAutoNext(true); });
  expect(store.setAutoNext).toHaveBeenCalledWith(true);
  expect(hook.result.current.status.autoNext).toBe(true);
  await hook.unmount();
});

test('single-track playback enables background audio and maps native playback events', async () => {
  const store = makeStore();
  const native = singlePlayer();
  (createAudioPlayer as jest.Mock).mockReturnValue(native.player);
  const hook = await renderHook(() => usePlayback(store as never));
  await act(async () => { hook.result.current.playTrack(track as never); });

  await waitFor(() => expect(native.player.play).toHaveBeenCalledTimes(1));
  expect(setAudioModeAsync).toHaveBeenCalledWith({
    playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix',
  });
  expect(createAudioPlayer).toHaveBeenCalledWith({ uri: track.version.url }, {
    updateInterval: 500, keepAudioSessionActive: true,
  });
  expect(hook.result.current.status.playing).toBe(true);
  expect(native.player.setActiveForLockScreen).toHaveBeenCalledWith(true,
    expect.objectContaining({ title: track.title, artist: 'Vietnamese 2026' }),
    { showSeekBackward: true, showSeekForward: true });

  await act(async () => { hook.result.current.setRate(1.25); });
  expect(native.player.setPlaybackRate).toHaveBeenCalledWith(1.25);
  await hook.unmount();
  expect(native.player.release).toHaveBeenCalled();
});

test('multipart playback uses the native playlist and refreshes lock-screen part metadata', async () => {
  const store = makeStore();
  const listeners = new Map<string, (status: unknown) => void>();
  const playlist: any = {
    currentIndex: 0, currentTime: 0, isLoaded: true, playing: false, isBuffering: false, playbackRate: 1,
    play: jest.fn(() => {
      playlist.playing = true;
      listeners.get('playlistStatusUpdate')?.({ currentIndex: 0, currentTime: 10, isLoaded: true,
        playing: true, isBuffering: false, didJustFinish: false, error: null });
    }),
    pause: jest.fn(), seekTo: jest.fn(async (seconds: number) => { playlist.currentTime = seconds; }),
    setActiveForLockScreen: jest.fn(), updateLockScreenMetadata: jest.fn(),
    addListener: jest.fn((event: string, listener: (status: unknown) => void) => {
      listeners.set(event, listener); return { remove: jest.fn(() => listeners.delete(event)) };
    }),
    release: jest.fn(),
  };
  (createAudioPlaylist as jest.Mock).mockReturnValue(playlist);
  const multipart = {
    ...track,
    version: {
      ...track.version, duration_seconds: 30, url: 'https://audio.example.org/part-1.mp3', start_seconds: 0,
      parts: [
        { url: 'https://audio.example.org/part-1.mp3', duration_seconds: 10 },
        { url: 'https://audio.example.org/part-2.mp3', duration_seconds: 20 },
      ],
    },
  };
  const hook = await renderHook(() => usePlayback(store as never));
  await act(async () => { hook.result.current.playTrack(multipart as never); });
  await waitFor(() => expect(playlist.play).toHaveBeenCalledTimes(1));
  expect(createAudioPlaylist).toHaveBeenCalledWith({
    sources: [
      { uri: 'https://audio.example.org/part-1.mp3' },
      { uri: 'https://audio.example.org/part-2.mp3' },
    ], updateInterval: 500, loop: 'none',
  });
  expect(playlist.setActiveForLockScreen).toHaveBeenCalledWith(true,
    expect.objectContaining({ artist: 'Vietnamese 2026 · Part 1/2' }), expect.any(Object));
  listeners.get('trackChanged')?.(undefined);
  expect(playlist.updateLockScreenMetadata).toHaveBeenCalledWith(
    expect.objectContaining({ artist: 'Vietnamese 2026 · Part 1/2' }),
  );
  await hook.unmount();
  expect(playlist.release).toHaveBeenCalled();
});

test('native end-of-track event advances the queued sutta while background audio mode stays enabled', async () => {
  const store = makeStore(true);
  const first = singlePlayer();
  const second = singlePlayer();
  const players = [first, second];
  (createAudioPlayer as jest.Mock).mockImplementation(() => players.shift()!.player);
  const nextTrack = {
    ...track,
    uid: 'mn2', title: 'All the Defilements',
    pageUrl: 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn2/',
    version: { ...track.version, url: 'https://audio.example.org/mn2.mp3' },
  };
  const hook = await renderHook(() => usePlayback(store as never));
  await act(async () => { hook.result.current.playTrack(track as never, undefined, [nextTrack as never]); });
  await waitFor(() => expect(first.player.play).toHaveBeenCalledTimes(1));

  await act(async () => {
    first.listeners.get('playbackStatusUpdate')?.({
      isLoaded: true, currentTime: 120, duration: 120, playing: false,
      isBuffering: false, didJustFinish: true, error: null,
    });
  });
  await waitFor(() => expect(second.player.play).toHaveBeenCalledTimes(1));
  expect(createAudioPlayer).toHaveBeenCalledTimes(2);
  expect(createAudioPlayer).toHaveBeenLastCalledWith({ uri: nextTrack.version.url }, {
    updateInterval: 500, keepAudioSessionActive: true,
  });
  expect(hook.result.current.track?.uid).toBe('mn2');
  expect(hook.result.current.status.playing).toBe(true);
  expect(setAudioModeAsync).toHaveBeenCalledTimes(1);
  await hook.unmount();
});

test.each([
  ['Vietnamese 2026', 'Pāli Canon'],
  ['English translation', 'Pāli Canon'],
  ['Explanation for children', 'Pāli Canon'],
  ['Explanation for adults', 'Pāli Canon'],
  ['Explanation for older adults', 'Pāli Canon'],
  ['Other recording', 'Kinh Tạng Pāli Việt'],
])('lock-screen metadata localizes the %s recording', async (label, albumTitle) => {
  const store = makeStore();
  const native = singlePlayer();
  (createAudioPlayer as jest.Mock).mockReset().mockReturnValue(native.player);
  (createAudioPlaylist as jest.Mock).mockReset();
  (setAudioModeAsync as jest.Mock).mockReset().mockResolvedValue(undefined);
  const version = { ...track.version, label };
  const hook = await renderHook(() => usePlayback(store as never));
  await act(async () => { hook.result.current.playTrack({ ...track, version } as never); });
  await waitFor(() => expect(native.player.play).toHaveBeenCalledTimes(1));
  expect(native.player.setActiveForLockScreen).toHaveBeenCalledWith(true,
    expect.objectContaining({ artist: label, albumTitle }), expect.any(Object));
  await hook.unmount();
});
