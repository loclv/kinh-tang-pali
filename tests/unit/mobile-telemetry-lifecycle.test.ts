import assert from 'node:assert/strict';
import test from 'node:test';
import { nativeLifecycle, type AppStateName } from '../../apps/mobile/src/telemetry-lifecycle';

class FakeAppState {
  state: AppStateName;
  listeners = new Set<(state: AppStateName) => void>();
  constructor(state: AppStateName) { this.state = state; }
  current = () => this.state;
  subscribe = (listener: (state: AppStateName) => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  emit(state: AppStateName) { this.state = state; for (const listener of [...this.listeners]) listener(state); }
}

function setup(initial: AppStateName, nowValue = Date.UTC(2026, 11, 14, 12)) {
  const calls: string[] = [];
  const client = { foreground: () => calls.push('foreground'), background: () => calls.push('background'), heartbeat: () => calls.push('heartbeat') };
  const appState = new FakeAppState(initial);
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
  const lifecycle = nativeLifecycle(client, appState, {
    setTimeout: (fn, ms) => { const timer = { fn, ms, cleared: false }; timers.push(timer); return timer as never; },
    clearTimeout: handle => { (handle as unknown as { cleared: boolean }).cleared = true; },
  }, () => nowValue);
  return { calls, appState, timers, lifecycle };
}

test('starting while the app is active opens a session, and returning from the background opens another', () => {
  const { calls, appState, lifecycle } = setup('active');
  lifecycle.start();
  assert.deepEqual(calls, ['foreground']);
  appState.emit('inactive');
  assert.deepEqual(calls, ['foreground'], 'iOS inactive (control centre, system alert) is not leaving the app');
  appState.emit('background');
  appState.emit('active');
  assert.deepEqual(calls, ['foreground', 'background', 'foreground']);
});

test('starting while backgrounded (for example audio relaunch) waits for the first foreground', () => {
  const { calls, appState, lifecycle } = setup('background');
  lifecycle.start();
  assert.deepEqual(calls, []);
  appState.emit('active');
  assert.deepEqual(calls, ['foreground']);
});

test('an unknown initial state (some Android cold starts) counts as the app being on screen', () => {
  const { calls, lifecycle } = setup('unknown');
  lifecycle.start();
  assert.deepEqual(calls, ['foreground']);
});

test('repeated active events do not restart the session', () => {
  const { calls, appState, lifecycle } = setup('active');
  lifecycle.start();
  appState.emit('active');
  appState.emit('active');
  assert.deepEqual(calls, ['foreground']);
});

test('a timer fires at the next UTC midnight while active and re-arms itself', () => {
  const { calls, timers, lifecycle } = setup('active', Date.UTC(2026, 11, 14, 23, 0, 0));
  lifecycle.start();
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 3_600_000 + 100);
  timers[0].fn();
  assert.deepEqual(calls, ['foreground', 'heartbeat']);
  assert.equal(timers.length, 2);
});

test('going to the background cancels the midnight timer', () => {
  const { timers, appState, lifecycle } = setup('active');
  lifecycle.start();
  appState.emit('background');
  assert.equal(timers[0].cleared, true);
});

test('stop removes the listener and timers and sends no session_end (consent was withdrawn)', () => {
  const { calls, timers, appState, lifecycle } = setup('active');
  lifecycle.start();
  lifecycle.stop();
  appState.emit('background');
  appState.emit('active');
  assert.deepEqual(calls, ['foreground']);
  assert.equal(appState.listeners.size, 0);
  assert.equal(timers.every(timer => timer.cleared), true);
});
