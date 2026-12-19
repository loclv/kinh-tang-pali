import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import type { CryptoLike } from '../../src/lib/telemetry/client';
import { NO_TELEMETRY, optOutStorageKey, startTelemetry, type Lifecycle, type StartOptions } from '../../src/lib/telemetry/controller';
import { APP, ENDPOINT, FakeClock, MemoryStorage, TEST_KEY, drain, fakeFetch, sentEvents } from '../helpers/telemetry';

const config = { endpoint: ENDPOINT, key: TEST_KEY, kid: 'v1' };
const optOutKey = `telemetry:v1:${APP}:production:disabled`;
const installKey = `telemetry:v1:${APP}:production:install`;
const queueKey = `telemetry:v1:${APP}:production:queue`;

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

test('the opt-out key the adapters watch is the client\'s own marker', () => {
  assert.equal(optOutStorageKey(APP, 'production'), optOutKey);
});

test('default is on: a configured build starts with no prompt and sends first_open and session_start', async () => {
  const { handle, net, calls, storage, client } = setup();
  assert.equal(handle.available, true);
  assert.equal(handle.blocked, false);
  assert.equal(handle.isEnabled(), true);
  assert.deepEqual(calls, ['start']);
  assert.ok(storage.get(installKey), 'an install id exists from the first run');
  assert.equal(storage.get(optOutKey), null, 'no opt-out marker unless the reader opted out');
  await drain(client());
  assert.deepEqual((await sentEvents(net.sent)).map(event => event.name), ['first_open', 'session_start']);
});

test('turning it on when it is already on changes nothing and starts the lifecycle only once', () => {
  const { handle, calls } = setup();
  assert.equal(handle.setEnabled(true), true);
  assert.equal(handle.setEnabled(true), true);
  assert.deepEqual(calls, ['start']);
});

test('a returning install keeps its id and does not report first_open again', async () => {
  const first = setup();
  await drain(first.client());
  const installId = first.storage.get(installKey);
  const second = setup({ storage: first.storage });
  assert.equal(second.handle.isEnabled(), true);
  assert.deepEqual(second.calls, ['start']);
  assert.equal(second.storage.get(installKey), installId);
  await drain(second.client());
  assert.deepEqual((await sentEvents(second.net.sent)).map(event => event.name), ['session_start']);
});

test('opting out stops the lifecycle, deletes identity and queue, and later events go nowhere', async () => {
  const { handle, net, calls, storage, client } = setup();
  handle.feature('search');
  assert.equal(handle.setEnabled(false), false);
  assert.equal(handle.isEnabled(), false);
  assert.deepEqual(calls, ['start', 'stop']);
  assert.equal(storage.get(queueKey), null);
  assert.equal(storage.get(installKey), null);
  assert.equal(storage.get(optOutKey), '1');
  const before = net.sent.length;
  handle.feature('audio_play');
  await drain(client());
  assert.equal(net.sent.length, before);
});

test('an opt-out stays off after a restart: no lifecycle, no identity, no network', async () => {
  const first = setup();
  first.handle.setEnabled(false);
  const restarted = setup({ storage: first.storage });
  assert.equal(restarted.handle.available, true);
  assert.equal(restarted.handle.isEnabled(), false);
  assert.deepEqual(restarted.calls, []);
  assert.equal(restarted.storage.get(installKey), null);
  restarted.handle.feature('audio_play');
  await drain(restarted.client());
  assert.equal(restarted.net.sent.length, 0);
});

test('opting out wipes a queue that failed to send, so nothing unsent survives', async () => {
  const net = fakeFetch(() => new Response('', { status: 503 }));
  const { handle, storage, client } = setup({ fetch: net.fetch });
  await drain(client(), 1);
  assert.ok(net.sent.length >= 1, 'the send failed and events stayed queued');
  assert.ok(storage.get(queueKey));
  handle.setEnabled(false);
  assert.equal(storage.get(queueKey), null);
});

test('turning it back on after an opt-out creates a fresh identity and reports first_open', async () => {
  const { handle, storage, client, net, calls } = setup();
  const firstInstall = storage.get(installKey);
  handle.setEnabled(false);
  assert.equal(handle.setEnabled(true), true);
  const secondInstall = storage.get(installKey);
  assert.ok(firstInstall && secondInstall && firstInstall !== secondInstall);
  assert.equal(storage.get(optOutKey), null);
  assert.deepEqual(calls, ['start', 'stop', 'start']);
  await drain(client());
  const installs = new Set((await sentEvents(net.sent)).filter(event => event.name === 'first_open').map(event => event.install_id));
  assert.ok(installs.has(secondInstall));
});

test('a Do Not Track / Global Privacy Control signal keeps it off, wipes leftovers and refuses to turn it on', () => {
  const storage = new MemoryStorage();
  storage.set(installKey, 'a-previous-install');
  storage.set(queueKey, '[]');
  const { handle, calls, net } = setup({ storage, blocked: true });
  assert.equal(handle.available, true);
  assert.equal(handle.blocked, true);
  assert.equal(handle.isEnabled(), false);
  assert.equal(handle.setEnabled(true), false);
  assert.deepEqual(calls, []);
  assert.equal(storage.get(installKey), null);
  assert.equal(storage.get(queueKey), null);
  assert.equal(net.sent.length, 0);
});

test('the signal never makes the reader\'s choice for them: without it the default applies again', () => {
  const storage = new MemoryStorage();
  const blocked = setup({ storage, blocked: true });
  assert.equal(blocked.handle.setEnabled(false), false);
  assert.equal(storage.get(optOutKey), null, 'blocked never writes the opt-out marker');
  const later = setup({ storage });
  assert.equal(later.handle.isEnabled(), true);
});

test('an explicit opt-out is kept even while the signal is present', () => {
  const first = setup();
  first.handle.setEnabled(false);
  const blocked = setup({ storage: first.storage, blocked: true });
  assert.equal(blocked.handle.isEnabled(), false);
  assert.equal(first.storage.get(optOutKey), '1');
  assert.equal(setup({ storage: first.storage }).handle.isEnabled(), false);
});

test('only allowlisted features are recorded, each at most once per run, and never with content', async () => {
  const { handle, client, net } = setup();
  handle.feature('search');
  handle.feature('search');
  handle.feature('audio_play');
  handle.feature('mn1' as never);
  handle.feature('tứ niệm xứ' as never);
  await drain(client());
  const features = (await sentEvents(net.sent)).filter(event => event.name === 'feature_used').map(event => event.props.feature);
  assert.deepEqual(features, ['search', 'audio_play']);
});

test('after an opt-out no feature is recorded', async () => {
  const { handle, client, net } = setup();
  await drain(client());
  const before = net.sent.length;
  handle.setEnabled(false);
  handle.feature('search');
  handle.feature('audio_play');
  await drain(client());
  assert.equal(net.sent.length, before);
});

test('storage that fails cannot enable telemetry: it starts off and stays off', () => {
  const storage = new MemoryStorage();
  storage.set = () => { throw new Error('Quota exceeded'); };
  const { handle, calls, net } = setup({ storage });
  assert.equal(handle.isEnabled(), false);
  assert.equal(handle.setEnabled(true), false);
  assert.deepEqual(calls, []);
  assert.equal(net.sent.length, 0);
});

test('dispose stops listeners without recording an opt-out', () => {
  const { handle, calls, storage } = setup();
  handle.dispose();
  assert.deepEqual(calls, ['start', 'stop']);
  assert.equal(storage.get(optOutKey), null);
});
