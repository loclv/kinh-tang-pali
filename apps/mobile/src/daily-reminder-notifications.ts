import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import {
  cancelDailyReminder, DAILY_REMINDER_CHANNEL,
  isDailyReminderData, scheduleDailyReminder, type DailyReminderPort, type DailyReminderRequest, type DailyReminderTime,
} from './daily-reminder';
import type { AppLanguage } from './localization';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: false,
    shouldShowList: false,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

export const dailyReminderPort: DailyReminderPort = {
  async prepareChannel(language: AppLanguage) {
    if (Platform.OS !== 'android') return;
    await Notifications.setNotificationChannelAsync(DAILY_REMINDER_CHANNEL, {
      name: language === 'en' ? 'Daily practice' : 'Thực hành hằng ngày',
      importance: Notifications.AndroidImportance.LOW,
      sound: null,
      enableVibrate: false,
    });
  },
  async getPermission() {
    const response = await Notifications.getPermissionsAsync();
    return { granted: response.granted, canAskAgain: response.canAskAgain };
  },
  async requestPermission() {
    const response = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowBadge: false, allowSound: false },
    });
    return { granted: response.granted, canAskAgain: response.canAskAgain };
  },
  async getScheduled() {
    const requests = await Notifications.getAllScheduledNotificationsAsync();
    return requests.map(request => ({ identifier: request.identifier, data: request.content.data }));
  },
  schedule(request: DailyReminderRequest) {
    return Notifications.scheduleNotificationAsync({
      content: request.content,
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        hour: request.trigger.hour,
        minute: request.trigger.minute,
        channelId: request.trigger.channelId,
        delivery: request.trigger.delivery,
      },
    });
  },
  cancel(identifier: string) {
    return Notifications.cancelScheduledNotificationAsync(identifier);
  },
};

export type DailyReminderResponse = { identifier: string; date: number; data: unknown };

function reminderResponse(response: Notifications.NotificationResponse | null | undefined): DailyReminderResponse | null {
  if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return null;
  const data = response.notification.request.content.data;
  if (!isDailyReminderData(data)) return null;
  return { identifier: response.notification.request.identifier, date: response.notification.date, data };
}


export function scheduleDailyReminderNotification(time: DailyReminderTime, language: AppLanguage, requestPermission = true) {
  return scheduleDailyReminder(dailyReminderPort, time, language, requestPermission);
}

export function cancelDailyReminderNotifications() {
  return cancelDailyReminder(dailyReminderPort);
}

export async function getLastDailyReminderResponse(): Promise<DailyReminderResponse | null> {
  const response = reminderResponse(await Notifications.getLastNotificationResponseAsync());
  if (response) await Notifications.clearLastNotificationResponseAsync();
  return response;
}

export function addDailyReminderResponseListener(listener: (response: DailyReminderResponse) => void) {
  return Notifications.addNotificationResponseReceivedListener(response => {
    const reminder = reminderResponse(response);
    if (reminder) {
      listener(reminder);
      void Notifications.clearLastNotificationResponseAsync();
    }
  });
}
