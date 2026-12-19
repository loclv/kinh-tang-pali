import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import { Telemetry, type CryptoLike } from '../../src/lib/telemetry/client';
import { IDLE_MS, WebSession } from '../../src/lib/telemetry/web-session';
import { APP, ENDPOINT, FakeClock, MemoryStorage, TEST_KEY, drain, fakeFetch, sentEvents, uniqueEvents } from '../helpers/telemetry';

const key = `telemetry:v1:${APP}:production:web-session`;

/** One "page": a fresh client and session object over the same storage, as a full page load would build. */
function page(storage: MemoryStorage, clock: FakeClock, net = fakeFetch()) {
  const client = new Telemetry({
    endpoint: ENDPOINT, key: TEST_KEY, app: APP, platform: 'web', storage, enabled: true,
    crypto: webcrypto as unknown as CryptoLike, fetch: net.fetch, clock: clock.now,
  });
  const session = new WebSession(client, storage, key, clock.now);
  return { client, session, net };
}
const names = async (net: ReturnType<typeof fakeFetch>) => (await sentEvents(net.sent)).map(event => event.name);

test('navigating between pages continues one session instead of starting a new one per page', async () => {
  const storage = new MemoryStorage();
  const clock = new FakeClock();
  const all = fakeFetch();
  const first = page(storage, clock, all);
  first.session.begin();
  const sessionId = first.client.currentSession()?.session;
  for (let index = 0; index < 5; index++) {
    first.session.hide();
    clock.advance(40_000);
    const next = page(storage, clock, all);
    next.session.begin();
    assert.equal(next.client.currentSession()?.session, sessionId);
    await drain(next.client);
  }
  const events = await uniqueEvents(all.sent);
  assert.equal(events.filter(event => event.name === 'session_start').length, 1);
  assert.equal(events.filter(event => event.name === 'first_open').length, 1);
  assert.equal(events.filter(event => event.name === 'session_end').length, 0, 'no end while the reader is still around');
});

test('after the idle limit the old session is closed with its own id and last activity time, and a new one starts', async () => {
  const storage = new MemoryStorage();
  const clock = new FakeClock();
  const first = page(storage, clock);
  first.session.begin();
  const oldId = first.client.currentSession()!.session;
  const startedAt = clock.now();
  clock.advance(5 * 60_000);
  first.session.touch();
  const lastSeen = clock.now();
  first.session.hide();
  clock.advance(IDLE_MS + 1);
  const next = page(storage, clock);
  next.session.begin();
  await drain(next.client);
  const events = await uniqueEvents(next.net.sent);
  const end = events.find(event => event.name === 'session_end');
  assert.equal(end?.session_id, oldId);
  assert.equal(end?.occurred_at, lastSeen);
  assert.deepEqual(end?.props, { duration_seconds: Math.round((lastSeen - startedAt) / 1000) });
  const starts = events.filter(event => event.name === 'session_start');
  assert.equal(starts.length, 2);
  assert.ok(starts.some(event => event.session_id !== oldId));
});

test('reading across UTC midnight over several pages records active_day once', async () => {
  const storage = new MemoryStorage();
  const clock = new FakeClock(Date.UTC(2026, 11, 14, 23, 50, 0));
  const first = page(storage, clock);
  first.session.begin();
  first.session.hide();
  clock.advance(20 * 60_000);
  const second = page(storage, clock);
  second.session.begin();
  second.session.hide();
  clock.advance(60_000);
  const third = page(storage, clock);
  third.session.begin();
  await Promise.all([drain(first.client), drain(second.client), drain(third.client)]);
  const all = [first, second, third].flatMap(item => item.net.sent);
  const events = await uniqueEvents(all);
  assert.equal(events.filter(event => event.name === 'active_day').length, 1);
  assert.equal(events.filter(event => event.name === 'session_start').length, 1);
});

test('rollover while a page stays open records the new day and keeps the stored day in step', async () => {
  const storage = new MemoryStorage();
  const clock = new FakeClock(Date.UTC(2026, 11, 14, 23, 59, 50));
  const { client, session, net } = page(storage, clock);
  session.begin();
  clock.advance(30_000);
  session.rollover();
  assert.equal(JSON.parse(storage.get(key)!).day, '2026-12-15');
  await drain(client);
  assert.deepEqual((await names(net)).filter(name => name === 'active_day'), ['active_day']);
});

test('a tab that sat hidden past the idle limit starts a fresh session when it is used again', async () => {
  const storage = new MemoryStorage();
  const clock = new FakeClock();
  const { client, session, net } = page(storage, clock);
  session.begin();
  const oldId = client.currentSession()!.session;
  session.hide();
  clock.advance(IDLE_MS + 60_000);
  session.touch();
  assert.notEqual(client.currentSession()?.session, oldId);
  await drain(client);
  const events = await sentEvents(net.sent);
  assert.equal(events.filter(event => event.name === 'session_end' && event.session_id === oldId).length, 1);
  assert.equal(events.filter(event => event.name === 'session_start').length, 2);
});

test('a second tab follows the session another tab already rotated instead of forking it', () => {
  const storage = new MemoryStorage();
  const clock = new FakeClock();
  const tabA = page(storage, clock);
  tabA.session.begin();
  const tabB = page(storage, clock);
  tabB.session.begin();
  assert.equal(tabB.client.currentSession()?.session, tabA.client.currentSession()?.session);
  clock.advance(IDLE_MS + 1);
  tabB.session.touch();
  const rotated = tabB.client.currentSession()!.session;
  clock.advance(1000);
  tabA.session.touch();
  assert.equal(tabA.client.currentSession()?.session, rotated);
});

test('a damaged or future-dated record is ignored and replaced', async () => {
  for (const raw of ['not json', '{}', JSON.stringify({ id: 'x', startedAt: 1, lastSeen: 2, day: '2026-12-14' }),
    JSON.stringify({ id: '11111111-1111-4111-8111-111111111111', startedAt: 1, lastSeen: Date.UTC(2030, 0, 1), day: '2026-12-14' })]) {
    const storage = new MemoryStorage();
    storage.set(key, raw);
    const clock = new FakeClock();
    const { client, session } = page(storage, clock);
    assert.doesNotThrow(() => session.begin());
    assert.notEqual(client.currentSession()?.session, '11111111-1111-4111-8111-111111111111');
    assert.equal(JSON.parse(storage.get(key)!).id, client.currentSession()?.session);
  }
});

test('clearing forgets the session so a later opt-in starts clean', () => {
  const storage = new MemoryStorage();
  const clock = new FakeClock();
  const { session } = page(storage, clock);
  session.begin();
  assert.ok(storage.get(key));
  session.clear();
  assert.equal(storage.get(key), null);
});

test('hiding an idle tab remembers the last activity, not the moment it was hidden', async () => {
  const storage = new MemoryStorage();
  const clock = new FakeClock();
  const first = page(storage, clock);
  first.session.begin();
  const activeAt = clock.now();
  clock.advance(20 * 60_000);
  first.session.hide();
  assert.equal(JSON.parse(storage.get(key)!).lastSeen, activeAt);
  first.session.markActive();
  first.session.hide();
  assert.equal(JSON.parse(storage.get(key)!).lastSeen, clock.now());
});

test('a session whose last activity is older than the 7 day prune window is dropped without a session_end', async () => {
  const storage = new MemoryStorage();
  const clock = new FakeClock();
  const first = page(storage, clock);
  first.session.begin();
  first.session.hide();
  await drain(first.client);
  clock.advance(8 * 24 * 3600_000);
  const next = page(storage, clock);
  next.session.begin();
  await drain(next.client);
  const events = await uniqueEvents(next.net.sent);
  assert.equal(events.filter(event => event.name === 'session_end').length, 0);
  assert.equal(events.filter(event => event.name === 'telemetry_queue_loss').length, 0);
  assert.equal(events.filter(event => event.name === 'session_start').length, 1);
});
