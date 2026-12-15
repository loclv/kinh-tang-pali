jest.unmock('../src/daily-reminder-notifications');

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));

jest.mock('expo-notifications', () => ({
  AndroidImportance: { LOW: 2 },
  DEFAULT_ACTION_IDENTIFIER: 'expo.notifications.DEFAULT_ACTION',
  SchedulableTriggerInputTypes: { DAILY: 'daily' },
  addNotificationResponseReceivedListener: jest.fn(),
  cancelScheduledNotificationAsync: jest.fn(async () => {}),
  clearLastNotificationResponseAsync: jest.fn(async () => {}),
  getAllScheduledNotificationsAsync: jest.fn(async () => []),
  getLastNotificationResponseAsync: jest.fn(async () => null),
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  scheduleNotificationAsync: jest.fn(async () => 'notification-1'),
  setNotificationChannelAsync: jest.fn(async () => {}),
  setNotificationHandler: jest.fn(),
}));

import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import {
  addDailyReminderResponseListener, cancelDailyReminderNotifications, dailyReminderPort,
  getLastDailyReminderResponse, scheduleDailyReminderNotification,
} from '../src/daily-reminder-notifications';

const registeredHandler = (Notifications.setNotificationHandler as jest.Mock).mock.calls[0][0];
const validResponse = {
  actionIdentifier: Notifications.DEFAULT_ACTION_IDENTIFIER,
  notification: {
    request: {
      identifier: 'daily-1',
      content: { data: { kind: 'daily-sutta-reminder', language: 'en', hour: 20, minute: 30 } },
    },
    date: 123,
  },
};

beforeEach(() => {
  jest.clearAllMocks();
  (Platform as { OS: string }).OS = 'android';
  (Notifications.addNotificationResponseReceivedListener as jest.Mock).mockImplementation(() => ({ remove: jest.fn() }));
  (Notifications.getLastNotificationResponseAsync as jest.Mock).mockResolvedValue(null);
});

test('local notification handler stays quiet while the app is already open', async () => {
  await expect(registeredHandler.handleNotification()).resolves.toEqual({
    shouldShowBanner: false,
    shouldShowList: false,
    shouldPlaySound: false,
    shouldSetBadge: false,
  });
});

test('Android reminder channel is low priority and never vibrates or sounds', async () => {
  await dailyReminderPort.prepareChannel('en');
  expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledWith('daily-practice', {
    name: 'Daily practice', importance: Notifications.AndroidImportance.LOW,
    sound: null, enableVibrate: false,
  });
  (Platform as { OS: string }).OS = 'ios';
  await dailyReminderPort.prepareChannel('vi');
  expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledTimes(1);
  (Platform as { OS: string }).OS = 'android';
  await dailyReminderPort.prepareChannel('vi');
  expect(Notifications.setNotificationChannelAsync).toHaveBeenLastCalledWith('daily-practice', expect.objectContaining({
    name: 'Thực hành hằng ngày',
  }));
});

test('permission, schedule, cancel, and scheduled notification records map to Expo APIs', async () => {
  await expect(dailyReminderPort.getPermission()).resolves.toEqual({ granted: true, canAskAgain: true });
  await expect(dailyReminderPort.requestPermission('vi')).resolves.toEqual({ granted: true, canAskAgain: true });
  expect(Notifications.requestPermissionsAsync).toHaveBeenCalledWith({
    ios: { allowAlert: true, allowBadge: false, allowSound: false },
  });

  (Notifications.getAllScheduledNotificationsAsync as jest.Mock).mockResolvedValue([{
    identifier: 'daily-1', content: { data: { kind: 'daily-sutta-reminder' } },
  }]);
  await expect(dailyReminderPort.getScheduled()).resolves.toEqual([
    { identifier: 'daily-1', data: { kind: 'daily-sutta-reminder' } },
  ]);
  await dailyReminderPort.schedule({
    content: { title: 'A quiet moment', body: 'Read or listen.', sound: false,
      data: { kind: 'daily-sutta-reminder', language: 'en', hour: 20, minute: 30 } },
    trigger: { type: 'daily', hour: 20, minute: 30, channelId: 'daily-practice', delivery: 'bestEffort' },
  });
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(expect.objectContaining({
    trigger: { type: 'daily', hour: 20, minute: 30, channelId: 'daily-practice', delivery: 'bestEffort' },
  }));
  await dailyReminderPort.cancel('daily-1');
  expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('daily-1');
});

test('public reminder helpers schedule only local daily notifications and can cancel the schedule', async () => {
  await expect(scheduleDailyReminderNotification({ hour: 20, minute: 30 }, 'en', false)).resolves.toEqual({
    status: 'scheduled', identifier: 'notification-1',
  });
  await expect(cancelDailyReminderNotifications()).resolves.toBeUndefined();
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  expect(Notifications.cancelScheduledNotificationAsync).not.toHaveBeenCalled();
});

test('reminder helper requests permission when the caller leaves that choice unspecified', async () => {
  (Notifications.getPermissionsAsync as jest.Mock).mockResolvedValue({ granted: false, canAskAgain: true });
  await expect(scheduleDailyReminderNotification({ hour: 7, minute: 15 }, 'vi')).resolves.toEqual({
    status: 'scheduled', identifier: 'notification-1',
  });
  expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
});

test('cold-start response opens only a valid reminder response and clears it once', async () => {
  await expect(getLastDailyReminderResponse()).resolves.toBeNull();
  expect(Notifications.clearLastNotificationResponseAsync).not.toHaveBeenCalled();

  (Notifications.getLastNotificationResponseAsync as jest.Mock).mockResolvedValue(validResponse);
  await expect(getLastDailyReminderResponse()).resolves.toEqual({
    identifier: 'daily-1', date: 123, data: validResponse.notification.request.content.data,
  });
  expect(Notifications.clearLastNotificationResponseAsync).toHaveBeenCalledTimes(1);

  (Notifications.getLastNotificationResponseAsync as jest.Mock).mockResolvedValue({
    ...validResponse,
    notification: { ...validResponse.notification, request: { ...validResponse.notification.request,
      content: { data: { kind: 'daily-sutta-reminder', language: 'fr', hour: 20, minute: 30 } } } },
  });
  await expect(getLastDailyReminderResponse()).resolves.toBeNull();
  expect(Notifications.clearLastNotificationResponseAsync).toHaveBeenCalledTimes(1);
});

test('tap listener ignores non-reminder actions and clears a valid reminder response', async () => {
  const listener = jest.fn();
  const subscription = addDailyReminderResponseListener(listener);
  const onResponse = (Notifications.addNotificationResponseReceivedListener as jest.Mock).mock.calls[0][0];
  onResponse({ ...validResponse, actionIdentifier: 'dismiss' });
  expect(listener).not.toHaveBeenCalled();
  onResponse(validResponse);
  expect(listener).toHaveBeenCalledWith({
    identifier: 'daily-1', date: 123, data: validResponse.notification.request.content.data,
  });
  await Promise.resolve();
  expect(Notifications.clearLastNotificationResponseAsync).toHaveBeenCalledTimes(1);
  expect(subscription.remove).toBeDefined();
});
