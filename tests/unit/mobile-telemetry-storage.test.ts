import assert from 'node:assert/strict';
import test from 'node:test';
import { ProgressStore } from '../../apps/mobile/src/storage-core';
import { MemoryBackend, reading, siteUrl } from '../helpers/mobile';

test('telemetry text records persist locally, are independent of other preferences, and can be removed', () => {
  const backend = new MemoryBackend();
  const store = new ProgressStore(backend, () => 5);
  assert.equal(store.getPreferenceText('telemetry:v1:app:production:install'), null);
  store.setPreferenceText('telemetry:v1:app:production:install', 'abc');
  store.setAppLanguage('en');
  assert.equal(new ProgressStore(backend).getPreferenceText('telemetry:v1:app:production:install'), 'abc');
  assert.equal(new ProgressStore(backend).getAppLanguage(), 'en');
  store.removePreferenceText('telemetry:v1:app:production:install');
  assert.equal(store.getPreferenceText('telemetry:v1:app:production:install'), null);
  assert.equal(store.getAppLanguage(), 'en');
});

test('telemetry identity and queue never travel in a progress backup', () => {
  const backend = new MemoryBackend();
  const store = new ProgressStore(backend, () => 5);
  store.saveReading(reading());
  store.setPreferenceText('telemetry:v1:app:production:install', 'install-id');
  store.setPreferenceText('telemetry:v1:app:production:queue', '[{"id":"x"}]');
  const exported = JSON.stringify(store.exportSnapshot());
  assert.ok(!exported.includes('install-id'));
  assert.ok(!exported.includes('telemetry'));
  const restored = new ProgressStore(new MemoryBackend());
  restored.importSnapshot(JSON.parse(exported), siteUrl);
  assert.equal(restored.getPreferenceText('telemetry:v1:app:production:install'), null);
});
