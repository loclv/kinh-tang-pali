/**
 * Consent gate shared by the website and the Expo app.
 *
 * Policy: default on, with an off switch (owner decision of 2026-12-19, docs/telemetry-default-on-decision-2026-12-19.md).
 * - A build with a valid configuration starts telemetry without a prompt: the website on the first page view, the app
 *   on first launch. The reader can turn it off at any time. Turning it off deletes the install id and the unsent
 *   queue, and the client stores an opt-out marker so it stays off across restarts and in every other tab.
 * - Do Not Track and Global Privacy Control (`blocked`) keep it off and block sending. They never write the opt-out
 *   marker, so the choice is not made for the reader if the signal is later removed.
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
  /** The browser sent Do Not Track or Global Privacy Control, so telemetry is off and turning it on is refused. */
  readonly blocked: boolean;
  isEnabled(): boolean;
  /** Returns the resulting state. Turning it on can fail (blocked, storage error); turning it off always succeeds locally. */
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
  /** Do Not Track or Global Privacy Control. Nothing starts or is stored while set, and the default does not apply. */
  blocked?: boolean;
  lifecycle(client: Telemetry): Lifecycle;
}

const storageKey = (app: string, environment: TelemetryEnvironment, name: string) => `telemetry:v1:${app}:${environment}:${name}`;

/** Where the client records an explicit opt-out (the same key as its own `disabled` marker); adapters watch it to
 * follow a change made in another tab. Absent means the default applies, which is on. */
export const optOutStorageKey = (app: string, environment: TelemetryEnvironment) => storageKey(app, environment, 'disabled');
/** Where the client keeps the install id while telemetry is on; it disappears when the reader opts out or clears site data. */
export const installStorageKey = (app: string, environment: TelemetryEnvironment) => storageKey(app, environment, 'install');

export function startTelemetry(options: StartOptions): TelemetryHandle {
  const { config } = options;
  if (!config) return NO_TELEMETRY;
  const blocked = options.blocked === true;

  let client: Telemetry;
  try {
    client = new Telemetry({
      endpoint: config.endpoint, key: config.key, kid: config.kid,
      app: options.app, environment: options.environment, platform: options.platform,
      ...options.metadata, storage: options.storage, crypto: options.crypto, fetch: options.fetch, clock: options.clock,
      // The default is on. The client turns itself off, and wipes the queue and install id, when it finds an opt-out
      // marker or cannot use storage; a blocked signal starts it off and wipes the same way.
      enabled: !blocked,
    });
  } catch { return NO_TELEMETRY; }
  // Trust the client's answer, not the default: it knows about a persisted opt-out and storage failures.
  let consented = client.isEnabled();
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
        // Blocked starts off and never wrote a marker; do not write one now, or removing the signal would not restore the default.
        if (blocked) return false;
        halt();
        client.setEnabled(false);
        sent.clear();
        consented = false;
        return false;
      }
      if (blocked || consented) return consented;
      // Turning it back on must not run without a place to keep the opt-out marker and the queue.
      try {
        const probe = storageKey(options.app, options.environment, 'write-check');
        options.storage.set(probe, '1');
        options.storage.remove(probe);
      } catch { return false; }
      const hadInstall = client.installationIdForPrivacy() !== null;
      client.setEnabled(true);
      if (!client.isEnabled()) return false;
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
