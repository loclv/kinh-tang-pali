/**
 * Session continuity for a multi-page site.
 *
 * Every navigation on a static site reloads the page, so "one page lifetime = one session" would turn a ten-page
 * read into ten sessions. Instead the session id, start and last activity are kept in localStorage and shared by
 * all tabs: a page that loads within `IDLE_MS` of the last activity continues the same session. A session that went
 * idle is closed afterwards with its own id and its last activity time, which is the only honest end time available
 * (a page cannot know whether pagehide means "navigating" or "leaving").
 */
import type { Property, SessionState, Storage } from './client';

export const IDLE_MS = 30 * 60 * 1000;
/** Where pages persist the shared session; suffix of the client's own storage prefix. */
export const SESSION_KEY_SUFFIX = 'web-session';

interface Stored { id: string; startedAt: number; lastSeen: number; day: string }

/** The members of the client that sessions use. Declared here so tests can drive the logic without a network. */
export interface SessionClient {
  foreground(resume?: SessionState): void;
  detach(): void;
  currentSession(): SessionState | null;
  heartbeat(): void;
  track(name: string, props?: Record<string, Property>, override?: { sessionId?: string; occurredAt?: number }): void;
  flush(): Promise<void>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function parse(raw: string | null): Stored | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Stored>;
    if (typeof value.id === 'string' && UUID.test(value.id) && Number.isFinite(value.startedAt)
      && Number.isFinite(value.lastSeen) && typeof value.day === 'string' && DAY.test(value.day)
      && (value.lastSeen as number) >= (value.startedAt as number)) return value as Stored;
  } catch { /* a damaged record is the same as no record */ }
  return null;
}

export class WebSession {
  constructor(
    private readonly client: SessionClient,
    private readonly storage: Storage,
    private readonly key: string,
    private readonly now: () => number = Date.now,
    private readonly idleMs: number = IDLE_MS,
  ) {}

  private read(): Stored | null {
    try { return parse(this.storage.get(this.key)); } catch { return null; }
  }
  /** When the reader last did something. Only this, not the wall clock, is remembered as "last seen". */
  private activityAt = 0;
  markActive() { this.activityAt = this.now(); }

  private write(lastSeen = this.activityAt) {
    const session = this.client.currentSession();
    if (!session) return;
    try {
      this.storage.set(this.key, JSON.stringify({
        id: session.session, startedAt: session.startedAt, lastSeen: Math.max(lastSeen, session.startedAt), day: session.activeDay,
      } satisfies Stored));
    } catch { /* losing the continuity record only splits a session */ }
  }
  private fresh(state: Stored | null): state is Stored {
    return state !== null && this.now() - state.lastSeen <= this.idleMs && state.lastSeen <= this.now() + 5 * 60 * 1000;
  }
  private closeStale(state: Stored) {
    // The client prunes events older than 7 days; a session that old has no honest end time worth sending.
    if (this.now() - state.lastSeen > 6 * 24 * 3600 * 1000) return;
    this.client.track('session_end', { duration_seconds: Math.max(0, Math.round((state.lastSeen - state.startedAt) / 1000)) },
      { sessionId: state.id, occurredAt: state.lastSeen });
  }

  /** Page load, or the moment consent is given. */
  begin() {
    this.markActive();
    const state = this.read();
    if (this.fresh(state)) {
      this.client.foreground({ session: state.id, startedAt: state.startedAt, activeDay: state.day });
      // Reading across UTC midnight over several pages still records the new day.
      this.client.heartbeat();
    } else {
      if (state) this.closeStale(state);
      this.client.foreground();
    }
    this.write();
  }

  /** Activity: tab becomes visible, a periodic tick while visible. */
  touch() {
    this.markActive();
    const current = this.client.currentSession();
    if (!current) { this.begin(); return; }
    const state = this.read();
    if (state && state.id !== current.session && this.fresh(state)) {
      // Another tab already rotated the session; follow it instead of forking.
      this.client.detach();
      this.client.foreground({ session: state.id, startedAt: state.startedAt, activeDay: state.day });
    } else if (state && state.id === current.session && !this.fresh(state)) {
      this.closeStale(state);
      this.client.detach();
      this.client.foreground();
    }
    this.write();
  }

  /** UTC midnight while the page is open. */
  rollover() {
    this.client.heartbeat();
    this.write();
  }

  /** Tab hidden or page leaving: remember when, and try to send. The session itself stays open. */
  hide() {
    this.write();
    void this.client.flush();
  }

  /** Consent withdrawn: forget the session. */
  clear() {
    try { this.storage.remove(this.key); } catch { /* nothing else to do */ }
  }
}
