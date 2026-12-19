import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BRIDGE_VERSION, COMPANION_USER_AGENT, MAX_BRIDGE_MESSAGE_LENGTH, READER_SIZES,
  isCompanionUserAgent, isNativeTrack, isReadingPosition, isTrustedPageUrl,
  normalizePageUrl, parseAudioManifest, parseWebMessage, shouldRestorePosition, trackKey,
  type WebMessage,
} from '../../src/lib/native/protocol';
import { reading, siteUrl, track } from '../helpers/mobile';

const page = (uid = 'mn1') => ({ url: reading(uid).pageUrl, title: `Kinh ${uid}`, uid });
const readyMessage = (): WebMessage => ({
  v: BRIDGE_VERSION, sessionId: 'document-1', page: page(), type: 'ready',
});
const rawMessage = (message: unknown) => JSON.stringify(message);
const baseTrack = track();

test('bridge constants, companion user-agent matching, and canonical page normalization', () => {
  assert.equal(BRIDGE_VERSION, 1);
  assert.equal(MAX_BRIDGE_MESSAGE_LENGTH, 4 * 1024 * 1024);
  assert.deepEqual(READER_SIZES, [0.9, 1, 1.1, 1.2, 1.35]);
  assert.equal(isCompanionUserAgent(`Mozilla/5.0 ${COMPANION_USER_AGENT} ReactNativeWebView`), true);
  assert.equal(isCompanionUserAgent('KinhTangPali/0.10'), false);
  assert.equal(isCompanionUserAgent(null), false);
  assert.equal(normalizePageUrl(`${reading().pageUrl}?source=share#mn1:1.2`), reading().pageUrl);
  assert.throws(() => normalizePageUrl('not a URL'));
});

test('trusted URLs require the same origin and site path without encoded path separators', () => {
  assert.equal(isTrustedPageUrl(siteUrl), true);
  assert.equal(isTrustedPageUrl(`${siteUrl}sutta/mn/mn1/`), true);
  assert.equal(isTrustedPageUrl('https://streamentry.github.io/kinh-tang-pali'), true);
  for (const value of [
    null, '', 'file:///kinh-tang-pali/sutta/mn/mn1/',
    'https://user@streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/',
    'https://:password@streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/',
    `https://streamentry.github.io/kinh-tang-pali/${'a'.repeat(8_200)}`,
    'https://streamentry.github.io/other/sutta/mn/mn1/',
    'https://sibling.github.io/kinh-tang-pali/sutta/mn/mn1/',
    'https://streamentry.github.io/kinh-tang-pali-evil/sutta/mn/mn1/',
    'https://streamentry.github.io/kinh-tang-pali/%2fadmin/',
    'https://streamentry.github.io/kinh-tang-pali/%5Cadmin/',
    'https://streamentry.github.io/kinh-tang-pali/%00admin/',
    'not a URL',
  ]) assert.equal(isTrustedPageUrl(value), false, String(value));
  assert.equal(isTrustedPageUrl(`${siteUrl}sutta/mn/mn1/`, 'not a URL'), false);
  assert.equal(isTrustedPageUrl('http://example.test/base/sutta/mn/mn1/', 'http://example.test/base/'), true);
});

test('reading positions validate every bounded field and optional trusted origin', () => {
  const valid = reading();
  assert.equal(isReadingPosition(valid), true);
  assert.equal(isReadingPosition(valid, siteUrl), true);
  assert.equal(isReadingPosition({ ...valid, pageUrl: `${siteUrl}sutta/mn/mn1/?q=1#top` }, siteUrl), true);

  const invalid: unknown[] = [
    null, [], { ...valid, pageUrl: 'file:///tmp/book' },
    { ...valid, pageUrl: 'https://example.org/kinh-tang-pali/sutta/mn/mn1/' },
    { ...valid, title: '' }, { ...valid, title: 'x'.repeat(2_001) },
    { ...valid, uid: 'MN1' }, { ...valid, uid: null, segmentId: 'bad' },
    { ...valid, segmentId: 'mn1:foo' }, { ...valid, segmentId: 'mn2:1.2' },
    { ...valid, segmentId: 'x'.repeat(241) },
    { ...valid, segmentOffset: -0.01 }, { ...valid, segmentOffset: 1.01 },
    { ...valid, scrollRatio: Number.NaN }, { ...valid, scrollRatio: 1.01 },
    { ...valid, mode: 'audio' }, { ...valid, column: 'unknown' },
    { ...valid, textSize: -1 }, { ...valid, textSize: READER_SIZES.length },
    { ...valid, textSize: 1.5 }, { ...valid, textSize: '2' },
  ];
  for (const value of invalid) assert.equal(isReadingPosition(value, siteUrl), false, JSON.stringify(value));
  assert.equal(isReadingPosition({ ...valid, uid: null, segmentId: null }), true);
  assert.equal(isReadingPosition({ ...valid, uid: null, segmentId: 'mn1:1.2' }), true);
  assert.equal(isReadingPosition({ ...valid, column: null }), true);
});

test('native tracks require safe Pāli audio metadata and a consistent optional part sequence', () => {
  assert.equal(isNativeTrack(baseTrack), true);
  assert.equal(isNativeTrack(baseTrack, siteUrl), true);
  assert.equal(isNativeTrack({ ...baseTrack, version: { ...baseTrack.version, id: 'english-standard', label: 'English', kind: 'english' } }), true);
  assert.equal(isNativeTrack({ ...baseTrack, version: { ...baseTrack.version, id: 'children', label: 'Children', kind: 'explanation' } }), true);
  const parts = [
    { url: 'https://audio.example.org/mn1-part1.mp3', duration_seconds: 60 },
    { url: 'https://audio.example.org/mn1-part2.mp3', duration_seconds: 60 },
  ];
  assert.equal(isNativeTrack({ ...baseTrack, version: { ...baseTrack.version, url: parts[0].url, parts } }), true);

  const invalid: unknown[] = [
    null,
    { ...baseTrack, uid: 'MN1' },
    { ...baseTrack, title: '' },
    { ...baseTrack, pageUrl: 'https://example.org/elsewhere' },
    { ...baseTrack, pageUrl: 'https://user@audio.example.org/mn1/' },
    { ...baseTrack, version: 'invalid' },
    { ...baseTrack, version: { ...baseTrack.version, id: 'other' } },
    { ...baseTrack, version: { ...baseTrack.version, label: '' } },
    { ...baseTrack, version: { ...baseTrack.version, description: null } },
    { ...baseTrack, version: { ...baseTrack.version, description: 'x'.repeat(8_001) } },
    { ...baseTrack, version: { ...baseTrack.version, kind: 'english' } },
    { ...baseTrack, version: { ...baseTrack.version, id: 'english-standard', kind: 'sutta' } },
    { ...baseTrack, version: { ...baseTrack.version, url: '' } },
    { ...baseTrack, version: { ...baseTrack.version, url: 'http://audio.example.org/mn1.mp3' } },
    { ...baseTrack, version: { ...baseTrack.version, url: 'https://audio.example.org/mn1.m4a' } },
    { ...baseTrack, version: { ...baseTrack.version, duration_seconds: 0 } },
    { ...baseTrack, version: { ...baseTrack.version, duration_seconds: 30 * 24 * 3600 + 1 } },
    { ...baseTrack, version: { ...baseTrack.version, start_seconds: -1 } },
    { ...baseTrack, version: { ...baseTrack.version, start_seconds: 121 } },
    { ...baseTrack, version: { ...baseTrack.version, scripture_start_seconds: -1 } },
    { ...baseTrack, version: { ...baseTrack.version, scripture_start_seconds: 121 } },
    { ...baseTrack, version: { ...baseTrack.version, review_status: 'draft' } },
    { ...baseTrack, version: { ...baseTrack.version, parts: [] } },
    { ...baseTrack, version: { ...baseTrack.version, parts: [parts[0]] } },
    { ...baseTrack, version: { ...baseTrack.version, parts: Array(10_001).fill(parts[0]) } },
    { ...baseTrack, version: { ...baseTrack.version, parts: [null, parts[1]] } },
    { ...baseTrack, version: { ...baseTrack.version, parts: Array(10_001).fill(parts[0]) } },
    { ...baseTrack, version: { ...baseTrack.version, parts: [null, parts[1]] } },
    { ...baseTrack, version: { ...baseTrack.version, url: parts[1].url, parts } },
    { ...baseTrack, version: { ...baseTrack.version, parts: [parts[0], parts[0]] } },
    { ...baseTrack, version: { ...baseTrack.version, parts: [parts[0], { ...parts[1], url: 'http://audio.example.org/b.mp3' }] } },
    { ...baseTrack, version: { ...baseTrack.version, parts: [parts[0], { ...parts[1], duration_seconds: 2_000 }] } },
    { ...baseTrack, version: { ...baseTrack.version, parts: [parts[0], { ...parts[1], duration_seconds: 0.0005 }] } },
    { ...baseTrack, version: { ...baseTrack.version, parts: [parts[0], { ...parts[1], duration_seconds: 59 }] } },
  ];
  for (const value of invalid) assert.equal(isNativeTrack(value, siteUrl), false);
  const noHttpsStart = { ...baseTrack, version: { ...baseTrack.version, start_seconds: '10' } };
  assert.equal(isNativeTrack(noHttpsStart), false);
});

test('track keys bind version, source, duration, and all ordered parts', () => {
  const original = trackKey(baseTrack);
  assert.equal(trackKey({ ...baseTrack, title: 'Localized title' }), original);
  assert.notEqual(trackKey({ ...baseTrack, uid: 'mn2' }), original);
  assert.notEqual(trackKey({ ...baseTrack, version: { ...baseTrack.version, url: 'https://audio.example.org/other.mp3' } }), original);
  assert.notEqual(trackKey({ ...baseTrack, version: { ...baseTrack.version, duration_seconds: 121 } }), original);
  const parts = [
    { url: 'https://audio.example.org/a.mp3', duration_seconds: 60 },
    { url: 'https://audio.example.org/b.mp3', duration_seconds: 60 },
  ];
  const multipart = { ...baseTrack, version: { ...baseTrack.version, url: parts[0].url, parts } };
  assert.notEqual(trackKey(multipart), trackKey({ ...multipart, version: { ...multipart.version, parts: [...parts].reverse() } }));
});

test('audio manifests bind the sutta route and require one original recording', () => {
  const manifest = {
    v: BRIDGE_VERSION, uid: 'mn1', title: 'The Root of All Things', pagePath: '/sutta/mn/mn1/',
    versions: [baseTrack.version],
  };
  const manifestTrack = { ...baseTrack, title: manifest.title };
  const canonicalManifest = { ...manifest, pagePath: '/kinh-tang-pali/sutta/mn/mn1/' };
  assert.deepEqual(parseAudioManifest(canonicalManifest), [manifestTrack]);
  assert.deepEqual(parseAudioManifest(canonicalManifest, siteUrl, 'mn1'), [manifestTrack]);
  assert.equal(parseAudioManifest(canonicalManifest, siteUrl, 'mn2'), null);
  assert.equal(parseAudioManifest(canonicalManifest, 'not a URL'), null);

  const invalid = [
    null,
    { ...manifest, v: 2 },
    { ...manifest, uid: 'MN1' },
    { ...manifest, uid: 'mn2' },
    { ...manifest, title: '' },
    { ...manifest, pagePath: 'sutta/mn/mn1/' },
    { ...canonicalManifest, pagePath: '/kinh-tang-pali/sutta/mn/mn2/' },
    { ...manifest, pagePath: '/other/mn1/' },
    { ...manifest, versions: [] },
    { ...manifest, versions: [baseTrack.version, baseTrack.version] },
    { ...manifest, versions: [{ ...baseTrack.version, id: 'children' }] },
    { ...canonicalManifest, versions: [{ ...baseTrack.version, id: 'children', kind: 'explanation' }] },
    { ...canonicalManifest, versions: [{ ...baseTrack.version, url: 'http://audio.example.org/mn1.mp3' }] },
    { ...manifest, versions: Array(6).fill(baseTrack.version) },
    { ...canonicalManifest, pagePath: '//evil.example/kinh-tang-pali/sutta/mn/mn1/' },
  ];
  for (const value of invalid) assert.equal(parseAudioManifest(value), null);
});

test('web messages accept valid source-bound events and reject malformed payloads', () => {
  const ready = readyMessage();
  assert.deepEqual(parseWebMessage(rawMessage(ready)), ready);
  assert.deepEqual(parseWebMessage(rawMessage(ready), siteUrl, `${reading().pageUrl}?x=1#top`), ready);
  assert.deepEqual(parseWebMessage(rawMessage(ready), siteUrl, new URL(siteUrl).origin), ready);
  assert.equal(parseWebMessage(rawMessage(ready), siteUrl, `${siteUrl}sutta/mn/mn2/`), null);
  assert.equal(parseWebMessage(rawMessage(ready), siteUrl, 'https://sibling.github.io'), null);
  const homeReady = { ...ready, page: { ...page(), uid: null } };
  assert.deepEqual(parseWebMessage(rawMessage(homeReady)), homeReady);

  const position = reading();
  const progress: WebMessage = { ...ready, type: 'reading-progress', position };
  assert.deepEqual(parseWebMessage(rawMessage(progress)), progress);
  const homeProgress: WebMessage = {
    ...ready, page: { ...page(), uid: null }, type: 'reading-progress',
    position: { ...position, uid: null, segmentId: null },
  };
  assert.deepEqual(parseWebMessage(rawMessage(homeProgress)), homeProgress);
  assert.equal(parseWebMessage(rawMessage({ ...progress, position: { ...position, pageUrl: reading('mn2').pageUrl } })), null);
  assert.equal(parseWebMessage(rawMessage({ ...progress, page: page('mn2') })), null);

  const capture: WebMessage = { ...ready, type: 'captured', requestId: 'request-1', position: null };
  assert.deepEqual(parseWebMessage(rawMessage(capture)), capture);
  const capturedPosition: WebMessage = { ...capture, position };
  assert.deepEqual(parseWebMessage(rawMessage(capturedPosition)), capturedPosition);
  const homeCapture: WebMessage = { ...capture, page: { ...page(), uid: null }, position };
  assert.deepEqual(parseWebMessage(rawMessage(homeCapture)), homeCapture);
  assert.equal(parseWebMessage(rawMessage({ ...capture, requestId: '' })), null);
  assert.equal(parseWebMessage(rawMessage({ ...capture, position: { ...position, uid: 'mn2' } })), null);

  const audio: WebMessage = { ...ready, type: 'audio-play', track: baseTrack, startSeconds: 120, queue: [baseTrack] };
  assert.deepEqual(parseWebMessage(rawMessage(audio)), audio);
  const audioWithoutOptionalFields = { v: 1, sessionId: 'document-1', page: page(), type: 'audio-play', track: baseTrack };
  assert.deepEqual(parseWebMessage(rawMessage(audioWithoutOptionalFields)), audioWithoutOptionalFields);
  assert.equal(parseWebMessage(rawMessage({ ...audio, startSeconds: -0.1 })), null);
  assert.equal(parseWebMessage(rawMessage({ ...audio, startSeconds: 120.1 })), null);
  assert.equal(parseWebMessage(rawMessage({ ...audio, queue: [track('mn2') , { ...track('mn3'), version: { ...baseTrack.version, id: 'children', kind: 'explanation' } }] })), null);
  assert.equal(parseWebMessage(rawMessage({ ...audio, queue: [{ ...baseTrack, version: { ...baseTrack.version, url: '' } }] })), null);
  assert.equal(parseWebMessage(rawMessage({ ...audio, queue: Array(10_001).fill(baseTrack) })), null);
  assert.equal(parseWebMessage(rawMessage({ ...audio, queue: {} })), null);

  for (const value of [
    '', '{broken', 'null', '[]', rawMessage({ ...ready, v: 2 }), rawMessage({ ...ready, sessionId: '' }),
    rawMessage({ ...ready, page: null }), rawMessage({ ...ready, page: { ...page(), uid: 'MN1' } }),
    rawMessage({ ...ready, page: { ...page(), url: 'https://example.org/' } }),
    rawMessage({ ...ready, page: { ...page(), title: '' } }), rawMessage({ ...ready, type: 'unknown' }),
  ]) assert.equal(parseWebMessage(value), null, value);
  assert.equal(parseWebMessage('x'.repeat(MAX_BRIDGE_MESSAGE_LENGTH + 1)), null);
  assert.equal(parseWebMessage(null as never), null);
});

test('restore behavior honors page identity, explicit anchors, and prior interaction', () => {
  assert.equal(shouldRestorePosition(null, reading().pageUrl, false, false), false);
  assert.equal(shouldRestorePosition(reading(), `${reading().pageUrl}?from=share#top`, false, false), true);
  assert.equal(shouldRestorePosition(reading(), reading().pageUrl, true, false), false);
  assert.equal(shouldRestorePosition(reading(), reading().pageUrl, false, true), false);
  assert.equal(shouldRestorePosition(reading(), reading('mn2').pageUrl, false, false), false);
});
