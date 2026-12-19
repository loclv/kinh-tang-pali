/**
 * The website's single telemetry handle. Configuration is injected at build time through PUBLIC_TELEMETRY_ENDPOINT,
 * PUBLIC_TELEMETRY_KEY, optional PUBLIC_TELEMETRY_KID and optional PUBLIC_TELEMETRY_ENVIRONMENT. When they are absent
 * or invalid, `siteTelemetryConfig` is null and nothing below does anything.
 */
import { parseEnvironment, parseTelemetryConfig } from './config';
import { NO_TELEMETRY, type TelemetryFeature, type TelemetryHandle } from './controller';
import { startWebTelemetry } from './web';

export const siteTelemetryConfig = parseTelemetryConfig({
  endpoint: import.meta.env.PUBLIC_TELEMETRY_ENDPOINT,
  key: import.meta.env.PUBLIC_TELEMETRY_KEY,
  kid: import.meta.env.PUBLIC_TELEMETRY_KID,
});
const environment = parseEnvironment(import.meta.env.PUBLIC_TELEMETRY_ENVIRONMENT, import.meta.env.PROD ? 'production' : 'development');

let handle: TelemetryHandle | undefined;

/** Features are declared in markup, not scraped: an element opts in with data-telemetry-feature="<name>". */
const declared = (target: EventTarget | null): TelemetryFeature | null => {
  const value = target instanceof Element ? target.closest('[data-telemetry-feature]')?.getAttribute('data-telemetry-feature') : null;
  return value === 'search' ? value : null;
};

function listenForFeatures(telemetry: TelemetryHandle) {
  // `play` does not bubble, so capture it. Only the fact that something played is recorded, never which text or track.
  document.addEventListener('play', event => { if (event.target instanceof HTMLMediaElement) telemetry.feature('audio_play'); }, true);
  document.addEventListener('submit', event => {
    const feature = declared(event.target);
    if (feature) telemetry.feature(feature);
  }, true);
}

/** Idempotent. Safe during prerendering: without a window it returns the inert handle. */
export function siteTelemetry(): TelemetryHandle {
  if (typeof window === 'undefined') return NO_TELEMETRY;
  if (!handle) {
    handle = startWebTelemetry({ config: siteTelemetryConfig, environment });
    if (handle.available) listenForFeatures(handle);
  }
  return handle;
}
