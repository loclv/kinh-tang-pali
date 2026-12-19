import { resolveReadingAppLink } from '../src/app-links';

const siteUrl = 'https://streamentry.github.io/kinh-tang-pali/';

test('custom and website links resolve to the canonical offline route', () => {
  expect(resolveReadingAppLink('kinhtangpali-preview://sutta/mn/mn2', siteUrl, 'kinhtangpali-preview'))
    .toBe(`${siteUrl}sutta/mn/mn2/`);
  expect(resolveReadingAppLink(`${siteUrl}sutta/kn/dhp1/?from=share#verse-1`, siteUrl, 'kinhtangpali'))
    .toBe(`${siteUrl}sutta/kn/dhp1/`);
});

test('foreign hosts, wrong schemes, unsupported collections and malformed UIDs are rejected', () => {
  for (const value of [
    'kinhtangpali-preview://sutta/xx/mn1',
    'kinhtangpali-preview://sutta/mn/MN1',
    'kinhtangpali-preview://other/mn/mn1',
    'kinhtangpali://sutta/mn/mn1',
    'https://example.org/kinh-tang-pali/sutta/mn/mn1/',
    'http://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/',
  ]) expect(resolveReadingAppLink(value, siteUrl, 'kinhtangpali-preview')).toBeNull();
});
