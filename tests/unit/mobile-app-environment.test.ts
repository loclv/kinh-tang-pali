import assert from 'node:assert/strict';
import test from 'node:test';
import { WEBSITE_URL } from '../../src/lib/native/protocol';
import { createMobileAppEnvironment, validateMobileAppSiteUrl } from '../../apps/mobile/src/app-environment';

test('mobile runtime normalizes the configured site and app scheme', () => {
  assert.deepEqual(createMobileAppEnvironment(undefined, undefined), {
    siteUrl: WEBSITE_URL,
    scheme: 'kinhtangpali',
  });
  assert.deepEqual(createMobileAppEnvironment('https://example.org/library', 'preview'), {
    siteUrl: 'https://example.org/library/',
    scheme: 'kinhtangpali-preview',
  });
  assert.equal(createMobileAppEnvironment('https://example.org/library///', 'production').siteUrl,
    'https://example.org/library/');
});

test('mobile runtime accepts local HTTP only during development and rejects unsafe URLs', () => {
  expectValid('https://example.org/library/', false);
  expectValid('http://127.0.0.1:4321/reader/', true);
  for (const url of ['http://example.org/', 'file:///tmp/reader', 'not a URL',
    'https://user@example.org/', 'https://user:pass@example.org/', 'https://example.org/?from=app', 'https://example.org/#reader']) {
    assert.throws(() => validateMobileAppSiteUrl(url, false));
  }
  assert.throws(() => validateMobileAppSiteUrl('http://example.org/', false), /HTTPS/);
});

function expectValid(url: string, development: boolean) {
  assert.doesNotThrow(() => validateMobileAppSiteUrl(url, development));
}
