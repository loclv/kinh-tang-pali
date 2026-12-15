import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const platformScript = readFileSync('public/scripts/app-download-platform.js', 'utf8');

function detectPlatform(userAgent: string, maxTouchPoints = 0): string {
  const document = { documentElement: { dataset: {} as Record<string, string> } };
  runInNewContext(platformScript, {
    navigator: { userAgent, maxTouchPoints },
    document,
  });
  return document.documentElement.dataset.appPlatform;
}

test('app download page routes iPhone, iPadOS and Android users to one store', () => {
  assert.equal(detectPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), 'ios');
  assert.equal(detectPlatform('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)'), 'ios');
  assert.equal(detectPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)', 5), 'ios');
  assert.equal(detectPlatform('Mozilla/5.0 (Linux; Android 15; Pixel 9)'), 'android');
});

test('desktop browsers keep both store links available', () => {
  assert.equal(detectPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'other');
});


test('the app page has one prominent CTA per store and hides only the opposite mobile CTA', () => {
  const page = readFileSync('src/pages/app.astro', 'utf8');
  const layout = readFileSync('src/layouts/Base.astro', 'utf8');
  const css = readFileSync('public/styles/global.css', 'utf8');
  assert.ok(page.includes('storeUrls.ios'));
  assert.ok(page.includes('storeUrls.android'));
  assert.ok(layout.includes("{ label: 'Ứng dụng', path: 'app/' }"));
  assert.match(css, /html\[data-app-platform="ios"\] \.app-download-page \.app-store-link--android/);
  assert.match(css, /html\[data-app-platform="android"\] \.app-download-page \.app-store-link--ios/);
});
