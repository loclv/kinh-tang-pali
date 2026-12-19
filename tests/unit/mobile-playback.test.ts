import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { PlaybackController, type PlayerEvent, type PlayerPort } from '../../apps/mobile/src/playback-core';
import { ProgressStore } from '../../apps/mobile/src/storage-core';
import { playlistEvent } from '../../apps/mobile/src/playlist-clock';
import type { AudioPart } from '../../src/lib/audio/types';
import { trackKey, type NativeTrack } from '../../src/lib/native/protocol';
import { MemoryBackend, track } from '../helpers/mobile';

class FakePlayer implements PlayerPort {
  state: PlayerEvent = { isLoaded: false, currentTime: 0, playing: false, isBuffering: false, didJustFinish: false };
  callback: ((event: PlayerEvent) => void) | null = null;
  lateCallback: ((event: PlayerEvent) => void) | null = null;
  playCalls = 0;
  seekCalls: number[] = [];
  rateCalls: number[] = [];
  disposed = false;
  deferSeek = false;
  staleSeekStatus = false;
  throwPlay = false;
  throwPause = false;
  throwRate = false;
  throwLockScreen = false;
  throwSeek = false;
  throwStatus = false;
  throwDispose = false;
  finishSeek: (() => void) | null = null;
  emit(patch: Partial<PlayerEvent>) { this.state = { ...this.state, ...patch }; this.callback?.(this.state); }
  play() { if (this.throwPlay) throw new Error('Native play failed'); this.playCalls++; this.emit({ playing: true }); }
  pause() { if (this.throwPause) throw new Error('Native pause failed'); this.emit({ playing: false }); }
  seekTo(seconds: number) {
    if (this.throwSeek) throw new Error('Native seek failed');
    this.seekCalls.push(seconds);
    if (this.deferSeek) return new Promise<void>(resolve => {
      this.finishSeek = () => { this.state.currentTime = seconds; resolve(); };
    });
    if (!this.staleSeekStatus) this.state.currentTime = seconds;
    return Promise.resolve();
  }
  setRate(rate: number) { if (this.throwRate) throw new Error('Native rate failed'); this.rateCalls.push(rate); }
  setLockScreen() { if (this.throwLockScreen) throw new Error('Lock screen failed'); }
  subscribe(callback: (event: PlayerEvent) => void) {
    this.callback = callback; this.lateCallback = callback;
    return () => { this.callback = null; };
  }
  getStatus() { if (this.throwStatus) throw new Error('Native status failed'); return this.state; }
  dispose() { if (this.throwDispose) throw new Error('Native dispose failed'); this.disposed = true; }
}
function harness(nativeMultipart = false, now: () => number = Date.now, storeOverride?: ProgressStore) {
  const backend = new MemoryBackend();
  const store = storeOverride ?? new ProgressStore(backend, now);
  const players: FakePlayer[] = [];
  const urls: string[] = [];
  const queues: (AudioPart[] | undefined)[] = [];
  const controller = new PlaybackController(store, {
    supportsNativeMultipart: nativeMultipart,
    prepare: async () => {},
    createPlayer(url, parts) { urls.push(url); queues.push(parts); const player = new FakePlayer(); players.push(player); return player; },
  }, now);
  return { store, backend, players, urls, queues, controller };
}

class ThrowingReadStore extends ProgressStore {
  constructor(private failingUid: string) { super(new MemoryBackend()); }
  override getListening(item: NativeTrack) {
    if (item.uid === this.failingUid) throw new Error('Listening storage unavailable');
    return super.getListening(item);
  }
}

test('idle playback commands and invalid rates are harmless', t => {
  const idle = new PlaybackController(null, { prepare: async () => {}, createPlayer: () => new FakePlayer() });
  t.after(idle.dispose);
  assert.equal(idle.getSnapshot().status.autoNext, true);
  idle.pause();
  idle.toggle();
  idle.seek(Number.NaN);
  idle.setRate(Number.NaN);
  idle.setRate(0.49);
  idle.setRate(2.01);
  idle.stopAfterCurrent();
  assert.equal(idle.nextTrack(), false);
  assert.equal(idle.previousTrack(), false);
  assert.equal(idle.getSnapshot().track, null);
  assert.equal(idle.getSnapshot().status.rate, 1);
});

test('native playlist clocks normalize nonfinite times and error shapes', () => {
  const parts: AudioPart[] = [
    { url: 'https://audio.example.org/part-1.mp3', duration_seconds: 10 },
    { url: 'https://audio.example.org/part-2.mp3', duration_seconds: 20 },
  ];
  const sample = { currentIndex: 0, currentTime: Number.NaN, isLoaded: true, playing: false,
    isBuffering: false, didJustFinish: false };
  assert.deepEqual(playlistEvent(parts, { ...sample, error: 'offline' }), {
    currentTime: 0, duration: 30, isLoaded: true, playing: false, isBuffering: false, didJustFinish: false, error: 'offline',
  });
  assert.equal(playlistEvent(parts, { ...sample, error: { message: 502 } }).error, '502');
  assert.equal(playlistEvent(parts, { ...sample, error: { code: 502 } }).error, null);
  assert.equal(playlistEvent(parts, { ...sample, error: 502 }).error, null);
  assert.equal(playlistEvent(parts, { ...sample, currentIndex: 9, currentTime: 1 }).currentTime, 11);
  assert.deepEqual(playlistEvent(parts, { ...sample, currentIndex: 1, currentTime: 3, playing: true,
    isBuffering: true, didJustFinish: true }), {
    currentTime: 30, duration: 30, isLoaded: true, playing: false, isBuffering: false, didJustFinish: true, error: null,
  });
  assert.equal(playlistEvent([], { ...sample, currentIndex: 0, currentTime: 1 }).currentTime, 0);
});

test('invalid playback inputs and unreadable saved progress fail closed', t => {
  const invalid = harness(); t.after(invalid.controller.dispose);
  invalid.controller.playTrack({} as NativeTrack);
  assert.match(invalid.controller.getSnapshot().status.error ?? '', /không hợp lệ/);
  invalid.controller.playTrack(track(), Number.NaN);
  assert.match(invalid.controller.getSnapshot().status.error ?? '', /Vị trí phát không hợp lệ/);

  const store = new ThrowingReadStore('mn1');
  const unreadable = harness(false, Date.now, store); t.after(unreadable.controller.dispose);
  unreadable.controller.playTrack(track('mn1'));
  assert.equal(unreadable.players.length, 0);
  assert.match(unreadable.controller.getSnapshot().status.error ?? '', /vị trí nghe đã lưu/);
});

test('corrupt and unwritable auto-next preferences remain explicit and recoverable', t => {
  const corruptBackend = new MemoryBackend();
  corruptBackend.put('preference', 'auto-next', '{broken', 1);
  const corruptController = new PlaybackController(new ProgressStore(corruptBackend), {
    prepare: async () => {}, createPlayer: () => new FakePlayer(),
  });
  t.after(corruptController.dispose);
  assert.equal(corruptController.getSnapshot().status.autoNext, true);
  assert.match(corruptController.getSnapshot().status.preferenceError ?? '', /Tạm thời đang bật/);

  const unwritable = harness(); t.after(unwritable.controller.dispose);
  unwritable.backend.failKey = 'auto-next';
  unwritable.controller.setAutoNext(false);
  assert.equal(unwritable.controller.getSnapshot().status.autoNext, false);
  assert.match(unwritable.controller.getSnapshot().status.preferenceError ?? '', /đóng ứng dụng/);
});

test('playback subscribers can be removed and native cleanup errors do not leak players', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  let notifications = 0;
  const unsubscribe = controller.subscribe(() => { notifications++; });
  controller.setAutoNext(false);
  assert.equal(notifications, 1);
  unsubscribe();
  controller.setAutoNext(true);
  assert.equal(notifications, 1);

  controller.playTrack(track()); await load(players[0]);
  players[0].throwLockScreen = true;
  controller.stop();
  assert.equal(players[0].disposed, true);
  assert.equal(controller.getSnapshot().track, null);
});


test('playback listeners receive persistence retries and stop receiving updates after unsubscribe', async t => {
  const { controller, players, backend } = harness(); t.after(controller.dispose);
  const item = track();
  const observations: Array<{ pendingCount: number; error: string | null }> = [];
  const unsubscribe = controller.subscribe(() => observations.push(controller.getSnapshot().persistence));
  controller.playTrack(item); await load(players[0]);
  backend.failKey = trackKey(item);
  players[0].state.currentTime = 45;
  assert.equal(controller.flush(), false);
  assert.equal(controller.getSnapshot().persistence.pendingCount, 1);
  const failureNotifications = observations.length;
  assert.ok(failureNotifications > 0);

  backend.failKey = null;
  assert.equal(controller.retrySaves(), true);
  assert.equal(controller.getSnapshot().persistence.pendingCount, 0);
  const recoveredNotifications = observations.length;
  assert.ok(recoveredNotifications > failureNotifications);
  unsubscribe();
  controller.flush();
  assert.equal(observations.length, recoveredNotifications);
});

test('status reads and native cleanup failures preserve saved progress and release the session', async t => {
  const { controller, players, store } = harness(); t.after(controller.dispose);
  const item = track(); controller.playTrack(item); await load(players[0]);
  players[0].emit({ currentTime: 35, playing: true });
  controller.flush();
  const savedPosition = store.getListening(item)?.position;
  players[0].state.currentTime = 50;
  players[0].throwStatus = true;
  controller.flush();
  assert.equal(store.getListening(item)?.position, savedPosition);
  players[0].throwStatus = false;
  players[0].throwPause = true;
  players[0].throwDispose = true;
  assert.doesNotThrow(() => controller.stop());
  assert.equal(controller.getSnapshot().track, null);
});

test('explicit pause and resume errors become visible and release the native player', async t => {
  const paused = harness(); t.after(paused.controller.dispose);
  paused.controller.playTrack(track()); await load(paused.players[0]);
  paused.players[0].throwPause = true;
  paused.controller.pause();
  assert.match(paused.controller.getSnapshot().status.error ?? '', /Không phát được audio/);
  assert.equal(paused.players[0].disposed, true);

  const resumed = harness(); t.after(resumed.controller.dispose);
  resumed.controller.playTrack(track()); await load(resumed.players[0]);
  resumed.controller.pause();
  resumed.players[0].throwLockScreen = true;
  resumed.controller.toggle();
  assert.match(resumed.controller.getSnapshot().status.error ?? '', /Không phát được audio/);
  assert.equal(resumed.players[0].disposed, true);
});

test('invalid seek with an open track and missing manual queue neighbors are no-ops', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  controller.playTrack(track()); await load(players[0]);
  controller.seek(Number.NaN);
  assert.equal(players.length, 1);
  assert.equal(controller.nextTrack(), false);
  assert.equal(controller.previousTrack(), false);
  assert.equal(controller.getSnapshot().track?.uid, 'mn1');
});

test('manual next and previous stay paused after the current native session has failed', async t => {
  const next = harness(); t.after(next.controller.dispose);
  next.controller.playTrack(track('mn1'), undefined, [track('mn2')]); await load(next.players[0]);
  next.players[0].emit({ error: 'network disconnected' });
  assert.equal(next.controller.nextTrack(), true);
  await load(next.players[1]);
  assert.equal(next.controller.getSnapshot().track?.uid, 'mn2');
  assert.equal(next.players[1].playCalls, 0);

  const previous = harness(); t.after(previous.controller.dispose);
  previous.controller.playTrack(track('mn1'), undefined, [track('mn2')]); await load(previous.players[0]);
  assert.equal(previous.controller.nextTrack(), true);
  await load(previous.players[1]);
  previous.players[1].emit({ error: 'network disconnected' });
  assert.equal(previous.controller.previousTrack(), true);
  await load(previous.players[2]);
  assert.equal(previous.controller.getSnapshot().track?.uid, 'mn1');
  assert.equal(previous.players[2].playCalls, 0);
});

test('resume is safe without a native session and defers play until a loading session is ready', async t => {
  const idle = harness(); t.after(idle.controller.dispose);
  const idleInternals = idle.controller as unknown as { resume(): void };
  idleInternals.resume();
  assert.equal(idle.players.length, 0);

  const loading = harness(); t.after(loading.controller.dispose);
  loading.controller.playTrack(track());
  const internals = loading.controller as unknown as { resume(): void };
  internals.resume();
  assert.equal(loading.players[0].playCalls, 0);
  await load(loading.players[0]);
  assert.equal(loading.players[0].playCalls, 1);
});

test('a duplicate restoring callback and a retired session cannot start another seek', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  controller.playTrack(track());
  const internals = controller as unknown as {
    session: object | null;
    restore(session: object): Promise<void>;
  };
  const session = internals.session!;
  players[0].deferSeek = true;
  const firstRestore = internals.restore(session);
  const duplicateRestore = internals.restore(session);
  assert.equal(players[0].seekCalls.length, 1);
  players[0].finishSeek?.();
  await Promise.all([firstRestore, duplicateRestore]);
  assert.equal(players[0].seekCalls.length, 1);

  controller.stop();
  await internals.restore(session);
  assert.equal(players[0].seekCalls.length, 1);
});

test('a native player creation failure is visible and does not leave a half-loaded session', t => {
  const controller = new PlaybackController(new ProgressStore(new MemoryBackend()), {
    prepare: async () => {},
    createPlayer: () => { throw new Error('Native player unavailable'); },
  });
  t.after(controller.dispose);
  controller.playTrack(track());
  assert.equal(controller.getSnapshot().status.loading, false);
  assert.match(controller.getSnapshot().status.error ?? '', /Không phát được audio/);
});

test('a failed initial seek is surfaced and its native player is released', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  controller.playTrack(track());
  players[0].throwSeek = true;
  await load(players[0]);
  await setImmediate();
  assert.match(controller.getSnapshot().status.error ?? '', /Không phát được audio/);
  assert.equal(players[0].disposed, true);
});

test('duplicate loaded events while a seek is restoring do not start a second restore', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  controller.playTrack(track());
  players[0].deferSeek = true;
  players[0].emit({ isLoaded: true });
  await setImmediate();
  players[0].emit({ isLoaded: true });
  assert.deepEqual(players[0].seekCalls, [10]);
  players[0].finishSeek!();
  await setImmediate();
  assert.equal(players[0].playCalls, 1);
});

test('nonfinite native progress samples never replace the last valid position', async t => {
  const { controller, players, store } = harness(); t.after(controller.dispose);
  const item = track(); controller.playTrack(item); await load(players[0]);
  players[0].emit({ currentTime: 35, playing: true });
  controller.flush();
  const saved = store.getListening(item)?.position;
  players[0].emit({ currentTime: Number.POSITIVE_INFINITY, playing: true });
  controller.flush();
  assert.equal(store.getListening(item)?.position, saved);
});

test('replaying the current ready track updates its queue without recreating its player', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  const current = track('mn1');
  controller.playTrack(current); await load(players[0]);
  const calls = players[0].playCalls;
  controller.playTrack(current, undefined, [track('mn2')], [track('mn0')]);
  assert.equal(players.length, 1);
  assert.equal(controller.getSnapshot().status.queueRemaining, 1);
  assert.equal(controller.getSnapshot().status.previousAvailable, true);
  assert.equal(players[0].playCalls, calls + 1);
});

test('manual next and previous keep a deliberately paused queue paused', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  const previous = track('mn1'), current = track('mn2'), next = track('mn3');
  controller.playTrack(current, undefined, [next], [previous]); await load(players[0]);
  controller.pause();
  assert.equal(controller.getSnapshot().status.playing, false);

  assert.equal(controller.nextTrack(), true);
  await load(players[1]);
  assert.equal(players[1].playCalls, 0);
  assert.equal(controller.getSnapshot().status.playing, false);

  assert.equal(controller.previousTrack(), true);
  await load(players[2]);
  assert.equal(players[2].playCalls, 0);
  assert.equal(controller.getSnapshot().status.playing, false);
});

test('rate failures during an interruption or direct speed change release the player', async t => {
  const resumed = harness(); t.after(resumed.controller.dispose);
  resumed.controller.playTrack(track()); await load(resumed.players[0]);
  resumed.controller.setRate(1.25);
  resumed.players[0].emit({ playing: false, currentTime: 30 });
  resumed.players[0].throwRate = true;
  resumed.players[0].emit({ playing: true, currentTime: 31 });
  assert.match(resumed.controller.getSnapshot().status.error ?? '', /Không phát được audio/);
  assert.equal(resumed.players[0].disposed, true);

  const direct = harness(); t.after(direct.controller.dispose);
  direct.controller.playTrack(track()); await load(direct.players[0]);
  direct.players[0].throwRate = true;
  direct.controller.setRate(1.5);
  assert.match(direct.controller.getSnapshot().status.error ?? '', /Không phát được audio/);
  assert.equal(direct.players[0].disposed, true);
});

test('a failed saved-position lookup while moving to the previous track leaves playback intact', async t => {
  const store = new ThrowingReadStore('mn1');
  const { controller, players } = harness(false, Date.now, store); t.after(controller.dispose);
  controller.playTrack(track('mn2'), undefined, [], [track('mn1')]); await load(players[0]);
  assert.equal(controller.previousTrack(), false);
  assert.match(controller.getSnapshot().status.error ?? '', /vị trí nghe đã lưu/);
  assert.equal(controller.getSnapshot().track?.uid, 'mn2');
});

test('initial player loads time out and release the native player', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { controller, players } = harness(); t.after(controller.dispose);
  controller.playTrack(track());
  await setImmediate(); // Let native preparation settle while its player stays unloaded.
  t.mock.timers.tick(30_000);
  assert.match(controller.getSnapshot().status.error ?? '', /tải quá lâu/);
  assert.equal(controller.getSnapshot().status.loading, false);
  assert.equal(players[0].disposed, true);
});

test('unloaded buffering resumes with a valid sample and clears its timeout', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  controller.playTrack(track()); await load(players[0]);
  players[0].emit({ isLoaded: false, isBuffering: true, playing: false });
  assert.equal(controller.getSnapshot().status.loading, true);
  players[0].emit({ isLoaded: true, isBuffering: false, currentTime: 10, playing: true });
  assert.equal(controller.getSnapshot().status.loading, false);
  assert.equal(controller.getSnapshot().status.playing, true);
});
async function load(player: FakePlayer) { player.emit({ isLoaded: true }); await setImmediate(); }

test('native playlist clock normalizes nonfinite times and error shapes', () => {
  const parts: AudioPart[] = [
    { url: 'https://audio.example.org/part-1.mp3', duration_seconds: 10 },
    { url: 'https://audio.example.org/part-2.mp3', duration_seconds: 20 },
  ];
  const sample = { currentIndex: 0, currentTime: Number.NaN, isLoaded: true, playing: false,
    isBuffering: false, didJustFinish: false };
  assert.deepEqual(playlistEvent(parts, { ...sample, error: 'offline' }), {
    currentTime: 0, duration: 30, isLoaded: true, playing: false, isBuffering: false, didJustFinish: false, error: 'offline',
  });
  assert.equal(playlistEvent(parts, { ...sample, error: { message: 502 } }).error, '502');
  assert.equal(playlistEvent(parts, { ...sample, error: { code: 502 } }).error, null);
  assert.equal(playlistEvent(parts, { ...sample, error: 502 }).error, null);
  assert.equal(playlistEvent(parts, { ...sample, currentIndex: 9, currentTime: 1 }).currentTime, 11);
});

test('nothing auto-plays on startup; saved position survives zero-status hydration until seek completes', async t => {
  const { controller, store, players } = harness(); t.after(controller.dispose);
  const item = track();
  store.saveListening({ track: item, position: 67, duration: 120, rate: 1.25, completed: false });
  assert.equal(players.length, 0);
  controller.playTrack(item);
  const player = players[0]; player.deferSeek = true;
  await load(player);
  controller.flush();
  assert.equal(store.getListening(item)?.position, 67);
  assert.equal(player.playCalls, 0);
  assert.deepEqual(player.seekCalls, [67]);
  player.finishSeek!(); await setImmediate();
  assert.equal(player.playCalls, 1);
  assert.equal(controller.getSnapshot().status.position, 67);
  assert.equal(controller.getSnapshot().status.rate, 1.25);
});

test('a slow old seek and late source event cannot restart or overwrite the newly selected track', async t => {
  const { controller, players, store } = harness(); t.after(controller.dispose);
  controller.playTrack(track('mn1'));
  const old = players[0]; old.deferSeek = true; await load(old);
  controller.playTrack(track('mn2'));
  await load(players[1]);
  old.finishSeek!(); await setImmediate();
  old.lateCallback!({ ...old.state, isLoaded: true, currentTime: 110, playing: true });
  assert.equal(old.playCalls, 0);
  assert.equal(old.disposed, true);
  assert.equal(controller.getSnapshot().track?.uid, 'mn2');
  assert.equal(controller.getSnapshot().status.position, 10);
  assert.equal(store.getListening(track('mn1')), null);
  assert.equal(store.getListening(track('mn2'))?.position, 10);
});

test('pause while loading cancels pending autoplay', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  controller.playTrack(track()); controller.pause();
  await load(players[0]);
  assert.equal(players[0].playCalls, 0);
  assert.equal(controller.getSnapshot().status.playing, false);
  controller.toggle();
  assert.equal(players[0].playCalls, 1);

  const loading = harness(); t.after(loading.controller.dispose);
  loading.controller.playTrack(track()); loading.controller.toggle();
  await load(loading.players[0]);
  assert.equal(loading.players[0].playCalls, 0);
  loading.controller.toggle();
  assert.equal(loading.players[0].playCalls, 1);
});


test('seeking during load retains the requested play intent', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  controller.playTrack(track());
  controller.seek(44);
  assert.equal(players.length, 2);
  await load(players[1]);
  assert.equal(controller.getSnapshot().status.position, 44);
  assert.equal(controller.getSnapshot().status.playing, true);
  assert.equal(players[1].playCalls, 1);
});

test('a resolved seek with a delayed zero native sample cannot erase the resumed position', async t => {
  const { controller, players, store } = harness(); t.after(controller.dispose);
  const item = track();
  store.saveListening({ track: item, position: 67, duration: 120, rate: 1, completed: false });
  controller.playTrack(item);
  players[0].staleSeekStatus = true;
  await load(players[0]);
  controller.flush();
  assert.equal(store.getListening(item)?.position, 67);
  assert.equal(controller.getSnapshot().status.position, 67);
  players[0].emit({ currentTime: 67.5, playing: true });
  controller.flush();
  assert.equal(store.getListening(item)?.position, 67.5);
});

test('multipart seeking and automatic part continuation use the same cumulative clock', async t => {
  const { controller, players, store, urls } = harness(); t.after(controller.dispose);
  const item = track();
  item.version.parts = [
    { url: item.version.url, duration_seconds: 50 },
    { url: 'https://audio.example.org/mn1-part2.mp3', duration_seconds: 70 },
  ];
  controller.playTrack(item, 65); await load(players[0]);
  assert.equal(urls[0], item.version.parts[1].url);
  assert.deepEqual(players[0].seekCalls, [15]);
  assert.equal(controller.getSnapshot().status.position, 65);
  controller.seek(35); await load(players[1]);
  players[1].emit({ currentTime: 50, didJustFinish: true, playing: false });
  await load(players[2]);
  assert.equal(urls[2], item.version.parts[1].url);
  assert.deepEqual(players[2].seekCalls, [0]);
  assert.equal(controller.getSnapshot().status.position, 50);
  assert.equal(store.getListening(item)?.position, 50);
});

test('finishing a queue item saves completion and starts the next item at its default, not old progress', async t => {
  const { controller, players, store } = harness(); t.after(controller.dispose);
  const first = track('mn1'), next = track('mn2');
  store.saveListening({ track: next, position: 89, duration: 120, rate: 1, completed: false });
  controller.playTrack(first, undefined, [next]); await load(players[0]);
  players[0].emit({ currentTime: 120, playing: false }); // Native paused sample can arrive before EOF.
  players[0].emit({ currentTime: 120, didJustFinish: true, playing: false });
  await load(players[1]);
  assert.equal(store.getListening(first)?.completed, true);
  assert.equal(controller.getSnapshot().track?.uid, 'mn2');
  assert.equal(controller.getSnapshot().status.position, next.version.start_seconds);
  assert.equal(controller.getSnapshot().status.queueRemaining, 0);
  assert.equal(controller.getSnapshot().status.previousAvailable, true);
  assert.equal(controller.previousTrack(), true);
  await load(players[2]);
  assert.equal(controller.getSnapshot().track?.uid, 'mn1');
  assert.equal(controller.getSnapshot().status.position, first.version.start_seconds);
});

test('manual next and previous keep queue order and save per-track listening progress', async t => {
  const { controller, players, store } = harness(); t.after(controller.dispose);
  const previous = track('mn1'), current = track('mn2'), next = track('mn3');
  controller.playTrack(current, undefined, [next], [previous]); await load(players[0]);
  assert.equal(controller.getSnapshot().status.previousAvailable, true);
  assert.equal(controller.getSnapshot().status.queueRemaining, 1);

  players[0].emit({ currentTime: 46, playing: true });
  assert.equal(controller.nextTrack(), true);
  await load(players[1]);
  assert.equal(store.getListening(current)?.position, 46);
  assert.equal(controller.getSnapshot().track?.uid, 'mn3');
  assert.equal(controller.getSnapshot().status.queueRemaining, 0);
  assert.equal(controller.getSnapshot().status.previousAvailable, true);

  assert.equal(controller.previousTrack(), true);
  await load(players[2]);
  assert.equal(controller.getSnapshot().track?.uid, 'mn2');
  assert.equal(controller.getSnapshot().status.position, 46);
  assert.equal(controller.getSnapshot().status.queueRemaining, 1);
  assert.equal(store.listListenings().length, 2);

  assert.equal(controller.previousTrack(), true);
  await load(players[3]);
  assert.equal(controller.getSnapshot().track?.uid, 'mn1');
  assert.equal(controller.getSnapshot().status.previousAvailable, false);
  assert.equal(controller.getSnapshot().status.queueRemaining, 2);
  assert.equal(controller.previousTrack(), false);
  assert.equal(controller.nextTrack(), true);
  await load(players[4]);
  assert.equal(controller.getSnapshot().track?.uid, 'mn2');
});


test('manual next and previous resume after a completed track', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  const first = track('mn1'), next = track('mn2');
  controller.setAutoNext(false);
  controller.playTrack(first, undefined, [next]); await load(players[0]);
  players[0].emit({ currentTime: 120, playing: false, didJustFinish: true });
  assert.equal(controller.getSnapshot().status.completed, true);
  assert.equal(controller.nextTrack(), true);
  await load(players[1]);
  assert.equal(controller.getSnapshot().track?.uid, 'mn2');
  assert.equal(controller.getSnapshot().status.playing, true);

  players[1].emit({ currentTime: 120, playing: false, didJustFinish: true });
  assert.equal(controller.getSnapshot().status.completed, true);
  assert.equal(controller.previousTrack(), true);
  await load(players[2]);
  assert.equal(controller.getSnapshot().track?.uid, 'mn1');
  assert.equal(controller.getSnapshot().status.playing, true);
});

test('auto-next is a persistent preference and can resume a queued playlist after the current item ends', async t => {
  const { controller, players, store, backend } = harness(); t.after(controller.dispose);
  const first = track('mn1'), next = track('mn2');
  controller.setAutoNext(false);
  assert.equal(store.getAutoNext(), false);
  controller.playTrack(first, undefined, [next]); await load(players[0]);
  players[0].emit({ currentTime: 120, didJustFinish: true, playing: false });
  assert.equal(controller.getSnapshot().track?.uid, 'mn1');
  assert.equal(controller.getSnapshot().status.completed, true);
  assert.equal(controller.getSnapshot().status.queueRemaining, 1);
  assert.equal(players.length, 1);

  controller.setAutoNext(true);
  await load(players[1]);
  assert.equal(controller.getSnapshot().track?.uid, 'mn2');
  assert.equal(controller.getSnapshot().status.autoNext, true);
  assert.equal(new ProgressStore(backend).getAutoNext(), true);
});

test('auto-next retains the ended native player until the next queued player starts', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  const first = track('mn1'), next = track('mn2');
  controller.playTrack(first, undefined, [next]); await load(players[0]);

  players[0].emit({ currentTime: 120, playing: false, didJustFinish: true });
  assert.equal(controller.getSnapshot().track?.uid, 'mn2');
  assert.equal(players.length, 2);
  assert.equal(players[0].disposed, false, 'the ended player must bridge the background audio-session handoff');

  await load(players[1]);
  assert.equal(players[1].playCalls, 1);
  assert.equal(players[0].disposed, true, 'release the prior player after the next one is running');
});

test('background handoff clears an old native load timeout before retaining the player', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  controller.playTrack(track('mn1'), undefined, [track('mn2')]); await load(players[0]);
  const oldSession = (controller as unknown as { session: { timeout: ReturnType<typeof setTimeout> | null } }).session;
  oldSession.timeout = setTimeout(() => {}, 30_000);
  players[0].emit({ currentTime: 120, playing: false, didJustFinish: true });
  assert.equal(controller.getSnapshot().track?.uid, 'mn2');
  assert.equal(oldSession.timeout, null);
  assert.equal(players[0].disposed, false);
  await load(players[1]);
});

test('a restored listening queue supplies previous-track history', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  controller.playTrack(track('mn3'), undefined, [track('mn4')], [track('mn1'), track('mn2')]);
  await load(players[0]);
  assert.equal(controller.getSnapshot().status.previousAvailable, true);
  assert.equal(controller.previousTrack(), true);
  await load(players[1]);
  assert.equal(controller.getSnapshot().track?.uid, 'mn2');
});

test('listening history keeps the latest one hundred queued tracks', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  const queue = Array.from({ length: 101 }, (_, index) => track(`mn${index + 2}`));
  controller.playTrack(track('mn1'), undefined, queue); await load(players[0]);
  for (let index = 0; index < queue.length; index++) {
    assert.equal(controller.nextTrack(), true);
    await load(players[index + 1]);
  }
  assert.equal(controller.getSnapshot().track?.uid, 'mn102');
  for (let index = 0; index < 100; index++) {
    assert.equal(controller.previousTrack(), true);
    await load(players[queue.length + index + 1]);
  }
  assert.equal(controller.getSnapshot().track?.uid, 'mn2');
  assert.equal(controller.previousTrack(), false, 'the oldest item is evicted when history exceeds 100');
});

test('a failed auto-next load releases both the new and retained native players', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  controller.playTrack(track('mn1'), undefined, [track('mn2')]); await load(players[0]);
  players[0].emit({ currentTime: 120, playing: false, didJustFinish: true });
  assert.equal(players[0].disposed, false);
  players[1].emit({ error: 'Network failure' });
  assert.equal(players[0].disposed, true);
  assert.equal(players[1].disposed, true);
});

test('English native queue keeps the selected translation through auto-next', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  const withEnglish = (uid: string) => {
    const item = track(uid);
    return { ...item, version: { ...item.version, id: 'english-standard' as const, label: 'English translation', kind: 'english' as const } };
  };
  const first = withEnglish('mn1'), next = withEnglish('mn2');
  controller.playTrack(first, undefined, [next]);
  await load(players[0]);
  assert.equal(controller.getSnapshot().track?.version.id, 'english-standard');
  players[0].emit({ currentTime: 120, didJustFinish: true, playing: false });
  await load(players[1]);
  assert.equal(controller.getSnapshot().track?.uid, 'mn2');
  assert.equal(controller.getSnapshot().track?.version.id, 'english-standard');
});

test('a user pause at the end cannot advance the queue or autoplay a later seek', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  controller.playTrack(track(), undefined, [track('mn2')]); await load(players[0]);
  players[0].state.currentTime = 120;
  controller.pause();
  players[0].emit({ currentTime: 120, didJustFinish: true, playing: false });
  assert.equal(players.length, 1);
  assert.equal(controller.getSnapshot().track?.uid, 'mn1');
  controller.seek(40); await load(players[1]);
  assert.equal(players[1].playCalls, 0);
});

test('completion persists and replay starts at scripture start while an explicit zero plays the summary', async t => {
  const { controller, players, store } = harness(); t.after(controller.dispose);
  const item = track(); controller.playTrack(item); await load(players[0]);
  players[0].emit({ currentTime: 120, didJustFinish: true, playing: false });
  assert.equal(store.getListening(item)?.position, 120);
  assert.equal(controller.getSnapshot().status.completed, true);
  controller.toggle(); await load(players[1]);
  assert.equal(controller.getSnapshot().status.position, 10);
  controller.playTrack(item, 0); await load(players[2]);
  assert.equal(controller.getSnapshot().status.position, 0);
});

test('pause/background flush saves actual native time and duplicate flush does not change history recency', async t => {
  const { controller, players, store } = harness(); t.after(controller.dispose);
  const item = track(); controller.playTrack(item); await load(players[0]);
  players[0].state.currentTime = 73; // Time advanced while JS status rendering was suspended.
  controller.flush();
  assert.equal(store.getListening(item)?.position, 73);
  const timestamp = store.getListening(item)?.updatedAt;
  await setImmediate(); controller.flush();
  assert.equal(store.getListening(item)?.updatedAt, timestamp);
  controller.setRate(1.5);
  assert.equal(store.getListening(item)?.rate, 1.5);
});

test('load errors preserve saved progress, release native resources, and can be retried explicitly', async t => {
  const { controller, players, store } = harness(); t.after(controller.dispose);
  const item = track();
  store.saveListening({ track: item, position: 80, duration: 120, rate: 1, completed: false });
  controller.playTrack(item);
  players[0].emit({ error: 'Network failure' });
  assert.equal(store.getListening(item)?.position, 80);
  assert.equal(players[0].disposed, true);
  assert.equal(controller.getSnapshot().status.loading, false);
  assert.ok(controller.getSnapshot().status.error);
  controller.retry(); await load(players[1]);
  assert.equal(controller.getSnapshot().status.position, 80);
});

for (const playing of [true, false]) {
  test(`retrying a failed progress write keeps audio ${playing ? 'playing' : 'paused'}`, async t => {
    const { controller, players, store, backend } = harness(); t.after(controller.dispose);
    const item = track();
    controller.playTrack(item); await load(players[0]);
    if (!playing) controller.pause();
    backend.failKey = trackKey(item);
    players[0].state.currentTime = 34;
    controller.flush();
    assert.ok(controller.getSnapshot().persistence.error);
    assert.equal(controller.getSnapshot().status.error, null);
    assert.equal(store.getListening(item)?.position, 10);
    assert.equal(controller.getSnapshot().status.playing, playing);
    const playCalls = players[0].playCalls;
    backend.failKey = null;
    controller.retry();
    assert.equal(store.getListening(item)?.position, 34);
    assert.equal(controller.getSnapshot().persistence.error, null);
    assert.equal(controller.getSnapshot().status.playing, playing);
    assert.equal(players[0].playCalls, playCalls);
    assert.equal(players.length, 1);
  });
}

test('a failed completion save can be retried after native resources are released without replaying audio', async t => {
  const { controller, players, store, backend } = harness(); t.after(controller.dispose);
  const item = track();
  controller.playTrack(item); await load(players[0]);
  backend.failKey = trackKey(item);
  players[0].emit({ currentTime: 120, playing: false, didJustFinish: true });
  assert.equal(players[0].disposed, true);
  assert.ok(controller.getSnapshot().persistence.error);
  assert.equal(store.getListening(item)?.completed, false);
  backend.failKey = null;
  controller.retry();
  assert.equal(store.getListening(item)?.position, 120);
  assert.equal(store.getListening(item)?.completed, true);
  assert.equal(controller.getSnapshot().persistence.error, null);
  assert.equal(controller.getSnapshot().status.playing, false);
  assert.equal(players.length, 1);
});

test('a failed save survives a manual track switch and retries with its original activity timestamp', async t => {
  let now = 100;
  const { controller, players, store, backend } = harness(false, () => now); t.after(controller.dispose);
  const first = track('mn1'), next = track('mn2');
  controller.playTrack(first); await load(players[0]);
  now = 200;
  backend.failKey = trackKey(first);
  players[0].emit({ currentTime: 44 });
  assert.equal(controller.flush(), false);
  now = 300;
  controller.playTrack(next); await load(players[1]);
  assert.equal(controller.getSnapshot().persistence.pendingCount, 1);
  assert.ok(controller.getSnapshot().persistence.error);
  assert.equal(controller.getSnapshot().status.error, null);
  assert.equal(store.getListening(first)?.position, 10);
  const playCalls = players[1].playCalls;
  now = 1_000;
  backend.failKey = null;
  assert.equal(controller.retrySaves(), true);
  assert.equal(store.getListening(first)?.position, 44);
  assert.equal(store.getListening(first)?.updatedAt, 200);
  assert.equal(store.getListening(next)?.updatedAt, 300);
  assert.deepEqual(controller.getSnapshot().persistence, { pendingCount: 0, error: null });
  assert.equal(controller.getSnapshot().track?.uid, next.uid);
  assert.equal(controller.getSnapshot().status.playing, true);
  assert.equal(players[1].playCalls, playCalls);
});

test('a failed completion save survives automatic queue advancement', async t => {
  let now = 100;
  const { controller, players, store, backend } = harness(false, () => now); t.after(controller.dispose);
  const first = track('mn1'), next = track('mn2');
  controller.playTrack(first, undefined, [next]); await load(players[0]);
  now = 200;
  backend.failKey = trackKey(first);
  players[0].emit({ currentTime: 120, playing: false, didJustFinish: true });
  now = 300;
  await load(players[1]);
  assert.equal(controller.getSnapshot().track?.uid, next.uid);
  assert.equal(controller.getSnapshot().persistence.pendingCount, 1);
  assert.equal(store.getListening(first)?.completed, false);
  backend.failKey = null;
  now = 1_000;
  controller.retrySaves();
  assert.equal(store.getListening(first)?.completed, true);
  assert.equal(store.getListening(first)?.position, 120);
  assert.equal(store.getListening(first)?.updatedAt, 200);
  assert.equal(controller.getSnapshot().status.playing, true);
});

test('pending positions coalesce to the latest seek and speed even within the same millisecond', async t => {
  let now = 100;
  const { controller, players, store, backend } = harness(false, () => now); t.after(controller.dispose);
  const item = track();
  controller.playTrack(item); await load(players[0]);
  now = 200;
  backend.failKey = trackKey(item);
  players[0].emit({ currentTime: 44 }); controller.flush();
  controller.seek(20); await load(players[1]);
  controller.setRate(1.5);
  assert.equal(controller.getSnapshot().persistence.pendingCount, 1);
  now = 1_000;
  backend.failKey = null;
  controller.retrySaves();
  assert.equal(store.getListening(item)?.position, 20);
  assert.equal(store.getListening(item)?.rate, 1.5);
  assert.equal(store.getListening(item)?.updatedAt, 200);
});

test('returning to a recording resumes newer pending progress while storage is still unavailable', async t => {
  let now = 100;
  const { controller, players, backend } = harness(false, () => now); t.after(controller.dispose);
  const first = track('mn1');
  controller.playTrack(first); await load(players[0]);
  now = 200;
  backend.failKey = trackKey(first);
  players[0].emit({ currentTime: 44 }); controller.flush();
  now = 300;
  controller.playTrack(track('mn2')); await load(players[1]);
  now = 400;
  controller.playTrack(first); await load(players[2]);
  assert.equal(controller.getSnapshot().status.position, 44);
  assert.deepEqual(players[2].seekCalls, [44]);
  assert.equal(controller.getSnapshot().persistence.pendingCount, 1);
});

test('stop reports an unsafe import while failed saves remain visible and retryable without a player', async t => {
  let now = 100;
  const { controller, players, store, backend } = harness(false, () => now); t.after(controller.dispose);
  const item = track();
  controller.playTrack(item, undefined, [track('mn2')]); await load(players[0]);
  now = 200;
  backend.failKey = trackKey(item);
  players[0].emit({ currentTime: 44 });
  assert.equal(controller.stop(), false);
  assert.equal(controller.getSnapshot().track, null);
  assert.equal(controller.getSnapshot().status.queueRemaining, 0);
  assert.ok(controller.getSnapshot().persistence.error);
  assert.equal(controller.getSnapshot().persistence.pendingCount, 1);
  players[0].lateCallback!({ ...players[0].state, currentTime: 90 });
  now = 1_000;
  backend.failKey = null;
  assert.equal(controller.retrySaves(), true);
  assert.equal(store.getListening(item)?.position, 44);
  assert.equal(store.getListening(item)?.updatedAt, 200);
  assert.equal(controller.getSnapshot().track, null);
  assert.equal(players.length, 1);
  assert.equal(players[0].disposed, true);
  assert.equal(controller.stop(), true);
});

test('a delayed pending save cannot overwrite newer imported listening progress', async t => {
  let now = 100;
  const { controller, players, store, backend } = harness(false, () => now); t.after(controller.dispose);
  const item = track();
  controller.playTrack(item); await load(players[0]);
  now = 200;
  backend.failKey = trackKey(item);
  players[0].emit({ currentTime: 44 });
  assert.equal(controller.stop(), false);
  const newer = new ProgressStore(new MemoryBackend(), () => 300);
  newer.saveListening({ track: item, position: 80, duration: 120, rate: 1.5, completed: false });
  backend.failKey = null;
  // Defense in depth: the UI blocks this import while pending writes remain.
  store.importSnapshot(newer.exportSnapshot(), 'https://streamentry.github.io/kinh-tang-pali/');
  now = 1_000;
  assert.equal(controller.retrySaves(), true);
  assert.equal(store.getListening(item)?.position, 80);
  assert.equal(store.getListening(item)?.rate, 1.5);
  assert.equal(store.getListening(item)?.updatedAt, 300);
  assert.equal(controller.getSnapshot().persistence.pendingCount, 0);
});

for (const nativeMultipart of [false, true]) {
  test(`stop after current finishes all MP3 parts without starting a queued reading (${nativeMultipart ? 'native' : 'fallback'} playlist)`, async t => {
    const { controller, players, store } = harness(nativeMultipart); t.after(controller.dispose);
    const item = track();
    item.version.parts = [
      { url: item.version.url, duration_seconds: 50 },
      { url: 'https://audio.example.org/mn1-part2.mp3', duration_seconds: 70 },
    ];
    controller.playTrack(item, undefined, [track('mn2')]); await load(players[0]);
    controller.stopAfterCurrent();
    assert.equal(controller.getSnapshot().status.queueRemaining, 0);
    assert.equal(controller.getSnapshot().status.stopAfterCurrent, true);
    assert.equal(controller.getSnapshot().status.playing, true);
    assert.equal(players.length, 1);
    if (nativeMultipart) {
      players[0].emit(playlistEvent(item.version.parts, {
        currentIndex: 1, currentTime: 5, playing: true, isLoaded: true, isBuffering: false, didJustFinish: false,
      }));
      assert.equal(players.length, 1);
      assert.equal(controller.getSnapshot().status.position, 55);
      players[0].emit({ currentTime: 120, playing: false, didJustFinish: true });
    } else {
      players[0].emit({ currentTime: 50, playing: false, didJustFinish: true });
      await load(players[1]);
      assert.equal(controller.getSnapshot().status.stopAfterCurrent, true);
      assert.equal(players[1].playCalls, 1);
      players[1].emit({ currentTime: 70, playing: false, didJustFinish: true });
    }
    assert.equal(controller.getSnapshot().track?.uid, item.uid);
    assert.equal(controller.getSnapshot().status.completed, true);
    assert.equal(controller.getSnapshot().status.playing, false);
    assert.equal(store.getListening(item)?.completed, true);
    assert.equal(store.getListening(track('mn2')), null);
    assert.equal(players.length, nativeMultipart ? 1 : 2);
    controller.toggle();
    assert.equal(controller.getSnapshot().status.stopAfterCurrent, false);
  });
}

test('native multipart transitions retain cumulative progress without creating a JS player at each part', async t => {
  const { controller, players, queues, store } = harness(true); t.after(controller.dispose);
  const item = track();
  item.version.duration_seconds = 200;
  item.version.parts = [
    { url: item.version.url, duration_seconds: 50 },
    { url: 'https://audio.example.org/mn1-part2.mp3', duration_seconds: 70 },
    { url: 'https://audio.example.org/mn1-part3.mp3', duration_seconds: 80 },
  ];
  controller.playTrack(item, 65); await load(players[0]);
  assert.deepEqual(queues[0], item.version.parts.slice(1));
  assert.deepEqual(players[0].seekCalls, [15]);
  const sample = { currentIndex: 1, currentTime: 2, isLoaded: true, playing: true, isBuffering: false, didJustFinish: false };
  players[0].emit(playlistEvent(queues[0]!, sample));
  assert.equal(players.length, 1);
  assert.equal(controller.getSnapshot().status.position, 122);
  controller.flush();
  assert.equal(store.getListening(item)?.position, 122);
  // AVQueuePlayer can remove its final item, returning an unloaded zero clock.
  players[0].emit(playlistEvent(queues[0]!, { ...sample, currentTime: 0, isLoaded: false, playing: false, didJustFinish: true }));
  assert.equal(store.getListening(item)?.position, 200);
  assert.equal(store.getListening(item)?.completed, true);
  assert.equal(players[0].disposed, true);
  assert.equal(players.length, 1);
  controller.toggle(); await load(players[1]);
  assert.equal(controller.getSnapshot().status.position, 10);
});

test('seeking a native multipart reading in either direction rebuilds the right remaining sources', async t => {
  const { controller, players, queues, store } = harness(true); t.after(controller.dispose);
  const item = track();
  item.version.parts = [
    { url: item.version.url, duration_seconds: 50 },
    { url: 'https://audio.example.org/mn1-part2.mp3', duration_seconds: 70 },
  ];
  controller.playTrack(item, 10); await load(players[0]);
  controller.seek(85); await load(players[1]);
  assert.equal(queues[1], undefined); // Only the last MP3 remains; use a single native player.
  assert.deepEqual(players[1].seekCalls, [35]);
  assert.equal(store.getListening(item)?.position, 85);
  controller.seek(25); await load(players[2]);
  assert.equal(queues[2]?.length, 2);
  assert.deepEqual(players[2].seekCalls, [25]);
  assert.equal(controller.getSnapshot().status.position, 25);
});

test('stop prevents old player callbacks and later flushes from overwriting imported progress', async t => {
  const { controller, players, store } = harness(); t.after(controller.dispose);
  const item = track();
  controller.playTrack(item); await load(players[0]);
  players[0].emit({ currentTime: 30, playing: true });
  controller.stop();
  store.saveListening({ track: item, position: 80, duration: 120, rate: 1.5, completed: false });
  players[0].lateCallback!({ ...players[0].state, currentTime: 31 });
  controller.flush();
  assert.equal(controller.getSnapshot().track, null);
  assert.equal(store.getListening(item)?.position, 80);
  assert.equal(players[0].disposed, true);
  controller.playTrack(item); await load(players[1]);
  assert.equal(controller.getSnapshot().status.position, 80);
  assert.equal(controller.getSnapshot().status.rate, 1.5);
});

test('native resumption after an interruption reapplies the chosen listening speed', async t => {
  const { controller, players } = harness(); t.after(controller.dispose);
  controller.playTrack(track()); await load(players[0]);
  controller.setRate(1.5);
  players[0].emit({ currentTime: 30, playing: false });
  players[0].emit({ currentTime: 30, playing: true });
  assert.equal(players[0].rateCalls.at(-1), 1.5);
  assert.equal(controller.getSnapshot().status.rate, 1.5);
});

test('a native next-part load that never finishes becomes a retryable error and preserves progress', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { controller, players, store } = harness(true); t.after(controller.dispose);
  const item = track();
  item.version.parts = [
    { url: item.version.url, duration_seconds: 50 },
    { url: 'https://audio.example.org/mn1-part2.mp3', duration_seconds: 70 },
  ];
  controller.playTrack(item); await load(players[0]);
  players[0].emit({ currentTime: 49, playing: true });
  controller.flush();
  players[0].emit({ currentTime: 50, isLoaded: false, isBuffering: true });
  assert.equal(controller.getSnapshot().status.loading, true);
  t.mock.timers.tick(30_000);
  assert.ok(controller.getSnapshot().status.error);
  assert.equal(controller.getSnapshot().status.loading, false);
  assert.equal(players[0].disposed, true);
  assert.equal(store.getListening(item)?.position, 49);
});
