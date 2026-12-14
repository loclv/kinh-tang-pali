/**
 * Browser adapter. Telemetry stays off until the reader opts in on the privacy page; the choice lives in this
 * browser's localStorage. Adapted from sdk/typescript/web.ts of the telemetry service, with sessions that survive
 * page navigation (see web-session.ts) because every page of this static site is a full page load.
 */
import { isCompanionUserAgent } from '../native/protocol';
import type { Storage } from './client';
import type { TelemetryConfig, TelemetryEnvironment } from './config';
import { NO_TELEMETRY, consentStorageKey, startTelemetry, type Lifecycle, type TelemetryHandle } from './controller';
import { SESSION_KEY_SUFFIX, WebSession } from './web-session';

/** Platforms are kept apart on purpose: the Expo app reports its own bundle id. */
export const WEB_TELEMETRY_APP = 'io.github.streamentry.kinhtangpali.web';
const TICK_MS = 60_000;
const DAY_MS = 86_400_000;

const storage: Storage = {
  get: key => localStorage.getItem(key),
  set: (key, value) => localStorage.setItem(key, value),
  remove: key => localStorage.removeItem(key),
};

/** Do Not Track or Global Privacy Control. */
export function privacySignal(nav: Pick<Navigator, 'doNotTrack'> & { globalPrivacyControl?: boolean; msDoNotTrack?: string }): boolean {
  return nav.doNotTrack === '1' || nav.msDoNotTrack === '1' || nav.globalPrivacyControl === true;
}

function webLifecycle(session: WebSession): Lifecycle {
  let tick: ReturnType<typeof setInterval> | undefined;
  let midnight: ReturnType<typeof setTimeout> | undefined;
  const visible = () => document.visibilityState === 'visible';
  const stopTimers = () => {
    if (tick !== undefined) clearInterval(tick);
    if (midnight !== undefined) clearTimeout(midnight);
    tick = midnight = undefined;
  };
  const scheduleMidnight = () => {
    if (midnight !== undefined) clearTimeout(midnight);
    midnight = setTimeout(() => { session.rollover(); scheduleMidnight(); }, DAY_MS - (Date.now() % DAY_MS) + 100);
  };
  // The tick only counts as activity if the reader did something since the last one: a forgotten visible tab must
  // not keep a session open for ever.
  let active = false;
  const markActive = () => { active = true; session.markActive(); };
  const activity = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const;
  const startTimers = () => {
    stopTimers();
    tick = setInterval(() => { if (active) { active = false; session.touch(); } }, TICK_MS);
    scheduleMidnight();
  };
  const onVisibility = () => {
    if (visible()) { session.touch(); startTimers(); }
    else { stopTimers(); session.hide(); }
  };
  const onPageHide = () => session.hide();
  const onPageShow = () => { if (visible()) { session.touch(); startTimers(); } };
  return {
    start() {
      document.addEventListener('visibilitychange', onVisibility);
      window.addEventListener('pagehide', onPageHide);
      window.addEventListener('pageshow', onPageShow);
      for (const name of activity) window.addEventListener(name, markActive, { capture: true, passive: true });
      if (visible()) { session.begin(); startTimers(); }
    },
    stop() {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      for (const name of activity) window.removeEventListener(name, markActive, { capture: true });
      stopTimers();
      session.clear();
    },
  };
}

export interface WebTelemetryOptions {
  config: TelemetryConfig | null;
  environment: TelemetryEnvironment;
}

/** Safe to call on every page: returns an inert handle when unconfigured, unsupported or inside the Expo companion. */
export function startWebTelemetry({ config, environment }: WebTelemetryOptions): TelemetryHandle {
  if (!config || typeof window === 'undefined' || typeof document === 'undefined') return NO_TELEMETRY;
  // The Expo app loads these pages in a WebView and reports for itself; counting the same person twice would be wrong.
  if (isCompanionUserAgent(navigator.userAgent)) return NO_TELEMETRY;
  try {
    // Secure contexts only: Web Crypto's subtle API is absent on plain http.
    if (!window.crypto?.subtle || typeof window.crypto.randomUUID !== 'function' || typeof window.localStorage?.getItem !== 'function') return NO_TELEMETRY;
  } catch { return NO_TELEMETRY; }
  const language = /^[a-z]{2,3}/i.exec(navigator.language || '')?.[0].toLowerCase();
  const width = window.innerWidth;
  const handle = startTelemetry({
    config, storage, app: WEB_TELEMETRY_APP, environment, platform: 'web',
    metadata: { locale: language, screen: width < 640 ? 'compact' : width < 1024 ? 'medium' : 'large' },
    blocked: privacySignal(navigator as Navigator & { globalPrivacyControl?: boolean }),
    lifecycle: client => webLifecycle(new WebSession(
      client, storage, `telemetry:v1:${WEB_TELEMETRY_APP}:${environment}:${SESSION_KEY_SUFFIX}`,
    )),
  });
  // Opting out in one tab must stop every other open tab of this browser: consent is shared, their memory is not.
  if (handle.available) {
    const consentKey = consentStorageKey(WEB_TELEMETRY_APP, environment);
    window.addEventListener('storage', event => {
      if (event.storageArea !== localStorage || (event.key !== null && event.key !== consentKey)) return;
      let consent: string | null = null;
      try { consent = localStorage.getItem(consentKey); } catch { /* treat as withdrawn */ }
      if (consent !== '1' && handle.isEnabled()) handle.setEnabled(false);
    });
  }
  return handle;
}
