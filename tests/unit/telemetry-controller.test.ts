import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import type { CryptoLike } from '../../src/lib/telemetry/client';
import { NO_TELEMETRY, startTelemetry, type Lifecycle, type StartOptions } from '../../src/lib/telemetry/controller';
import { APP, ENDPOINT, FakeClock, MemoryStorage, TEST_KEY, drain, fakeFetch, sentEvents } from '../helpers/telemetry';

const config = { endpoint: ENDPOINT, key: TEST_KEY, kid: 'v1' };
const consentKey = `telemetry:v1:${APP}:production:consent`;

function setup(overrides: Partial<StartOptions> = {}) {
  const storage = overrides.storage ?? new MemoryStorage();
  const net = fakeFetch();
  const clock = new FakeClock();
  const calls: string[] = [];
  let clientRef: Parameters<StartOptions['lifecycle']>[0] | undefined;
  const handle = startTelemetry({
    config, storage, app: APP, environment: 'production', platform: 'web', crypto: webcrypto as unknown as CryptoLike,
    fetch: net.fetch, clock: clock.now,
    lifecycle: client => {
      clientRef = client;
      const lifecycle: Lifecycle = {
        start: () => { calls.push('start'); client.foreground(); },
        stop: () => { calls.push('stop'); },
      };
      return lifecycle;
    },
    ...overrides,
  });
  return { handle, storage: storage as MemoryStorage, net, calls, clock, client: () => clientRef! };
}

test('without a configuration telemetry is a silent no-op that never touches storage', () => {
  const storage = new MemoryStorage();
  let touched = 0;
  const spy = { get: () => { touched++; return null; }, set: () => { touched++; }, remove: () => { touched++; } };
  const handle = startTelemetry({
    config: null, storage: spy, app: APP, environment: 'production', platform: 'web',
    lifecycle: () => { throw new Error('must not be built'); },
  });
  assert.equal(handle, NO_TELEMETRY);
  assert.equal(handle.available, false);
  assert.equal(handle.setEnabled(true), false);
  handle.feature('search');
  handle.dispose();
  assert.equal(touched, 0);
  assert.equal(storage.map.size, 0);
});

test('default is off: no session, no events, no network and nothing persisted but a cleanup', async () => {
  const { handle, net, calls, storage } = setup();
  assert.equal(handle.available, true);
  assert.equal(handle.isEnabled(), false);
  handle.feature('audio_play');
  assert.deepEqual(calls, []);
  assert.equal(net.sent.length, 0);
  assert.equal(storage.get(consentKey), null);
  assert.equal(storage.get(`telemetry:v1:${APP}:production:install`), null);
});

test('opting in persists consent, starts the lifecycle once and records first_open and session_start', async () => {
  const { handle, net, calls, storage, client } = setup();
  assert.equal(handle.setEnabled(true), true);
  assert.equal(handle.setEnabled(true), true);
  assert.equal(handle.isEnabled(), true);
  assert.deepEqual(calls, ['start']);
  assert.equal(storage.get(consentKey), '1');
  await drain(client());
  assert.deepEqual((await sentEvents(net.sent)).map(event => event.name), ['first_open', 'session_start']);
});

test('consent survives a restart and the returning install does not report first_open again', async () => {
  const first = setup();
  first.handle.setEnabled(true);
  await drain(first.client());
  const second = setup({ storage: first.storage });
  assert.equal(second.handle.isEnabled(), true);
  assert.deepEqual(second.calls, ['start']);
  await drain(second.client());
  assert.deepEqual((await sentEvents(second.net.sent)).map(event => event.name), ['session_start']);
});

test('opting out stops the lifecycle, deletes identity and queue, and later events go nowhere', async () => {
  const { handle, net, calls, storage, client } = setup();
  handle.setEnabled(true);
  handle.feature('search');
  assert.equal(handle.setEnabled(false), false);
  assert.deepEqual(calls, ['start', 'stop']);
  assert.equal(storage.get(consentKey), null);
  assert.equal(storage.get(`telemetry:v1:${APP}:production:queue`), null);
  assert.equal(storage.get(`telemetry:v1:${APP}:production:install`), null);
  const before = net.sent.length;
  handle.feature('audio_play');
  await drain(client());
  assert.equal(net.sent.length, before);
  const restarted = setup({ storage });
  assert.equal(restarted.handle.isEnabled(), false);
  assert.deepEqual(restarted.calls, []);
});

test('opting in again after an opt-out creates a fresh identity and reports first_open', async () => {
  const { handle, storage, client, net } = setup();
  handle.setEnabled(true);
  const firstInstall = storage.get(`telemetry:v1:${APP}:production:install`);
  handle.setEnabled(false);
  handle.setEnabled(true);
  const secondInstall = storage.get(`telemetry:v1:${APP}:production:install`);
  assert.ok(firstInstall && secondInstall && firstInstall !== secondInstall);
  await drain(client());
  const installs = new Set((await sentEvents(net.sent)).filter(event => event.name === 'first_open').map(event => event.install_id));
  assert.ok(installs.has(secondInstall));
});

test('a Do Not Track / Global Privacy Control signal refuses opt-in and revokes stored consent', () => {
  const storage = new MemoryStorage();
  storage.set(consentKey, '1');
  const { handle, calls, net } = setup({ storage, blocked: true });
  assert.equal(handle.blocked, true);
  assert.equal(handle.isEnabled(), false);
  assert.equal(handle.setEnabled(true), false);
  assert.deepEqual(calls, []);
  assert.equal(storage.get(consentKey), null);
  assert.equal(net.sent.length, 0);
});

test('only allowlisted features are recorded, each at most once per run, and never with content', async () => {
  const { handle, client, net } = setup();
  handle.setEnabled(true);
  handle.feature('search');
  handle.feature('search');
  handle.feature('audio_play');
  handle.feature('mn1' as never);
  handle.feature('tứ niệm xứ' as never);
  await drain(client());
  const features = (await sentEvents(net.sent)).filter(event => event.name === 'feature_used').map(event => event.props.feature);
  assert.deepEqual(features, ['search', 'audio_play']);
});

test('storage that fails cannot enable telemetry', () => {
  const storage = new MemoryStorage();
  storage.set = () => { throw new Error('Quota exceeded'); };
  const { handle, calls } = setup({ storage });
  assert.equal(handle.setEnabled(true), false);
  assert.equal(handle.isEnabled(), false);
  assert.deepEqual(calls, []);
});

test('dispose stops listeners without withdrawing consent', () => {
  const { handle, calls, storage } = setup();
  handle.setEnabled(true);
  handle.dispose();
  assert.deepEqual(calls, ['start', 'stop']);
  assert.equal(storage.get(consentKey), '1');
});
