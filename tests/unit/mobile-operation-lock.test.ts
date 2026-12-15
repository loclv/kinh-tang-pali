import test from 'node:test';
import assert from 'node:assert/strict';
import { runExclusiveOperation, runIfUnlocked } from '../../apps/mobile/src/operation-lock';

test('exclusive file operations reject overlapping requests and release the lock', async () => {
  const lock = { current: false };
  const busy: boolean[] = [];
  let finish!: () => void;
  let calls = 0;
  const first = runExclusiveOperation(lock, value => busy.push(value), () => {
    calls++;
    return new Promise<void>(resolve => { finish = resolve; });
  });
  assert.equal(lock.current, true);
  await runExclusiveOperation(lock, value => busy.push(value), async () => { calls++; });
  assert.equal(calls, 1);
  finish();
  await first;
  assert.equal(lock.current, false);
  assert.deepEqual(busy, [true, false]);
});

test('exclusive file operations release the lock when a provider fails', async () => {
  const lock = { current: false };
  const busy: boolean[] = [];
  await assert.rejects(runExclusiveOperation(lock, value => busy.push(value), async () => {
    throw new Error('provider failed');
  }), /provider failed/);
  assert.equal(lock.current, false);
  assert.deepEqual(busy, [true, false]);
});

test('audio starts wait until the progress store is unlocked', async () => {
  const lock = { current: true };
  let calls = 0;
  assert.equal(await runIfUnlocked(lock, async () => { calls++; }), undefined);
  assert.equal(calls, 0);
  lock.current = false;
  assert.equal(await runIfUnlocked(lock, async () => { calls++; return 'started'; }), 'started');
  assert.equal(calls, 1);
});
