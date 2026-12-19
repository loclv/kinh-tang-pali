import type { Lifecycle } from '../../../src/lib/telemetry/controller';

export type AppStateName = 'active' | 'inactive' | 'background' | 'unknown' | 'extension';
export interface AppStateSource {
  current(): AppStateName;
  subscribe(listener: (state: AppStateName) => void): () => void;
}
export interface LifecycleClient { foreground(): void; background(): void; heartbeat(): void }
export interface Timers {
  setTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(handle: ReturnType<typeof setTimeout>): void;
}
const DAY_MS = 86_400_000;

/** App sessions follow the app state: `active` opens one, `background` closes it. iOS `inactive` is a transient state
 * (system sheets, Control Centre) and never ends a session. While active, a timer records the UTC day rollover. */
export function nativeLifecycle(client: LifecycleClient, appState: AppStateSource, timers: Timers, now: () => number = Date.now): Lifecycle {
  let unsubscribe: (() => void) | undefined;
  let midnight: ReturnType<typeof setTimeout> | undefined;
  let foreground = false;
  const stopTimer = () => { if (midnight !== undefined) timers.clearTimeout(midnight); midnight = undefined; };
  const arm = () => {
    stopTimer();
    midnight = timers.setTimeout(() => { client.heartbeat(); arm(); }, DAY_MS - (now() % DAY_MS) + 100);
  };
  const enter = () => { if (foreground) return; foreground = true; client.foreground(); arm(); };
  const leave = () => { if (!foreground) return; foreground = false; stopTimer(); client.background(); };
  return {
    start() {
      unsubscribe?.();
      unsubscribe = appState.subscribe(state => {
        if (state === 'active') enter();
        else if (state === 'background') leave();
      });
      // 'unknown' is what some Android cold starts report before the first change event; the UI is on screen.
      if (appState.current() === 'active' || appState.current() === 'unknown') enter();
    },
    stop() {
      unsubscribe?.();
      unsubscribe = undefined;
      foreground = false;
      stopTimer();
    },
  };
}
