import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { TELEMETRY_FEATURES } from '../../src/lib/telemetry/controller';

const read = (path: string) => readFileSync(path, 'utf8');
const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'src', 'apps/mobile', '.github', 'tests/unit'],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').filter(file => /\.(astro|ts|tsx|json|ya?ml|css|mjs|cjs)$/.test(file) && !file.includes('/offline-data/'));
const shipped = tracked.filter(file => /^(src|apps\/mobile\/(app\.config\.ts|eas\.json|src)|\.github\/workflows)\//.test(file) || file === 'apps/mobile/App.tsx');

test('every non-minimal page loads the telemetry module, which starts on its own in a configured build', () => {
  const layout = read('src/layouts/Base.astro');
  assert.match(layout, /import \{ siteTelemetry \} from '\.\.\/lib\/telemetry\/site';/);
  assert.match(layout, /siteTelemetry\(\);/);
  // Minimal pages (the app download redirect) carry no privacy link, so they must not send anything.
  assert.match(layout, /\{!minimal && <script>\s*\/\/[^\n]*\n\s*import \{ siteTelemetry \}/);
});

test('the switch exists only on the privacy page, and its text only when the build is configured', () => {
  const users = tracked.filter(file => /\.(astro|ts|tsx)$/.test(file) && !file.startsWith('tests/') && !file.startsWith('src/lib/telemetry/')
    && read(file).includes('TelemetryConsent'));
  assert.deepEqual(users.sort(), ['src/pages/privacy.astro']);
  assert.ok(tracked.includes('src/components/TelemetryConsent.astro'));
  const privacy = read('src/pages/privacy.astro');
  assert.match(privacy, /const telemetry = siteTelemetryConfig !== null;/);
  assert.equal((privacy.match(/\{telemetry && <>/g) ?? []).length, 2, 'Vietnamese and English statistics sections are both conditional');
  assert.match(privacy, /<TelemetryConsent lang="vi" \/>/);
  assert.match(privacy, /<TelemetryConsent lang="en" \/>/);
});

test('there is no consent prompt or banner: the layout and pages never render the switch outside the privacy page', () => {
  assert.ok(!read('src/layouts/Base.astro').includes('telemetry-consent'));
  assert.ok(!read('src/pages/index.astro').includes('telemetry'));
});

test('build configuration is read in exactly one website module and one app module', () => {
  const web = tracked.filter(file => file.startsWith('src/') && read(file).includes('import.meta.env.PUBLIC_TELEMETRY_'));
  assert.deepEqual(web, ['src/lib/telemetry/site.ts']);
  const app = tracked.filter(file => file.startsWith('apps/mobile/') && /\.(ts|tsx)$/.test(file) && read(file).includes('EXPO_PUBLIC_TELEMETRY_'));
  assert.ok(app.includes('apps/mobile/src/telemetry.ts'));
  for (const file of [...web, ...app]) {
    assert.ok(!/KEY\s*=\s*['"`][A-Za-z0-9_-]{20,}/.test(read(file)), `${file} must not hard-code a key`);
  }
});

test('no ingestion key, kid-map or operator secret is committed in shipped code or workflows', () => {
  for (const file of shipped.filter(file => !file.includes('/offline-data/'))) {
    const text = read(file);
    assert.ok(!/FACTORY_(KEYS|HASH_KEY|ADMIN_TOKEN)/.test(text), `${file} names a server secret`);
    // A 43-character base64url token is the shape of a 32-byte key; none belongs in client source.
    for (const line of text.split('\n').filter(line => !line.includes('google-site-verification'))) {
      for (const match of line.matchAll(/['"`]([A-Za-z0-9_-]{43})['"`]/g)) assert.fail(`${file} contains a key-shaped literal: ${match[1].slice(0, 6)}...`);
    }
  }
});

test('explicit events can only be the allowlisted feature names, never user content', () => {
  assert.deepEqual([...TELEMETRY_FEATURES], ['audio_play', 'search']);
  const calls = shipped.filter(file => !file.startsWith('src/lib/telemetry/') && /\.(astro|ts|tsx)$/.test(file))
    .flatMap(file => [...read(file).matchAll(/(?:telemetry|handle)\.(feature|track)\(([^)]*)\)/g)].map(match => ({ file, kind: match[1], arg: match[2] })));
  assert.ok(calls.length >= 1);
  for (const call of calls) {
    assert.equal(call.kind, 'feature', `${call.file} must use feature(), not track()`);
    assert.ok(TELEMETRY_FEATURES.some(name => call.arg === `'${name}'`), `${call.file}: ${call.arg}`);
  }
  const site = read('src/lib/telemetry/site.ts');
  assert.match(site, /telemetry\.feature\('audio_play'\)/);
  assert.match(site, /value === 'search' \? value : null/);
  assert.match(read('src/pages/search.astro'), /data-telemetry-feature="search"/);
});

test('the Expo app records no event with content: it reads no page, track or query data for telemetry', () => {
  const app = read('apps/mobile/App.tsx');
  const lines = app.split('\n').filter(line => line.includes('telemetry.'));
  assert.ok(lines.length >= 1);
  for (const line of lines) assert.ok(/telemetry\.feature\('(audio_play|search)'\)/.test(line) || /telemetry=\{telemetry\}/.test(line), line);
});
