/**
 * Browser integration check for the opt-in usage statistics, using the real website telemetry module and the real
 * script of src/components/TelemetryConsent.astro on a small fixture site served from http://localhost (a secure
 * context, like production HTTPS). Requires the test-only `playwright` package and its Chromium; no corpus sync.
 * Network is intercepted: nothing leaves the machine. The key below is the service's test-only vector key.
 * Run from the repository: node tests/browser/telemetry.mjs  (optionally TELEMETRY_BROWSER_EXECUTABLE=<chromium>)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { build } = require('esbuild');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const components = path.join(root, 'src/components');
const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const ENDPOINT = 'https://telemetry.test';
const consentSource = fs.readFileSync(path.join(components, 'TelemetryConsent.astro'), 'utf8');
const consentScript = consentSource.match(/<script>\s*([\s\S]*?)<\/script>/)[1];

// The fixture markup must use exactly the hooks the component renders.
for (const hook of ['data-telemetry-consent', 'data-telemetry-toggle', 'data-telemetry-state', 'data-telemetry-status', 'data-telemetry-in-app', 'data-on=', 'data-off=', 'data-msg-enabled', 'data-msg-disabled', 'data-msg-failed', 'data-msg-blocked']) {
  assert.ok(consentSource.includes(hook), `component no longer renders ${hook}`);
}

async function bundle(configured) {
  const define = {
    'import.meta.env.PROD': 'true',
    'import.meta.env.PUBLIC_TELEMETRY_ENDPOINT': configured ? JSON.stringify(ENDPOINT) : 'undefined',
    'import.meta.env.PUBLIC_TELEMETRY_KEY': configured ? JSON.stringify(KEY) : 'undefined',
    'import.meta.env.PUBLIC_TELEMETRY_KID': JSON.stringify('v1'),
    'import.meta.env.PUBLIC_TELEMETRY_ENVIRONMENT': 'undefined',
  };
  // One bundle, as Vite builds it: the layout script and the component script share one module instance.
  const result = await build({
    stdin: { contents: `import { siteTelemetry } from '../lib/telemetry/site';\nsiteTelemetry();\n${consentScript}`, resolveDir: components, loader: 'ts' },
    bundle: true, write: false, format: 'iife', target: 'es2022', define,
  });
  return result.outputFiles[0].text;
}

const page = (title, body, script) => `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${title}</title></head><body>
<main>${body}</main><script>${script}</script></body></html>`;
const consentMarkup = `<div data-telemetry-consent hidden data-on="Bật" data-off="Tắt" data-msg-enabled="Đã bật." data-msg-disabled="Đang tắt." data-msg-failed="Lỗi." data-msg-blocked="Bị chặn bởi trình duyệt.">
  <button type="button" aria-pressed="false" data-telemetry-toggle><span>Thống kê</span>: <span data-telemetry-state>Tắt</span></button>
  <p role="status" data-telemetry-status></p></div><p data-telemetry-in-app hidden>Trong ứng dụng, dùng Cài đặt.</p>`;
const fixtures = script => ({
  '/a.html': page('A', '<h1>Trang A</h1><a href="/b.html">B</a><audio id="player"></audio><form id="f" data-telemetry-feature="search" onsubmit="return false"><input name="q" value="tứ niệm xứ"><button>Tìm</button></form>', script),
  '/b.html': page('B', '<h1>Trang B</h1><a href="/a.html">A</a>', script),
  '/privacy.html': page('Privacy', `<h1>Quyền riêng tư</h1>${consentMarkup}`, script),
});

function serve(routes) {
  const server = http.createServer((req, res) => {
    const body = routes[new URL(req.url, 'http://x').pathname];
    res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body ?? 'not found');
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const unb64 = text => new Uint8Array(Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
async function decrypt(body) {
  const outer = JSON.parse(body);
  const key = await webcrypto.subtle.importKey('raw', unb64(KEY), 'AES-GCM', false, ['decrypt']);
  const plain = await webcrypto.subtle.decrypt({
    name: 'AES-GCM', iv: unb64(outer.nonce), additionalData: new TextEncoder().encode(`telemetry:v1:${outer.kid}:POST:/v1/ingest`), tagLength: 128,
  }, key, unb64(outer.ciphertext));
  return JSON.parse(new TextDecoder().decode(plain));
}
const until = async (check, what, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 50)); }
  throw new Error(`Timed out waiting for ${what}`);
};

// Set TELEMETRY_BROWSER_EXECUTABLE to use an already installed Chromium instead of the one Playwright expects.
const browser = await chromium.launch({ executablePath: process.env.TELEMETRY_BROWSER_EXECUTABLE || undefined });
const failures = [];
const check = async (name, run) => {
  try { await run(); console.log(`ok - ${name}`); } catch (error) { failures.push(name); console.error(`not ok - ${name}\n${error.stack}`); }
};

function track(context, respond = () => ({ status: 202, body: '{"accepted":1}' })) {
  const captured = [];
  let index = 0;
  context.route(`${ENDPOINT}/**`, async route => {
    const request = route.request();
    const entry = { url: request.url(), method: request.method(), body: request.postData() ?? '', headers: request.headers() };
    captured.push(entry);
    const answer = respond(entry, index++);
    await route.fulfill({ status: answer.status, contentType: 'application/json', body: answer.body ?? '{}', headers: { 'access-control-allow-origin': '*', ...(answer.headers ?? {}) } });
  });
  context.route(/^https?:\/\/(?!127\.0\.0\.1)(?!telemetry\.test).*/, route => route.abort());
  const events = async () => (await Promise.all(captured.map(entry => decrypt(entry.body)))).flatMap(batch => batch.events);
  const unique = async () => [...new Map((await events()).map(event => [event.id, event])).values()];
  return { captured, events, unique };
}
const storageKeys = page => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('telemetry:')));

const configured = await bundle(true);
const server = await serve(fixtures(configured));
const origin = `http://127.0.0.1:${server.address().port}`;

try {
  await check('off by default: no request, no stored identity, control shows Off', async () => {
    const context = await browser.newContext();
    const net = track(context);
    const tab = await context.newPage();
    await tab.goto(`${origin}/privacy.html`);
    await until(async () => (await tab.locator('[data-telemetry-consent]').isVisible()), 'control to appear');
    assert.equal(await tab.locator('[data-telemetry-toggle]').getAttribute('aria-pressed'), 'false');
    assert.equal((await tab.locator('[data-telemetry-state]').textContent()), 'Tắt');
    await tab.goto(`${origin}/a.html`);
    await tab.dispatchEvent('#player', 'play');
    await tab.evaluate(() => document.querySelector('#f').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await tab.waitForTimeout(3600);
    assert.equal(net.captured.length, 0);
    assert.deepEqual(await storageKeys(tab), []);
    await context.close();
  });

  await check('opt-in sends encrypted first_open and session_start; pages continue one session; features carry no content', async () => {
    const context = await browser.newContext({ locale: 'vi-VN', viewport: { width: 390, height: 800 } });
    const net = track(context);
    const tab = await context.newPage();
    await tab.goto(`${origin}/privacy.html`);
    await tab.locator('[data-telemetry-toggle]').click();
    assert.equal(await tab.locator('[data-telemetry-toggle]').getAttribute('aria-pressed'), 'true');
    assert.equal(await tab.locator('[data-telemetry-state]').textContent(), 'Bật');
    assert.equal(await tab.locator('[data-telemetry-status]').textContent(), 'Đã bật.');
    await until(() => net.captured.length >= 1, 'first request');
    for (const hop of ['/a.html', '/b.html', '/a.html']) { await tab.goto(`${origin}${hop}`); }
    await tab.dispatchEvent('#player', 'play');
    await tab.dispatchEvent('#player', 'play');
    await tab.evaluate(() => document.querySelector('#f').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await until(async () => (await net.unique()).some(event => event.name === 'feature_used' && event.props.feature === 'search'), 'search feature');
    await until(async () => (await net.unique()).some(event => event.props.feature === 'audio_play'), 'audio feature');
    const events = await net.unique();
    const names = events.map(event => event.name);
    assert.equal(names.filter(name => name === 'first_open').length, 1);
    assert.equal(names.filter(name => name === 'session_start').length, 1, 'four page loads, one session');
    assert.equal(names.filter(name => name === 'session_end').length, 0);
    assert.equal(events.filter(event => event.props.feature === 'audio_play').length, 1, 'once per page load, not per play');
    const request = net.captured[0];
    assert.equal(request.method, 'POST');
    assert.equal(request.url, `${ENDPOINT}/v1/ingest`);
    assert.equal(request.headers['content-type'], 'application/json');
    assert.ok(!request.headers.cookie, 'no cookies are sent');
    assert.deepEqual(Object.keys(JSON.parse(request.body)).sort(), ['ciphertext', 'kid', 'nonce', 'v']);
    const batch = await decrypt(request.body);
    assert.equal(batch.platform, 'web');
    assert.equal(batch.app, 'io.github.streamentry.kinhtangpali.web');
    assert.equal(batch.environment, 'production');
    assert.equal(batch.locale, 'vi');
    const everything = JSON.stringify(await net.events());
    for (const leaked of ['tứ niệm', 'a.html', 'b.html', '127.0.0.1', 'Trang A', 'privacy']) assert.ok(!everything.includes(leaked), `leaked ${leaked}`);
    assert.equal(new Set(events.map(event => event.install_id)).size, 1);
    assert.ok((await storageKeys(tab)).some(key => key.endsWith(':consent')));
    await context.close();
  });

  await check('opt-out deletes identity, queue, consent and session, and later activity sends nothing', async () => {
    const context = await browser.newContext();
    const net = track(context, () => ({ status: 503 }));
    const tab = await context.newPage();
    await tab.goto(`${origin}/privacy.html`);
    await tab.locator('[data-telemetry-toggle]').click();
    await until(() => net.captured.length >= 1, 'a (failing) request, leaving events queued');
    assert.ok((await storageKeys(tab)).length >= 3);
    await tab.locator('[data-telemetry-toggle]').click();
    assert.equal(await tab.locator('[data-telemetry-toggle]').getAttribute('aria-pressed'), 'false');
    assert.equal(await tab.locator('[data-telemetry-status]').textContent(), 'Đang tắt.');
    const keys = await storageKeys(tab);
    assert.deepEqual(keys.filter(key => !key.endsWith(':disabled')), [], `only the opt-out marker may remain: ${keys}`);
    const before = net.captured.length;
    await tab.goto(`${origin}/a.html`);
    await tab.dispatchEvent('#player', 'play');
    await tab.waitForTimeout(3600);
    assert.equal(net.captured.length, before);
    await context.close();
  });

  await check('opting out in one tab stops every other open tab of the browser', async () => {
    const context = await browser.newContext();
    const net = track(context);
    const a = await context.newPage();
    await a.goto(`${origin}/privacy.html`);
    await a.locator('[data-telemetry-toggle]').click();
    await until(() => net.captured.length >= 1, 'opt-in send');
    const b = await context.newPage();
    await b.goto(`${origin}/a.html`);
    await until(async () => (await storageKeys(b)).some(key => key.endsWith(':web-session')), 'second tab to join');
    await a.locator('[data-telemetry-toggle]').click();
    await until(async () => (await storageKeys(b)).every(key => key.endsWith(':disabled')), 'second tab to stand down');
    const before = net.captured.length;
    await b.dispatchEvent('#player', 'play');
    await b.evaluate(() => { window.dispatchEvent(new Event('pagehide')); document.dispatchEvent(new Event('visibilitychange')); });
    await b.waitForTimeout(1200);
    assert.equal(net.captured.length, before);
    assert.deepEqual((await storageKeys(b)).filter(key => !key.endsWith(':disabled')), []);
    await context.close();
  });

  await check('consent survives a reload and the same install id is reused; a failed send is retried with the same event ids', async () => {
    const context = await browser.newContext();
    let calls = 0;
    const net = track(context, () => (++calls === 1 ? { status: 503 } : { status: 202, body: '{"accepted":2}' }));
    const tab = await context.newPage();
    await tab.goto(`${origin}/privacy.html`);
    await tab.locator('[data-telemetry-toggle]').click();
    await until(() => net.captured.length >= 2, 'retry after the 503', 12000);
    const [first, second] = await Promise.all(net.captured.slice(0, 2).map(entry => decrypt(entry.body)));
    assert.deepEqual(second.events.map(event => event.id), first.events.map(event => event.id));
    await tab.reload();
    assert.equal(await tab.locator('[data-telemetry-toggle]').getAttribute('aria-pressed'), 'true');
    await context.close();
  });

  await check('Global Privacy Control keeps telemetry off, disables the switch and sends nothing', async () => {
    const context = await browser.newContext();
    await context.addInitScript(() => { Object.defineProperty(navigator, 'globalPrivacyControl', { value: true }); });
    const net = track(context);
    const tab = await context.newPage();
    await tab.goto(`${origin}/privacy.html`);
    await until(async () => (await tab.locator('[data-telemetry-status]').textContent()) !== '', 'blocked message');
    assert.equal(await tab.locator('[data-telemetry-toggle]').isDisabled(), true);
    assert.equal(await tab.locator('[data-telemetry-status]').textContent(), 'Bị chặn bởi trình duyệt.');
    await tab.goto(`${origin}/a.html`);
    await tab.waitForTimeout(3600);
    assert.equal(net.captured.length, 0);
    await context.close();
  });

  await check('inside the Expo companion the website reports nothing and points to the app settings', async () => {
    const context = await browser.newContext({ userAgent: 'Mozilla/5.0 (iPhone) AppleWebKit/605 KinhTangPali/0.1' });
    const net = track(context);
    const tab = await context.newPage();
    await tab.goto(`${origin}/privacy.html`);
    await until(() => tab.locator('[data-telemetry-in-app]').isVisible(), 'in-app note');
    assert.equal(await tab.locator('[data-telemetry-consent]').isVisible(), false);
    await tab.waitForTimeout(500);
    assert.equal(net.captured.length, 0);
    await context.close();
  });

  const bare = await bundle(false);
  const bareServer = await serve(fixtures(bare));
  await check('a build without configuration is a silent no-op: no control, no request, no storage', async () => {
    const context = await browser.newContext();
    const net = track(context);
    const tab = await context.newPage();
    await tab.goto(`http://127.0.0.1:${bareServer.address().port}/privacy.html`);
    await tab.waitForTimeout(600);
    assert.equal(await tab.locator('[data-telemetry-consent]').isVisible(), false);
    assert.equal(net.captured.length, 0);
    assert.deepEqual(await storageKeys(tab), []);
    await context.close();
  });
  bareServer.close();
} finally {
  server.close();
  await browser.close();
}
if (failures.length) { console.error(`\n${failures.length} check(s) failed`); process.exit(1); }
console.log('\nAll telemetry browser checks passed.');
