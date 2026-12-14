import assert from 'node:assert/strict';
import { randomBytes, webcrypto } from 'node:crypto';
import test from 'node:test';
import vector from '../../../tests/helpers/telemetry-vector.json' with { type: 'json' };
import { Telemetry, fromBase64Url, sealEnvelope, type CryptoLike } from '../../../src/lib/telemetry/client';
import { createNativeCrypto, uuidV4 } from '../src/telemetry-crypto';
import { APP, ENDPOINT, MemoryStorage, TEST_KEY, UUID_V4, decryptBody, drain, fakeFetch, sentEvents } from '../../../tests/helpers/telemetry';

// Hermes has no WebCrypto AES-GCM, so the app seals with a pure JS adapter. These tests run it under Node against
// the real WebCrypto and the telemetry service's cross-language vector.
const native = createNativeCrypto({ getRandomBytes: count => new Uint8Array(randomBytes(count)) });
const web = webcrypto as unknown as CryptoLike;

test('the pure JS adapter reproduces the service vector byte for byte', async () => {
  const sealed = await sealEnvelope(native, vector.key, vector.kid, fromBase64Url(vector.nonce), new TextEncoder().encode(vector.plaintext));
  assert.deepEqual(sealed, { v: 1, kid: 'vector', nonce: vector.nonce, ciphertext: vector.ciphertext });
});

test('it agrees with WebCrypto for many payload sizes, nonces and associated data', async () => {
  for (const size of [0, 1, 15, 16, 17, 31, 32, 33, 255, 1000, 16384]) {
    const key = base64(randomBytes(32));
    const nonce = new Uint8Array(randomBytes(12));
    const plaintext = new Uint8Array(randomBytes(size));
    const kid = `k${size}`;
    assert.deepEqual(await sealEnvelope(native, key, kid, nonce, plaintext), await sealEnvelope(web, key, kid, nonce, plaintext), `size ${size}`);
  }
});

test('a client running on the adapter produces batches the service can open', async () => {
  const net = fakeFetch();
  const client = new Telemetry({
    endpoint: ENDPOINT, key: TEST_KEY, app: 'io.github.streamentry.kinhtangpali', platform: 'ios', environment: 'production',
    storage: new MemoryStorage(), crypto: native, fetch: net.fetch, enabled: true, version: '1.0.5', os: '18.1', device: 'phone', locale: 'vi',
  });
  client.foreground();
  client.track('feature_used', { feature: 'audio_play' });
  await drain(client);
  const events = await sentEvents(net.sent);
  assert.deepEqual(events.map(event => event.name), ['first_open', 'session_start', 'feature_used']);
  for (const event of events) assert.match(event.id, UUID_V4);
  const batch = await decryptBody(net.sent[0].body);
  assert.equal(batch.platform, 'ios');
  assert.equal(batch.os, '18.1');
  assert.notEqual(APP, batch.app);
});

test('UUIDs are lowercase version 4 with the RFC 4122 variant and come from the injected random source', () => {
  assert.equal(uuidV4(new Uint8Array(16)), '00000000-0000-4000-8000-000000000000');
  assert.equal(uuidV4(new Uint8Array(16).fill(255)), 'ffffffff-ffff-4fff-bfff-ffffffffffff');
  for (let index = 0; index < 50; index++) assert.match(native.randomUUID(), UUID_V4);
  assert.notEqual(native.randomUUID(), native.randomUUID());
  assert.throws(() => uuidV4(new Uint8Array(15)));
});

test('getRandomValues fills the whole array from the native source and rejects a short source', () => {
  const filled = native.getRandomValues(new Uint8Array(12));
  assert.equal(filled.length, 12);
  assert.ok(filled.some(byte => byte !== 0));
  const broken = createNativeCrypto({ getRandomBytes: () => new Uint8Array(3) });
  assert.throws(() => broken.getRandomValues(new Uint8Array(12)));
});

test('only the exact AES-GCM shape the client uses is supported', async () => {
  const key = await native.subtle.importKey('raw', new Uint8Array(32), 'AES-GCM', false, ['encrypt']);
  const base = { name: 'AES-GCM' as const, iv: new Uint8Array(12), additionalData: new Uint8Array(0), tagLength: 128 as const };
  await assert.rejects(native.subtle.encrypt({ ...base, iv: new Uint8Array(8) }, key, new Uint8Array(1)));
  await assert.rejects(native.subtle.encrypt({ ...base, tagLength: 96 as never }, key, new Uint8Array(1)));
  await assert.rejects(native.subtle.importKey('raw', new Uint8Array(16), 'AES-GCM', false, ['encrypt']));
  await assert.rejects(native.subtle.encrypt(base, { not: 'a key' }, new Uint8Array(1)));
});

function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
