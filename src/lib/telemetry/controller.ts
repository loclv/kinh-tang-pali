/**
 * Consent gate shared by the website and the Expo app.
 *
 * - Off by default. The stored opt-in is read before the client exists, so a missing or revoked consent means the
 *   client is built disabled and wipes any leftover queue and install id.
 * - Without a valid build configuration nothing is created and nothing touches storage: a silent no-op.
 * - Only the allowlisted `feature_used` names below can be sent. They name a kind of action, never content: no text
 *   read, no search query, no page address, no passage id, no audio title.
 */
import { Telemetry, type CryptoLike, type Options, type Storage } from './client';
import type { TelemetryConfig, TelemetryEnvironment } from './config';

export const TELEMETRY_FEATURES = ['audio_play', 'search'] as const;
export type TelemetryFeature = (typeof TELEMETRY_FEATURES)[number];

/** Platform specific start/stop of sessions (page visibility on the web, app state on a phone). */
export interface Lifecycle {
  /** Consent is on: begin or resume the session and wire listeners. */
  start(): void;
  /** Consent is off or the page is closing: remove listeners and timers. Must not send anything. */
  stop(): void;
}

export interface TelemetryHandle {
  /** A valid build configuration exists and the runtime can encrypt. When false, show no telemetry UI. */
  readonly available: boolean;
  /** The browser sent Do Not Track or Global Privacy Control, so opting in is refused. */
  readonly blocked: boolean;
  isEnabled(): boolean;
  /** Returns the resulting state. Opting in can fail (blocked, storage error); opting out always succeeds locally. */
  setEnabled(enabled: boolean): boolean;
  /** Records that a kind of action happened, at most once per feature per handle lifetime. */
  feature(name: TelemetryFeature): void;
  dispose(): void;
}

export const NO_TELEMETRY: TelemetryHandle = Object.freeze({
  available: false, blocked: false,
  isEnabled: () => false, setEnabled: () => false, feature: () => undefined, dispose: () => undefined,
});

export interface StartOptions {
  /** Null when the build has no (valid) configuration. */
  config: TelemetryConfig | null;
  storage: Storage;
  /** Lowercase stable app id, for example the bundle identifier. */
  app: string;
  environment: TelemetryEnvironment;
  platform: Options['platform'];
  metadata?: Pick<Options, 'version' | 'os' | 'device' | 'locale' | 'screen' | 'build' | 'distribution'>;
  crypto?: CryptoLike;
  fetch?: typeof fetch;
  clock?: () => number;
  /** Do Not Track or Global Privacy Control. Consent is neither honored nor stored while set. */
  blocked?: boolean;
  lifecycle(client: Telemetry): Lifecycle;
}

const CONSENT = 'consent';

/** Where the opt-in is stored; adapters watch it to follow a change made in another tab. */
export const consentStorageKey = (app: string, environment: TelemetryEnvironment) => `telemetry:v1:${app}:${environment}:${CONSENT}`;

export function startTelemetry(options: StartOptions): TelemetryHandle {
  const { config } = options;
  if (!config) return NO_TELEMETRY;
  const consentKey = consentStorageKey(options.app, options.environment);
  const blocked = options.blocked === true;
  let consented = false;
  try {
    if (blocked) options.storage.remove(consentKey);
    else consented = options.storage.get(consentKey) === '1';
  } catch { consented = false; }

  let client: Telemetry;
  try {
    client = new Telemetry({
      endpoint: config.endpoint, key: config.key, kid: config.kid,
      app: options.app, environment: options.environment, platform: options.platform,
      ...options.metadata, storage: options.storage, crypto: options.crypto, fetch: options.fetch, clock: options.clock,
      enabled: consented,
    });
  } catch { return NO_TELEMETRY; }
  // The client may refuse to enable itself (storage failure, persisted opt-out); trust its answer, not ours.
  consented = client.isEnabled();
  const lifecycle = options.lifecycle(client);
  const sent = new Set<TelemetryFeature>();
  let running = false;
  const run = () => { if (!running) { running = true; lifecycle.start(); } };
  const halt = () => { if (running) { running = false; lifecycle.stop(); } };
  if (consented) run();

  return {
    available: true,
    blocked,
    isEnabled: () => consented,
    setEnabled(enabled) {
      if (!enabled) {
        halt();
        client.setEnabled(false);
        sent.clear();
        try { options.storage.remove(consentKey); } catch { /* the client has already stored its own opt-out marker */ }
        consented = false;
        return false;
      }
      if (blocked || consented) return consented;
      const hadInstall = client.installationIdForPrivacy() !== null;
      client.setEnabled(true);
      if (!client.isEnabled()) return false;
      try { options.storage.set(consentKey, '1'); } catch { client.setEnabled(false); return false; }
      consented = true;
      if (!hadInstall) client.track('first_open');
      run();
      return true;
    },
    feature(name) {
      if (!consented || sent.has(name) || !(TELEMETRY_FEATURES as readonly string[]).includes(name)) return;
      sent.add(name);
      client.track('feature_used', { feature: name });
    },
    dispose() { halt(); },
  };
}
