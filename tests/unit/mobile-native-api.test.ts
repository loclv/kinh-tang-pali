import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// These two facts come from the native libraries, not from our logic, so no unit test of
// playback-core or reader-session can see them. Both shipped broken in build 1.
const source = (path: string): string => readFileSync(new URL(`../../apps/mobile/${path}`, import.meta.url), 'utf8');

test('the single-file player changes speed through setPlaybackRate, not the property', () => {
  // expo-audio on iOS declares AudioPlayer.playbackRate without a setter (AudioModule.swift),
  // so `player.playbackRate = rate` threw and every single-file reading failed to start.
  // AudioPlaylist does have a setter on both platforms.
  const playback = source('src/usePlayback.ts');
  assert.ok(!/\bplayer\.playbackRate\s*=/.test(playback), 'assigning player.playbackRate throws on iOS');
  assert.ok(playback.includes('player.setPlaybackRate(rate)'));
});

test('the shipped app mounts the native offline reader on the main reading path', () => {
  const app = source('App.tsx');
  assert.match(app, /import \{ NativeReaderScreen, type NativeReaderHandle \} from '\.\/src\/NativeReaderScreen';/);
  assert.ok(app.includes('<NativeReaderScreen'), 'main navigation must mount the native database-backed reader');
  assert.ok(!app.includes('ReaderView'), 'the retired WebView reader must not re-enter the mobile app');
});
