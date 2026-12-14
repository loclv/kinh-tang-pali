import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEnvironment, parseTelemetryConfig } from '../../src/lib/telemetry/config';
import { TEST_KEY } from '../helpers/telemetry';

const good = { endpoint: 'https://telemetry.runlumi.app', key: TEST_KEY, kid: 'v1' };

test('a complete configuration is normalized', () => {
  assert.deepEqual(parseTelemetryConfig(good), { endpoint: 'https://telemetry.runlumi.app', key: TEST_KEY, kid: 'v1' });
  assert.deepEqual(parseTelemetryConfig({ ...good, endpoint: ' https://telemetry.runlumi.app/ ', kid: undefined }),
    { endpoint: 'https://telemetry.runlumi.app', key: TEST_KEY, kid: 'v1' });
  assert.equal(parseTelemetryConfig({ ...good, endpoint: 'https://example.org/base//' })?.endpoint, 'https://example.org/base');
});

test('anything missing or malformed makes telemetry a silent no-op (null)', () => {
  assert.equal(parseTelemetryConfig({}), null);
  assert.equal(parseTelemetryConfig({ endpoint: good.endpoint }), null);
  assert.equal(parseTelemetryConfig({ key: TEST_KEY }), null);
  assert.equal(parseTelemetryConfig({ ...good, endpoint: '' }), null);
  assert.equal(parseTelemetryConfig({ ...good, endpoint: 42 }), null);
  assert.equal(parseTelemetryConfig({ ...good, key: undefined }), null);
});

test('only HTTPS endpoints without credentials, query or hash are accepted', () => {
  for (const endpoint of ['http://telemetry.runlumi.app', 'ftp://x.test', 'telemetry.runlumi.app', 'https://u:p@x.test',
    'https://x.test/?a=1', 'https://x.test/#a', 'javascript:alert(1)', 'https://']) {
    assert.equal(parseTelemetryConfig({ ...good, endpoint }), null, endpoint);
  }
});

test('the ingestion key must be a canonical base64url encoding of 32 bytes', () => {
  assert.equal(parseTelemetryConfig({ ...good, key: TEST_KEY.slice(0, 42) }), null);
  assert.equal(parseTelemetryConfig({ ...good, key: TEST_KEY + 'A' }), null);
  assert.equal(parseTelemetryConfig({ ...good, key: TEST_KEY.slice(0, 42) + '+' }), null);
  assert.equal(parseTelemetryConfig({ ...good, key: TEST_KEY.slice(0, 42) + 'B' }), null, 'non-canonical trailing bits');
  assert.equal(parseTelemetryConfig({ ...good, key: '"' + TEST_KEY.slice(1) }), null);
  // An operator token or JSON key map pasted by mistake must not be accepted as a client key.
  assert.equal(parseTelemetryConfig({ ...good, key: '{"v1":"' + TEST_KEY + '"}' }), null);
});

test('the key id is a short safe identifier', () => {
  assert.equal(parseTelemetryConfig({ ...good, kid: 'v2' })?.kid, 'v2');
  assert.equal(parseTelemetryConfig({ ...good, kid: 'a'.repeat(33) }), null);
  assert.equal(parseTelemetryConfig({ ...good, kid: 'v 1' }), null);
});

test('environment falls back instead of accepting arbitrary names', () => {
  assert.equal(parseEnvironment('staging', 'production'), 'staging');
  assert.equal(parseEnvironment(' development ', 'production'), 'development');
  assert.equal(parseEnvironment('prod', 'production'), 'production');
  assert.equal(parseEnvironment(undefined, 'development'), 'development');
});
