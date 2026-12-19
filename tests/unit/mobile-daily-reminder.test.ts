import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cancelDailyReminder,
  createDailyReminderRequest,
  DAILY_REMINDER_KIND,
  DAILY_REMINDER_PRESETS,
  formatDailyReminderTime,
  isDailyReminderData,
  isDailyReminderTime,
  scheduleDailyReminder,
  type DailyReminderPort,
  type DailyReminderRequest,
  type ScheduledReminder,
} from '../../apps/mobile/src/daily-reminder';
import { latestReminderTarget } from '../../apps/mobile/src/daily-reading';

const siteUrl = 'https://streamentry.github.io/kinh-tang-pali/';
const savedReading = (uid: string, updatedAt: number) => ({
  pageUrl: new URL(`sutta/mn/${uid}/`, siteUrl).href,
  uid, title: uid, segmentId: '1.2', segmentOffset: 0.25, scrollRatio: 0.4,
  mode: 'vi' as const, column: 'vi' as const, textSize: 1, updatedAt,
});
const savedListening = (uid: string, updatedAt: number) => ({
  track: { uid, title: uid, pageUrl: new URL(`sutta/mn/${uid}/`, siteUrl).href, version: {} as never },
  position: 20, duration: 60, rate: 1, completed: false, updatedAt,
});

function reminderPort(initialPermission = { granted: true, canAskAgain: true }, requestResult = initialPermission) {
  let permission = { ...initialPermission };
  let sequence = 0;
  const scheduled: ScheduledReminder[] = [];
  const requests: DailyReminderRequest[] = [];
  const cancelled: string[] = [];
  const calls = { prepare: [] as string[], getPermission: 0, requestPermission: [] as string[] };
  const port: DailyReminderPort = {
    async prepareChannel(language) { calls.prepare.push(language); },
    async getPermission() { calls.getPermission++; return permission; },
    async requestPermission(language) { calls.requestPermission.push(language); permission = { ...requestResult }; return permission; },
    async getScheduled() { return [...scheduled]; },
    async schedule(request) {
      requests.push(request);
      const identifier = `reminder-${++sequence}`;
      scheduled.push({ identifier, data: request.content.data });
      return identifier;
    },
    async cancel(identifier) {
      cancelled.push(identifier);
      const index = scheduled.findIndex(item => item.identifier === identifier);
      if (index >= 0) scheduled.splice(index, 1);
    },
  };
  return { port, scheduled, requests, cancelled, calls, setPermission(value: typeof permission) { permission = value; } };
}

test('daily reminder presets are local-time choices with a safe default of no schedule', () => {
  assert.deepEqual(DAILY_REMINDER_PRESETS.map(({ hour, minute }) => [hour, minute]), [[7, 30], [12, 30], [20, 30]]);
  assert.equal(isDailyReminderTime({ hour: 7, minute: 30 }), true);
  assert.equal(isDailyReminderTime({ hour: 24, minute: 0 }), false);
  assert.equal(isDailyReminderTime({ hour: 12, minute: 60 }), false);
  assert.equal(isDailyReminderTime({ hour: 7.5, minute: 0 }), false);
  assert.equal(formatDailyReminderTime({ hour: 20, minute: 30 }, 'en'), '8:30 PM');
  assert.equal(formatDailyReminderTime({ hour: 20, minute: 30 }, 'vi'), '20:30');
  assert.equal(formatDailyReminderTime({ hour: 0, minute: 5 }, 'en'), '12:05 AM');
  assert.equal(formatDailyReminderTime({ hour: 12, minute: 0 }, 'en'), '12:00 PM');
  assert.equal(formatDailyReminderTime({ hour: 23, minute: 0 }, 'en'), '11:00 PM');
  assert.equal(isDailyReminderTime(null), false);
  assert.equal(isDailyReminderTime('20:30'), false);
  assert.equal(isDailyReminderTime({ hour: -1, minute: 30 }), false);
  assert.equal(isDailyReminderTime({ hour: 10, minute: -1 }), false);
  assert.equal(isDailyReminderTime({ hour: 10, minute: 60 }), false);
});

test('notification payload validation rejects foreign and malformed data', () => {
  assert.equal(isDailyReminderData(null), false);
  assert.equal(isDailyReminderData({ kind: 'other', language: 'en', hour: 7, minute: 30 }), false);
  assert.equal(isDailyReminderData({ kind: DAILY_REMINDER_KIND, language: 'fr', hour: 7, minute: 30 }), false);
  assert.equal(isDailyReminderData({ kind: DAILY_REMINDER_KIND, language: 'en', hour: 24, minute: 30 }), false);
  assert.equal(isDailyReminderData({ kind: DAILY_REMINDER_KIND, language: 'vi', hour: 7, minute: 30 }), true);
});

test('notification content is concise, bilingual and opens a generic daily-sutta route', () => {
  const english = createDailyReminderRequest({ hour: 7, minute: 30 }, 'en');
  const vietnamese = createDailyReminderRequest({ hour: 20, minute: 30 }, 'vi');
  assert.equal(english.content.title, 'Your sutta is still here');
  assert.match(english.content.body, /read one passage or listen again/i);
  assert.match(english.content.body, /nothing to catch up on/i);
  assert.equal(vietnamese.content.title, 'Bài kinh vẫn ở đây');
  assert.match(vietnamese.content.body, /đọc một đoạn hoặc nghe lại/i);
  assert.match(vietnamese.content.body, /không cần vội/i);
  assert.deepEqual(english.content.data, { kind: DAILY_REMINDER_KIND, language: 'en', hour: 7, minute: 30 });
  assert.equal(english.content.sound, false);
  assert.deepEqual(english.trigger, { type: 'daily', hour: 7, minute: 30, channelId: 'daily-practice', delivery: 'bestEffort' });
});

test('reminders open the most recently read or listened sutta and restore reading position', () => {
  const reading = savedReading('mn1', 300);
  const olderReading = savedReading('mn4', 100);
  const olderListening = savedListening('mn2', 200);
  assert.deepEqual(latestReminderTarget([reading, olderReading], [olderListening], siteUrl, null), {
    pageUrl: reading.pageUrl, position: reading,
  });

  const newerListening = savedListening('mn3', 400);
  assert.deepEqual(latestReminderTarget([reading], [newerListening], siteUrl, null), {
    pageUrl: newerListening.track.pageUrl,
  });
});

test('reminder target ignores untrusted history, uses the daily fallback, and fails closed without one', () => {
  const foreignReading = { ...savedReading('mn1', 900), pageUrl: 'https://example.com/sutta/mn/mn1/' };
  const malformedListening = { ...savedListening('mn2', Number.NaN) };
  const daily = new URL('sutta/an/an4.55/', siteUrl).href;
  assert.deepEqual(latestReminderTarget([foreignReading], [malformedListening], siteUrl, daily), { pageUrl: daily });
  assert.equal(latestReminderTarget([foreignReading], [malformedListening], siteUrl, 'https://example.com/sutta/mn/mn1/'), null);
});

test('enabling asks permission only after opt-in and schedules a daily reminder after grant', async () => {
  const fake = reminderPort({ granted: false, canAskAgain: true }, { granted: true, canAskAgain: true });
  const result = await scheduleDailyReminder(fake.port, { hour: 12, minute: 30 }, 'en', true);
  assert.equal(result.status, 'scheduled');
  assert.deepEqual(fake.calls.requestPermission, ['en']);
  assert.deepEqual(fake.calls.prepare, ['en']);
  assert.equal(fake.requests.length, 1);
  assert.deepEqual(fake.requests[0].trigger, {
    type: 'daily', hour: 12, minute: 30, channelId: 'daily-practice', delivery: 'bestEffort',
  });
});

test('declined or unavailable permission creates no notification and keeps prior schedules', async () => {
  const fake = reminderPort({ granted: false, canAskAgain: true });
  fake.scheduled.push({ identifier: 'old', data: { kind: 'daily-sutta-reminder', language: 'en', hour: 7, minute: 30 } });
  fake.setPermission({ granted: false, canAskAgain: false });
  const denied = await scheduleDailyReminder(fake.port, { hour: 12, minute: 30 }, 'en', true);
  assert.deepEqual(denied, { status: 'permission-denied' });
  assert.deepEqual(fake.calls.requestPermission, []);
  assert.deepEqual(fake.cancelled, []);
  assert.equal(fake.scheduled.length, 1);
});

test('time or language changes replace only this app reminder and repeated scheduling is idempotent', async () => {
  const fake = reminderPort();
  fake.scheduled.push({ identifier: 'other', data: { kind: 'another-feature' } });
  const first = await scheduleDailyReminder(fake.port, { hour: 7, minute: 30 }, 'en');
  assert.deepEqual(first, { status: 'scheduled', identifier: 'reminder-1' });
  const unchanged = await scheduleDailyReminder(fake.port, { hour: 7, minute: 30 }, 'en');
  assert.deepEqual(unchanged, first);
  assert.equal(fake.requests.length, 1);
  const changed = await scheduleDailyReminder(fake.port, { hour: 20, minute: 30 }, 'vi');
  assert.deepEqual(changed, { status: 'scheduled', identifier: 'reminder-2' });
  assert.deepEqual(fake.cancelled, ['reminder-1']);
  assert.ok(fake.scheduled.some(item => item.identifier === 'other'));
  assert.ok(fake.scheduled.some(item => item.identifier === 'reminder-2'));
});

test('disabling cancels only daily reminder notifications', async () => {
  const fake = reminderPort();
  fake.scheduled.push(
    { identifier: 'daily-a', data: { kind: DAILY_REMINDER_KIND, language: 'en', hour: 7, minute: 30 } },
    { identifier: 'other', data: { kind: 'other', hour: 8, minute: 0 } },
  );
  await cancelDailyReminder(fake.port);
  assert.deepEqual(fake.cancelled, ['daily-a']);
  assert.deepEqual(fake.scheduled.map(item => item.identifier), ['other']);
});

test('invalid times fail before asking for permission or touching scheduled notifications', async () => {
  const fake = reminderPort();
  await assert.rejects(scheduleDailyReminder(fake.port, { hour: 25, minute: 0 }, 'en'), /invalid/i);
  assert.deepEqual(fake.calls.prepare, []);
  assert.deepEqual(fake.cancelled, []);
});

test('failed replacement preserves the previous schedule and cancels the new notification', async () => {
  const fake = reminderPort();
  fake.scheduled.push({ identifier: 'old', data: { kind: DAILY_REMINDER_KIND, language: 'en', hour: 7, minute: 30 } });
  const cancel = fake.port.cancel.bind(fake.port);
  fake.port.cancel = async identifier => {
    if (identifier === 'old') throw new Error('cancel failed');
    await cancel(identifier);
  };

  await assert.rejects(scheduleDailyReminder(fake.port, { hour: 20, minute: 30 }, 'en'), /cancel failed/);
  assert.deepEqual(fake.cancelled, ['reminder-1']);
  assert.deepEqual(fake.scheduled.map(item => item.identifier), ['old']);
});
