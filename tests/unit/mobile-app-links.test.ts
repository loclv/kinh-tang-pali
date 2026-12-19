import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveReadingAppLink, sharePublicPage } from '../../apps/mobile/src/app-links';
import { siteUrl } from '../helpers/mobile';

test('custom sutta links resolve to the shared website UID and offline route', () => {
  assert.equal(resolveReadingAppLink('kinhtangpali-preview://sutta/mn/mn2', siteUrl, 'kinhtangpali-preview'),
    `${siteUrl}sutta/mn/mn2/`);
});

test('trusted website sutta links resolve to the canonical route and drop fragments', () => {
  assert.equal(resolveReadingAppLink(`${siteUrl}sutta/kn/dhp1/?from=share#verse-1`, siteUrl, 'kinhtangpali'),
    `${siteUrl}sutta/kn/dhp1/`);
});

test('root-based sites and malformed route bases resolve safely', () => {
  const root = 'https://streamentry.github.io/';
  assert.equal(resolveReadingAppLink(`${root}sutta/mn/mn1/`, root, 'kinhtangpali'), `${root}sutta/mn/mn1/`);
  assert.equal(resolveReadingAppLink(`${siteUrl}about/`, siteUrl, 'kinhtangpali'), null);
  assert.equal(resolveReadingAppLink('not a URL', 'not a site URL', 'kinhtangpali'), null);
  assert.equal(resolveReadingAppLink('kinhtangpali://sutta/mn/mn1/', siteUrl, 'bad scheme'), null);
});

test('other hosts, schemes, collections, and malformed IDs are ignored', () => {
  for (const value of [
    'kinhtangpali-preview://sutta/xx/mn1',
    'kinhtangpali-preview://sutta/mn/MN1',
    'kinhtangpali-preview://other/mn/mn1',
    'kinhtangpali://sutta/mn/mn1',
    'https://example.org/kinh-tang-pali/sutta/mn/mn1/',
  ]) assert.equal(resolveReadingAppLink(value, siteUrl, 'kinhtangpali-preview'), null, value);
});

test('custom links with credentials, ports, queries, or fragments are ignored', () => {
  for (const value of [
    'kinhtangpali-preview://user@sutta/mn/mn1',
    'kinhtangpali-preview://user:pass@sutta/mn/mn1',
    'kinhtangpali-preview://sutta:123/mn/mn1',
    'kinhtangpali-preview://sutta/mn/mn1?source=share',
    'kinhtangpali-preview://sutta/mn/mn1#mn1:2.1',
  ]) assert.equal(resolveReadingAppLink(value, siteUrl, 'kinhtangpali-preview'), null, value);
});

test('trusted sutta shares include the canonical URL and trimmed detail', async () => {
  const messages: Array<{ title: string; message: string }> = [];
  const share = async (payload: { title: string; message: string }) => { messages.push(payload); };
  await sharePublicPage(`${siteUrl}sutta/mn/mn1/`, 'MN 1', ' Audio · Vietnamese 2026 ', siteUrl, share, () => {
    throw new Error('trusted share should not fail');
  });
  assert.deepEqual(messages, [{
    title: 'MN 1', message: `MN 1\nAudio · Vietnamese 2026\n${siteUrl}sutta/mn/mn1/`,
  }]);
});

test('untrusted share URLs never reach the native share sheet', async () => {
  let shareCalls = 0;
  let unavailableCalls = 0;
  await sharePublicPage('https://evil.example/sutta/mn/mn1/', 'MN 1', undefined, siteUrl,
    async () => { shareCalls++; }, () => { unavailableCalls++; });
  assert.equal(shareCalls, 0);
  assert.equal(unavailableCalls, 0);
});

test('native share failures invoke the unavailable callback', async () => {
  let unavailableCalls = 0;
  await sharePublicPage(`${siteUrl}sutta/mn/mn1/`, 'MN 1', undefined, siteUrl,
    async () => { throw new Error('no share target'); }, () => { unavailableCalls++; });
  assert.equal(unavailableCalls, 1);
});
