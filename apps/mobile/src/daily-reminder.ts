import { translate, type AppLanguage, type MessageKey } from './localization';

export const DAILY_REMINDER_KIND = 'daily-sutta-reminder' as const;
export const DAILY_REMINDER_CHANNEL = 'daily-practice';

export interface DailyReminderTime {
  hour: number;
  minute: number;
}

export const DAILY_REMINDER_PRESETS = [
  { id: 'morning', label: 'reminder.morning', hour: 7, minute: 30 },
  { id: 'midday', label: 'reminder.midday', hour: 12, minute: 30 },
  { id: 'evening', label: 'reminder.evening', hour: 20, minute: 30 },
] as const satisfies ReadonlyArray<{ id: string; label: MessageKey; hour: number; minute: number }>;
export type DailyReminderPreset = (typeof DAILY_REMINDER_PRESETS)[number]['id'];

export interface DailyReminderPermission {
  granted: boolean;
  canAskAgain: boolean;
}

export interface ScheduledReminder {
  identifier: string;
  data: unknown;
}

export interface DailyReminderRequest {
  content: {
    title: string;
    body: string;
    sound: false;
    data: {
      kind: typeof DAILY_REMINDER_KIND;
      language: AppLanguage;
      hour: number;
      minute: number;
    };
  };
  trigger: {
    type: 'daily';
    hour: number;
    minute: number;
    channelId: typeof DAILY_REMINDER_CHANNEL;
    delivery: 'bestEffort';
  };
}

export interface DailyReminderPort {
  prepareChannel(language: AppLanguage): Promise<void>;
  getPermission(): Promise<DailyReminderPermission>;
  requestPermission(language: AppLanguage): Promise<DailyReminderPermission>;
  getScheduled(): Promise<ScheduledReminder[]>;
  schedule(request: DailyReminderRequest): Promise<string>;
  cancel(identifier: string): Promise<void>;
}

export function isDailyReminderTime(value: unknown): value is DailyReminderTime {
  if (!value || typeof value !== 'object') return false;
  const time = value as DailyReminderTime;
  return Number.isInteger(time.hour) && time.hour >= 0 && time.hour <= 23
    && Number.isInteger(time.minute) && time.minute >= 0 && time.minute <= 59;
}

export function formatDailyReminderTime(time: DailyReminderTime, language: AppLanguage): string {
  const minute = String(time.minute).padStart(2, '0');
  if (language === 'vi') return `${String(time.hour).padStart(2, '0')}:${minute}`;
  const hour = time.hour % 12 || 12;
  return `${hour}:${minute} ${time.hour < 12 ? 'AM' : 'PM'}`;
}

export function isDailyReminderData(value: unknown): value is DailyReminderRequest['content']['data'] {
  if (!value || typeof value !== 'object') return false;
  const data = value as Record<string, unknown>;
  return data.kind === DAILY_REMINDER_KIND && (data.language === 'en' || data.language === 'vi')
    && isDailyReminderTime({ hour: data.hour, minute: data.minute });
}

export function createDailyReminderRequest(time: DailyReminderTime, language: AppLanguage): DailyReminderRequest {
  if (!isDailyReminderTime(time)) throw new RangeError('Daily reminder time is invalid.');
  return {
    content: {
      title: translate(language, 'reminder.notificationTitle'),
      body: translate(language, 'reminder.notificationBody'),
      sound: false,
      data: { kind: DAILY_REMINDER_KIND, language, hour: time.hour, minute: time.minute },
    },
    trigger: {
      type: 'daily', hour: time.hour, minute: time.minute,
      channelId: DAILY_REMINDER_CHANNEL, delivery: 'bestEffort',
    },
  };
}

export async function scheduleDailyReminder(
  port: DailyReminderPort, time: DailyReminderTime, language: AppLanguage, requestPermission = true,
): Promise<{ status: 'scheduled'; identifier: string } | { status: 'permission-denied' }> {
  const request = createDailyReminderRequest(time, language);
  await port.prepareChannel(language);
  let permission = await port.getPermission();
  if (!permission.granted && requestPermission && permission.canAskAgain) {
    permission = await port.requestPermission(language);
  }
  if (!permission.granted) return { status: 'permission-denied' };

  const scheduled = (await port.getScheduled()).flatMap(item => {
    const data = item.data;
    return isDailyReminderData(data) ? [{ identifier: item.identifier, data }] : [];
  });
  const matching = scheduled.find(item => {
    return item.data.language === language && item.data.hour === time.hour && item.data.minute === time.minute;
  });
  if (matching) {
    await Promise.all(scheduled.filter(item => item.identifier !== matching.identifier).map(item => port.cancel(item.identifier)));
    return { status: 'scheduled', identifier: matching.identifier };
  }

  const identifier = await port.schedule(request);
  try {
    await Promise.all(scheduled.map(item => port.cancel(item.identifier)));
  } catch (error) {
    await port.cancel(identifier);
    throw error;
  }
  return { status: 'scheduled', identifier };
}

export async function cancelDailyReminder(port: DailyReminderPort): Promise<void> {
  const scheduled = (await port.getScheduled()).filter(item => isDailyReminderData(item.data));
  await Promise.all(scheduled.map(item => port.cancel(item.identifier)));
}
