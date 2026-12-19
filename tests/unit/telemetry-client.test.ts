import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import vector from '../helpers/telemetry-vector.json' with { type: 'json' };
import { Telemetry, base64Url, fromBase64Url, sealEnvelope, utf8, type CryptoLike, type Options } from '../../src/lib/telemetry/client';
import {
  APP, ENDPOINT, FakeClock, MemoryStorage, TEST_KEY, UUID_V4, decryptBody, drain, fakeFetch, sentEvents,
} from '../helpers/telemetry';

const crypto = webcrypto as unknown as CryptoLike;
const prefix = `telemetry:v1:${APP}:production:`;

function setup(overrides: Partial<Options> = {}, respond?: Parameters<typeof fakeFetch>[0]) {
  const storage = overrides.storage ?? new MemoryStorage();
  const clock = new FakeClock();
  const net = fakeFetch(respond);
  const options: Options = {
    endpoint: ENDPOINT, key: TEST_KEY, app: APP, platform: 'web', storage, crypto, fetch: net.fetch,
    clock: clock.now, ...overrides,
  };
  return { storage: storage as MemoryStorage, clock, net, options, client: new Telemetry(options) };
}

test('the envelope matches the service vector byte for byte (fixed nonce is test only)', async () => {
  const nonce = fromBase64Url(vector.nonce);
  const sealed = await sealEnvelope(crypto, vector.key, vector.kid, nonce, new TextEncoder().encode(vector.plaintext));
  assert.deepEqual(sealed, { v: 1, kid: 'vector', nonce: vector.nonce, ciphertext: vector.ciphertext });
  assert.equal(vector.aad, 'telemetry:v1:vector:POST:/v1/ingest');
  // The service must be able to open what the client seals.
  const opened = await decryptBody(JSON.stringify(sealed), vector.key);
  assert.equal(opened.app, 'com.runlumi.vector');
});

test('base64url helpers round trip without padding', () => {
  for (const length of [0, 1, 2, 3, 12, 16, 33, 40000]) {
    const bytes = new Uint8Array(length).map((_, index) => (index * 31 + 7) % 256);
    const text = base64Url(bytes);
    assert.ok(!/[+/=]/.test(text));
    assert.deepEqual(fromBase64Url(text), bytes);
  }
});

test('the UTF-8 fallback matches TextEncoder, so a runtime without it still seals identical bytes', () => {
  for (const text of ['', 'abc', 'Evaṃ me sutaṃ', 'Kinh Tạng Pāli', '日本語', '😀 emoji', '\ud800 lone', '{"a":"b"}']) {
    assert.deepEqual(utf8(text), new TextEncoder().encode(text), text);
  }
});

test('telemetry is off unless explicitly enabled: nothing is stored, queued or sent', async () => {
  const { client, storage, net } = setup();
  client.foreground();
  client.track('feature_used', { feature: 'search' });
  client.heartbeat();
  client.background();
  await client.flush();
  assert.equal(net.sent.length, 0);
  assert.equal(storage.map.has(prefix + 'install'), false);
  assert.equal(storage.map.has(prefix + 'queue'), false);
  assert.equal(client.installationIdForPrivacy(), null);
});

test('enabling creates a random install id, first_open and a session, and ids are v4 UUIDs', async () => {
  const { client, net, storage } = setup({ enabled: true });
  client.foreground();
  await client.flush();
  const events = await sentEvents(net.sent);
  assert.deepEqual(events.map(event => event.name), ['first_open', 'session_start']);
  for (const event of events) {
    assert.match(event.id, UUID_V4);
    assert.match(event.install_id, UUID_V4);
  }
  assert.match(events[1].session_id, UUID_V4);
  assert.equal(events[0].session_id, '');
  assert.equal(new Set(events.map(event => event.id)).size, 2);
  assert.equal(storage.get(prefix + 'install'), events[0].install_id);
  assert.equal(events[0].occurred_at, 1797249600000);
});

test('a second launch keeps the install id and does not repeat first_open', async () => {
  const first = setup({ enabled: true });
  first.client.foreground();
  await first.client.flush();
  const second = setup({ enabled: true, storage: first.storage });
  second.client.foreground();
  await second.client.flush();
  const names = (await sentEvents(second.net.sent)).map(event => event.name);
  assert.deepEqual(names, ['session_start']);
  assert.equal(second.client.installationIdForPrivacy(), first.client.installationIdForPrivacy());
});

test('the wire payload carries only identifiers, names, timestamps and coarse metadata', async () => {
  const { client, net } = setup({ enabled: true, version: '1.0.5', os: '18.1', device: 'phone', locale: 'vi' });
  client.foreground();
  client.track('feature_used', { feature: 'audio_play' });
  await client.flush();
  const request = net.sent[0];
  assert.equal(request.url, `${ENDPOINT}/v1/ingest`);
  assert.equal(request.method, 'POST');
  assert.equal(request.headers['content-type'], 'application/json');
  assert.equal(request.credentials, 'omit');
  assert.deepEqual(Object.keys(JSON.parse(request.body)).sort(), ['ciphertext', 'kid', 'nonce', 'v']);
  assert.ok(!request.body.includes('audio_play'), 'event names must only exist inside the ciphertext');
  const batch = await decryptBody(request.body);
  assert.deepEqual(Object.keys(batch).sort(), ['app', 'device', 'environment', 'events', 'locale', 'os', 'platform', 'version']);
  assert.equal(batch.app, APP);
  assert.equal(batch.environment, 'production');
  for (const event of batch.events) {
    assert.deepEqual(Object.keys(event).sort(), ['id', 'install_id', 'metadata', 'name', 'occurred_at', 'props', 'session_id']);
  }
});

test('properties are allowlisted and user content can never reach the wire', async () => {
  const { client, net } = setup({ enabled: true });
  client.foreground();
  client.track('feature_used', {
    feature: 'search',
    query: 'tứ niệm xứ', url: 'https://example.org/sutta/mn/mn10/', title: 'Kinh Niệm Xứ', text: 'Evaṃ me sutaṃ',
    step: 'Kinh Tứ Niệm Xứ có khoảng trắng', source: 'a'.repeat(65), level: Infinity, result: true,
  });
  client.track('Not a name!');
  client.track('');
  await drain(client);
  const events = await sentEvents(net.sent);
  const used = events.find(event => event.name === 'feature_used');
  assert.deepEqual(used?.props, { feature: 'search', result: true });
  assert.equal(events.some(event => event.name === 'Not a name!'), false);
  const raw = JSON.stringify(events);
  for (const leaked of ['tứ niệm', 'example.org', 'Niệm Xứ', 'Evaṃ']) assert.ok(!raw.includes(leaked), leaked);
});

test('events keep their ids across a failed send and are delivered once after recovery', async () => {
  let attempts = 0;
  const { client, net, clock } = setup({ enabled: true }, () => (++attempts === 1 ? new Response('', { status: 503 }) : new Response('{}', { status: 202 })));
  client.foreground();
  await client.flush();
  assert.equal(net.sent.length, 1);
  clock.advance(10 * 60 * 1000);
  await client.flush();
  assert.equal(net.sent.length, 2);
  const [first, second] = await Promise.all(net.sent.map(entry => decryptBody(entry.body)));
  assert.deepEqual(second.events.map(event => event.id), first.events.map(event => event.id));
  assert.notEqual(net.sent[0].body, net.sent[1].body, 'a retry uses a fresh nonce');
  await client.flush();
  assert.equal(net.sent.length, 2, 'accepted events leave the queue');
});

test('Retry-After on 429 pauses sending until the stated time', async () => {
  const { client, net, clock } = setup({ enabled: true }, () => new Response('', { status: 429, headers: { 'retry-after': '120' } }));
  client.foreground();
  await client.flush();
  assert.equal(net.sent.length, 1);
  clock.advance(60_000);
  await client.flush();
  assert.equal(net.sent.length, 1, 'still inside Retry-After');
  clock.advance(61_000);
  await client.flush();
  assert.equal(net.sent.length, 2);
});

test('a network error backs off with growing delay instead of hammering the server', async () => {
  const { client, net, clock } = setup({ enabled: true }, () => { throw new TypeError('Network request failed'); });
  client.foreground();
  await client.flush();
  await client.flush();
  assert.equal(net.sent.length, 1, 'second flush is inside the backoff window');
  clock.advance(5_000);
  await client.flush();
  assert.equal(net.sent.length, 2);
});

test('a permanent 400 drops the batch instead of retrying forever', async () => {
  const { client, net, clock } = setup({ enabled: true }, () => new Response('', { status: 400 }));
  client.foreground();
  await client.flush();
  clock.advance(3_600_000);
  await client.flush();
  assert.equal(net.sent.length, 1);
});

test('the endpoint must be HTTPS or nothing is sent', async () => {
  const { client, net } = setup({ enabled: true, endpoint: 'http://telemetry.test' });
  client.foreground();
  await client.flush();
  assert.equal(net.sent.length, 0);
});

test('opting out clears the queue and identity and stops all sending', async () => {
  const { client, net, storage } = setup({ enabled: true }, () => new Response('', { status: 503 }));
  client.foreground();
  await client.flush();
  assert.ok(storage.get(prefix + 'queue'));
  client.setEnabled(false);
  assert.equal(storage.get(prefix + 'queue'), null);
  assert.equal(storage.get(prefix + 'install'), null);
  client.track('feature_used', { feature: 'search' });
  client.foreground();
  await client.flush();
  assert.equal(net.sent.length, 1, 'nothing after the opt-out');
  const restarted = new Telemetry({ ...setup({ storage, enabled: true }).options });
  restarted.track('feature_used', { feature: 'search' });
  await restarted.flush();
  assert.equal(net.sent.length, 1, 'a persisted opt-out beats a stale enabled flag');
});

test('opting out deletes the identity and queue even when the opt-out marker cannot be written (full store)', async () => {
  const storage = new MemoryStorage();
  const { client } = setup({ storage, enabled: true });
  client.foreground();
  assert.ok(storage.get(prefix + 'install') && storage.get(prefix + 'queue'));
  const set = storage.set.bind(storage);
  storage.set = (key, value) => { if (key === prefix + 'disabled') throw new Error('QuotaExceededError'); set(key, value); };
  client.setEnabled(false);
  assert.equal(client.isEnabled(), false);
  assert.equal(storage.get(prefix + 'install'), null, 'the id is gone although the marker failed');
  assert.equal(storage.get(prefix + 'queue'), null);
  client.track('feature_used', { feature: 'search' });
  await client.flush();
});

test('opting back in rotates identity', async () => {
  const { client } = setup({ enabled: true });
  const before = client.installationIdForPrivacy();
  client.setEnabled(false);
  client.setEnabled(true);
  assert.match(client.installationIdForPrivacy() ?? '', UUID_V4);
  assert.notEqual(client.installationIdForPrivacy(), before);
});

test('the queue is bounded to 500 events and 256 KiB', async () => {
  const bounded = setup({ enabled: true }, () => new Response('', { status: 503 }));
  for (let index = 0; index < 700; index++) bounded.client.track('feature_used', { feature: 'search' });
  const stored = JSON.parse(bounded.storage.get(prefix + 'queue') ?? '[]') as unknown[];
  assert.equal(stored.length, 500);
  assert.ok((bounded.storage.get(prefix + 'queue') ?? '').length <= 256 * 1024);

  const heavy = setup({ enabled: true, device: 'd'.repeat(60), locale: 'l'.repeat(60), build: 'b'.repeat(60) });
  for (let index = 0; index < 499; index++) heavy.client.track('feature_used', { feature: 'x'.repeat(60) });
  assert.ok(new TextEncoder().encode(heavy.storage.get(prefix + 'queue') ?? '').length <= 256 * 1024);
});

test('events older than seven days are pruned locally and reported only as a count', async () => {
  const storage = new MemoryStorage();
  const { client, net, clock } = setup({ enabled: true, storage }, () => new Response('', { status: 503 }));
  client.foreground();
  await client.flush();
  assert.equal(net.sent.length, 1);
  clock.advance(8 * 24 * 3_600_000);
  client.track('feature_used', { feature: 'search' });
  const stored = JSON.parse(storage.get(prefix + 'queue') ?? '[]') as { name: string }[];
  assert.deepEqual(stored.map(event => event.name), ['feature_used']);
  net.sent.length = 0;
  clock.advance(3_600_000);
  const healthy = new Telemetry({ ...setup({ storage, enabled: true }).options, fetch: net.fetch, clock: clock.now });
  await drain(healthy);
  assert.deepEqual((await sentEvents(net.sent)).map(event => event.name), ['feature_used']);
});

test('active_day is recorded when a running session crosses UTC midnight', async () => {
  const { client, net, clock } = setup({ enabled: true });
  clock.time = Date.UTC(2026, 11, 14, 23, 59, 30);
  client.foreground();
  client.heartbeat();
  clock.advance(60_000);
  client.heartbeat();
  client.heartbeat();
  await drain(client);
  const names = (await sentEvents(net.sent)).map(event => event.name);
  assert.deepEqual(names, ['first_open', 'session_start', 'active_day']);
});

test('session_end carries the rounded duration and the session id is cleared afterwards', async () => {
  const { client, net, clock } = setup({ enabled: true });
  client.foreground();
  clock.advance(125_400);
  client.background();
  await drain(client);
  const events = await sentEvents(net.sent);
  const end = events.find(event => event.name === 'session_end');
  assert.deepEqual(end?.props, { duration_seconds: 125 });
  assert.equal(end?.session_id, events.find(event => event.name === 'session_start')?.session_id);
  assert.equal(client.currentSession(), null);
});

test('a resumed web session continues the same id without a new session_start', async () => {
  const { client, net } = setup({ enabled: true });
  const session = '11111111-1111-4111-8111-111111111111';
  client.foreground({ session, startedAt: 1797249000000, activeDay: '2026-12-14' });
  client.track('feature_used', { feature: 'search' });
  await drain(client);
  const events = await sentEvents(net.sent);
  assert.deepEqual(events.map(event => event.name), ['first_open', 'feature_used']);
  assert.equal(events[1].session_id, session);
  assert.deepEqual(client.currentSession(), { session, startedAt: 1797249000000, activeDay: '2026-12-14' });
});

test('a stale session can be closed after the fact with its own id and time, then detached', async () => {
  const { client, net } = setup({ enabled: true });
  const stale = '22222222-2222-4222-8222-222222222222';
  client.track('session_end', { duration_seconds: 90 }, { sessionId: stale, occurredAt: 1797240000000 });
  client.foreground();
  client.detach();
  assert.equal(client.currentSession(), null);
  await client.flush();
  const events = await sentEvents(net.sent);
  const end = events.find(event => event.name === 'session_end');
  assert.equal(end?.session_id, stale);
  assert.equal(end?.occurred_at, 1797240000000);
  assert.equal(events.some(event => event.name === 'session_end' && event.session_id !== stale), false, 'detach emits nothing');
});

test('failing storage disables telemetry instead of breaking the app', async () => {
  const storage = new MemoryStorage();
  storage.set = () => { throw new Error('Disk full'); };
  const { client, net } = setup({ enabled: true, storage });
  assert.doesNotThrow(() => { client.foreground(); client.track('feature_used', { feature: 'search' }); });
  await client.flush();
  assert.equal(net.sent.length, 0);
});

test('track, foreground and flush never wait on the network', async () => {
  const { client } = setup({ enabled: true }, () => new Promise<Response>(() => { /* never settles */ }));
  const started = Date.now();
  client.foreground();
  client.track('feature_used', { feature: 'search' });
  void client.flush();
  assert.ok(Date.now() - started < 200);
  client.setEnabled(false);
});
