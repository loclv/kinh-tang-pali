import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { NATIVE_TELEMETRY_APP, nativeTelemetryConfig, nativeTelemetryEnvironment } from '../../apps/mobile/src/telemetry-config';
import { TEST_KEY } from '../helpers/telemetry';

const appConfig = fileURLToPath(new URL('../../apps/mobile/app.config.ts', import.meta.url));
const applicationId = (variant: 'production' | 'preview') => JSON.parse(execFileSync(process.execPath, [
  '--import', 'tsx', '--input-type=module', '-e',
  `const m = await import(${JSON.stringify(appConfig)}); const c = m.default?.default ?? m.default; console.log(JSON.stringify(c.ios.bundleIdentifier));`,
], { env: { ...process.env, EXPO_PUBLIC_APP_VARIANT: variant, EAS_BUILD_PROFILE: '' }, encoding: 'utf8' })) as string;

test('the telemetry app id is the production bundle identifier, lowercase', () => {
  assert.equal(NATIVE_TELEMETRY_APP, applicationId('production'));
  assert.equal(NATIVE_TELEMETRY_APP, NATIVE_TELEMETRY_APP.toLowerCase());
  assert.equal(applicationId('preview'), `${NATIVE_TELEMETRY_APP}.preview`);
});

test('environment separates development and preview builds from production', () => {
  assert.equal(nativeTelemetryEnvironment({ dev: false, variant: undefined, override: undefined }), 'production');
  assert.equal(nativeTelemetryEnvironment({ dev: false, variant: 'production', override: undefined }), 'production');
  assert.equal(nativeTelemetryEnvironment({ dev: false, variant: 'preview', override: undefined }), 'staging');
  assert.equal(nativeTelemetryEnvironment({ dev: true, variant: 'production', override: undefined }), 'development');
  assert.equal(nativeTelemetryEnvironment({ dev: true, variant: undefined, override: 'staging' }), 'staging');
  assert.equal(nativeTelemetryEnvironment({ dev: false, variant: undefined, override: 'nonsense' }), 'production');
});

test('the app configuration is validated like the website: missing or malformed means no telemetry', () => {
  assert.equal(nativeTelemetryConfig({}), null);
  assert.equal(nativeTelemetryConfig({ endpoint: 'http://telemetry.runlumi.app', key: TEST_KEY }), null);
  assert.deepEqual(nativeTelemetryConfig({ endpoint: 'https://telemetry.runlumi.app', key: TEST_KEY }),
    { endpoint: 'https://telemetry.runlumi.app', key: TEST_KEY, kid: 'v1' });
});

test('the native glue reads every EXPO_PUBLIC variable literally so Metro can inline it, and never an operator secret', () => {
  const source = readFileSync(fileURLToPath(new URL('../../apps/mobile/src/telemetry.ts', import.meta.url)), 'utf8');
  for (const name of ['ENDPOINT', 'KEY', 'KID', 'ENVIRONMENT']) assert.ok(source.includes(`process.env.EXPO_PUBLIC_TELEMETRY_${name}`), name);
  assert.ok(!/process\.env\[/.test(source), 'dynamic env access is not inlined by Metro');
  assert.ok(!/ADMIN|FACTORY_|SECRET/.test(source));
});
