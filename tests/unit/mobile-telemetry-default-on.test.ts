import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { startTelemetry, type StartOptions } from '../../src/lib/telemetry/controller';
import { ProgressStore } from '../../apps/mobile/src/storage-core';
import { createNativeCrypto } from '../../apps/mobile/src/telemetry-crypto';
import { nativeLifecycle, type AppStateName } from '../../apps/mobile/src/telemetry-lifecycle';
import { MemoryBackend } from '../helpers/mobile';
import { ENDPOINT, FakeClock, TEST_KEY, drain, fakeFetch, sentEvents } from '../helpers/telemetry';

const APP = 'io.github.streamentry.kinhtangpali';
const config = { endpoint: ENDPOINT, key: TEST_KEY, kid: 'v1' };
const noTimers = { setTimeout: () => 0 as never, clearTimeout: () => undefined };

/** One app launch exactly as apps/mobile/src/telemetry.ts wires it, with the progress store as storage, the native
 * crypto adapter and the app-state lifecycle, but a fake network and clock. */
function launch(backend: MemoryBackend, state: AppStateName = 'active') {
  const store = new ProgressStore(backend);
  const net = fakeFetch();
  const clock = new FakeClock();
  const appState = { state, listeners: new Set<(next: AppStateName) => void>() };
  let clientRef: Parameters<StartOptions['lifecycle']>[0] | undefined;
  const handle = startTelemetry({
    config, environment: 'production', app: APP, platform: 'ios', fetch: net.fetch, clock: clock.now,
    storage: { get: key => store.getPreferenceText(key), set: (key, value) => store.setPreferenceText(key, value), remove: key => store.removePreferenceText(key) },
    crypto: createNativeCrypto({ getRandomBytes: count => new Uint8Array(randomBytes(count)) }),
    metadata: { version: '1.0.8', os: '26.2', locale: 'vi', device: 'phone' },
    lifecycle: client => {
      clientRef = client;
      return nativeLifecycle(client, {
        current: () => appState.state,
        subscribe: listener => { appState.listeners.add(listener); return () => { appState.listeners.delete(listener); }; },
      }, noTimers);
    },
  });
  const emit = (next: AppStateName) => { appState.state = next; for (const listener of [...appState.listeners]) listener(next); };
  return { handle, store, net, emit, client: () => clientRef! };
}

test('first launch of a configured build starts by itself: first_open and session_start, no prompt', async () => {
  const { handle, net, client, store } = launch(new MemoryBackend());
  assert.equal(handle.isEnabled(), true);
  assert.ok(store.getPreferenceText(`telemetry:v1:${APP}:production:install`));
  await drain(client());
  const events = await sentEvents(net.sent);
  assert.deepEqual(events.map(event => event.name), ['first_open', 'session_start']);
  assert.ok(events.every(event => event.metadata?.version === '1.0.8'));
});

test('backgrounding closes the session; the next launch is the same install and reports no second first_open', async () => {
  const backend = new MemoryBackend();
  const first = launch(backend);
  first.emit('background');
  await drain(first.client());
  const names = (await sentEvents(first.net.sent)).map(event => event.name);
  assert.deepEqual(names, ['first_open', 'session_start', 'session_end']);
  const second = launch(backend);
  await drain(second.client());
  assert.deepEqual((await sentEvents(second.net.sent)).map(event => event.name), ['session_start']);
});

test('turning it off in Settings deletes the id and queue, keeps only the marker, and stays off after a relaunch', async () => {
  const backend = new MemoryBackend();
  const first = launch(backend);
  first.handle.feature('audio_play');
  assert.equal(first.handle.setEnabled(false), false);
  assert.equal(first.store.getPreferenceText(`telemetry:v1:${APP}:production:install`), null);
  assert.equal(first.store.getPreferenceText(`telemetry:v1:${APP}:production:queue`), null);
  assert.equal(first.store.getPreferenceText(`telemetry:v1:${APP}:production:disabled`), '1');
  const before = first.net.sent.length;
  first.emit('background');
  first.emit('active');
  await drain(first.client());
  assert.equal(first.net.sent.length, before, 'lifecycle changes after the opt-out send nothing');

  const second = launch(backend);
  assert.equal(second.handle.available, true, 'the Settings row still shows, now off');
  assert.equal(second.handle.isEnabled(), false);
  second.handle.feature('search');
  await drain(second.client());
  assert.equal(second.net.sent.length, 0);
  assert.equal(second.store.getPreferenceText(`telemetry:v1:${APP}:production:install`), null);
});

test('turning it back on from Settings gives a new install id', async () => {
  const backend = new MemoryBackend();
  const first = launch(backend);
  const oldId = first.store.getPreferenceText(`telemetry:v1:${APP}:production:install`);
  first.handle.setEnabled(false);
  assert.equal(first.handle.setEnabled(true), true);
  const newId = first.store.getPreferenceText(`telemetry:v1:${APP}:production:install`);
  assert.ok(oldId && newId && oldId !== newId);
  assert.equal(first.store.getPreferenceText(`telemetry:v1:${APP}:production:disabled`), null);
});
