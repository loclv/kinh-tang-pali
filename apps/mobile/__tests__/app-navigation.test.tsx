import React from 'react';
import { Alert, BackHandler, Linking, Share } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import App from '../App';
import { openProgressStore } from '../src/storage';
import { usePlayback } from '../src/usePlayback';
import { localizeAudioVersionMetadata, translate } from '../src/localization';
import * as ReminderNotifications from '../src/daily-reminder-notifications';
import { formatDailyReminderTime } from '../src/daily-reminder';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { OfflineTextDatabase } from '../src/offline-text-database';
import { dailyReadingForDate } from '../src/daily-reading';
import { catalogTitle } from '../src/offline-database-core';
import { track } from '../../../tests/helpers/mobile';

jest.mock('../src/storage', () => ({ openProgressStore: jest.fn() }));
jest.mock('../src/usePlayback', () => ({ usePlayback: jest.fn() }));

const mockStore: Record<string, jest.Mock> = {
  getAppLanguage: jest.fn(() => 'en'),
  setAppLanguage: jest.fn(),
  listReadings: jest.fn(() => []),
  listListenings: jest.fn(() => []),
  getBookmarks: jest.fn(() => []),
  listNotes: jest.fn(() => []),
  getNote: jest.fn(() => null),
  saveNote: jest.fn(),
  deleteNote: jest.fn(),
  getReading: jest.fn(() => null),
  toggleBookmark: jest.fn(),
  saveReading: jest.fn(),
  getAutoNext: jest.fn(() => true),
  setAutoNext: jest.fn(),
  getDailyReminder: jest.fn(() => null),
  setDailyReminder: jest.fn(),
  exportSnapshot: jest.fn(() => ({})),
  importSnapshot: jest.fn(() => ({ readings: 0, listenings: 0, bookmarks: 0, notes: 0 })),
};

const mockPlayback = {
  track: null,
  status: {
    position: 0, duration: 0, playing: false, loading: false, rate: 1,
    queueRemaining: 0, autoNext: true, previousAvailable: false,
    completed: false, error: null, preferenceError: null, stopAfterCurrent: false,
  },
  persistence: { pendingCount: 0, error: null },
  flush: jest.fn(() => true),
  stop: jest.fn(() => true),
  toggle: jest.fn(),
  retry: jest.fn(),
  retrySaves: jest.fn(() => true),
  pause: jest.fn(),
  stopAfterCurrent: jest.fn(),
  seek: jest.fn(),
  skip: jest.fn(),
  nextTrack: jest.fn(() => false),
  previousTrack: jest.fn(() => false),
  setRate: jest.fn(),
  setAutoNext: jest.fn(),
  playTrack: jest.fn(),
};

beforeEach(() => {
  jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
  mockStore.getAppLanguage.mockReturnValue('en');
  mockStore.getDailyReminder.mockReturnValue(null);
  mockStore.setDailyReminder.mockReset();
  (ReminderNotifications.scheduleDailyReminderNotification as jest.Mock).mockReset().mockResolvedValue({ status: 'scheduled', identifier: 'mock-reminder' });
  (ReminderNotifications.cancelDailyReminderNotifications as jest.Mock).mockReset().mockResolvedValue(undefined);
  (ReminderNotifications.getLastDailyReminderResponse as jest.Mock).mockReset().mockResolvedValue(null);
  (ReminderNotifications.addDailyReminderResponseListener as jest.Mock).mockReset().mockReturnValue({ remove: jest.fn() });
  Object.assign(mockPlayback, {
    track: null,
    status: { position: 0, duration: 0, playing: false, loading: false, rate: 1,
      queueRemaining: 0, autoNext: true, previousAvailable: false, completed: false,
      error: null, preferenceError: null, stopAfterCurrent: false },
    persistence: { pendingCount: 0, error: null },
  });
  mockPlayback.playTrack.mockReset();
  mockPlayback.playTrack.mockImplementation(() => {});
  mockStore.listReadings.mockReturnValue([]);
  mockStore.listListenings.mockReturnValue([]);
  mockStore.getBookmarks.mockReturnValue([]);
  mockStore.listNotes.mockReturnValue([]);
  mockStore.getNote.mockReturnValue(null);
  mockStore.saveNote.mockReset();
  mockStore.deleteNote.mockReset();
  mockStore.getReading.mockReturnValue(null);
  mockStore.saveReading.mockReset();
  mockStore.saveReading.mockImplementation((position: Record<string, unknown>) => ({ ...position, updatedAt: 1_800_000_000_000 }));
  (openProgressStore as jest.Mock).mockReturnValue(mockStore);
  (usePlayback as jest.Mock).mockReturnValue(mockPlayback);
});

test('home, library and saved tabs switch with the selected language', async () => {
  const view = await render(<App />);
  expect(await view.findByText(translate('en', 'home.title'))).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.openLibrary') }));
  expect(await view.findByRole('header', { name: translate('en', 'library.title') })).toBeTruthy();

  const library = view.getByRole('tab', { name: translate('en', 'tab.library') });
  await fireEvent.press(library);
  await waitFor(() => expect(view.getByRole('tab', { name: translate('en', 'tab.library') }).props.accessibilityState.selected).toBe(true));

  const saved = view.getByRole('tab', { name: translate('en', 'tab.saved') });
  await fireEvent.press(saved);
  expect(await view.findByRole('header', { name: translate('en', 'saved.title') })).toBeTruthy();
  expect(view.getByText(translate('en', 'saved.noBookmarks'))).toBeTruthy();
  await view.unmount();
}, 15_000);

test('settings saves a language choice before the interface changes', async () => {
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.settings') }));
  expect(await view.findByText(translate('en', 'settings.title'))).toBeTruthy();

  const vietnamese = view.getByRole('radio', { name: translate('en', 'settings.vietnamese') });
  await fireEvent.press(vietnamese);
  expect(mockStore.setAppLanguage).toHaveBeenCalledWith('vi');
  await waitFor(() => expect(view.getByText(translate('vi', 'settings.title'))).toBeTruthy());
  await view.unmount();
});

test('daily reminder is opt-in, schedules a local time, and can be turned off', async () => {
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.settings') }));
  const name = translate('en', 'settings.reminderToggle');
  const control = view.getByRole('switch', { name });
  expect(control.props.value).toBe(false);
  expect(view.getByText(translate('en', 'settings.reminderLocal'))).toBeTruthy();

  await fireEvent(control, 'valueChange', true);
  const evening = view.getByRole('radio', { name: `${translate('en', 'reminder.evening')} ${formatDailyReminderTime({ hour: 20, minute: 30 }, 'en')}` });
  await fireEvent.press(evening);
  await waitFor(() => expect(mockStore.setDailyReminder).toHaveBeenCalledWith(expect.objectContaining({ hour: 20, minute: 30 })));
  expect(ReminderNotifications.scheduleDailyReminderNotification).toHaveBeenCalledWith(expect.objectContaining({ hour: 20, minute: 30 }), 'en', true);
  expect(view.getByRole('switch', { name }).props.value).toBe(true);
  expect(view.getByText(translate('en', 'settings.reminderAt', { time: '8:30 PM' }))).toBeTruthy();

  await fireEvent(view.getByRole('switch', { name }), 'valueChange', false);
  await waitFor(() => expect(ReminderNotifications.cancelDailyReminderNotifications).toHaveBeenCalled());
  expect(mockStore.setDailyReminder).toHaveBeenLastCalledWith(null);
  expect(view.getByRole('switch', { name }).props.value).toBe(false);
  await view.unmount();
});

test('a denied reminder permission stays off and opens the app settings action', async () => {
  const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
  (ReminderNotifications.scheduleDailyReminderNotification as jest.Mock).mockResolvedValueOnce({ status: 'permission-denied' });
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.settings') }));
  const toggle = view.getByRole('switch', { name: translate('en', 'settings.reminderToggle') });
  await fireEvent(toggle, 'valueChange', true);
  await fireEvent.press(view.getByRole('radio', { name: /Morning/ }));

  expect(await view.findByText(translate('en', 'settings.reminderSystemDisabled'))).toBeTruthy();
  expect(view.getByRole('switch', { name: translate('en', 'settings.reminderToggle') }).props.value).toBe(false);
  expect(mockStore.setDailyReminder).not.toHaveBeenCalled();
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'settings.openSystemSettings') }));
  expect(openSettings).toHaveBeenCalledTimes(1);
  await view.unmount();
});

test('an existing reminder reports schedule errors without mislabeling permission', async () => {
  mockStore.getDailyReminder.mockReturnValue({ hour: 7, minute: 30 });
  (ReminderNotifications.scheduleDailyReminderNotification as jest.Mock).mockRejectedValue(new Error('OS scheduler failed'));
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.settings') }));

  expect(await view.findByText(translate('en', 'settings.reminderScheduleFailed'))).toBeTruthy();
  expect(view.queryByText(translate('en', 'settings.reminderSystemDisabled'))).toBeNull();
  expect(view.getByRole('switch', { name: translate('en', 'settings.reminderToggle') }).props.value).toBe(true);
  await view.unmount();
});

test('failed reminder preference writes restore the previous local time and schedule', async () => {
  const previous = { hour: 7, minute: 30 };
  mockStore.getDailyReminder.mockReturnValue(previous);
  mockStore.setDailyReminder.mockImplementationOnce(() => { throw new Error('Disk full'); }).mockImplementationOnce(() => {});
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.settings') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'settings.reminderChangeTime') }));
  const evening = view.getByRole('radio', { name: /Evening/ });
  await fireEvent.press(evening);

  expect(await view.findByText(translate('en', 'settings.reminderScheduleFailed'))).toBeTruthy();
  expect(mockStore.setDailyReminder).toHaveBeenNthCalledWith(1, expect.objectContaining({ hour: 20, minute: 30 }));
  expect(mockStore.setDailyReminder).toHaveBeenNthCalledWith(2, previous);
  expect(ReminderNotifications.cancelDailyReminderNotifications).toHaveBeenCalled();
  expect(ReminderNotifications.scheduleDailyReminderNotification).toHaveBeenLastCalledWith(previous, 'en', false);
  expect(view.getByText(translate('en', 'settings.reminderAt', { time: '7:30 AM' }))).toBeTruthy();
  await view.unmount();
});

test('a failed reminder cancellation keeps the saved reminder and restores its schedule', async () => {
  const previous = { hour: 12, minute: 30 };
  mockStore.getDailyReminder.mockReturnValue(previous);
  (ReminderNotifications.cancelDailyReminderNotifications as jest.Mock).mockRejectedValueOnce(new Error('OS scheduler failed'));
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.settings') }));
  const toggle = view.getByRole('switch', { name: translate('en', 'settings.reminderToggle') });
  await fireEvent(toggle, 'valueChange', false);

  expect(await view.findByText(translate('en', 'settings.reminderScheduleFailed'))).toBeTruthy();
  expect(view.getByRole('switch', { name: translate('en', 'settings.reminderToggle') }).props.value).toBe(true);
  expect(mockStore.setDailyReminder).not.toHaveBeenCalled();
  expect(ReminderNotifications.scheduleDailyReminderNotification).toHaveBeenLastCalledWith(previous, 'en', false);
  await view.unmount();
});

test('a reminder opens the latest listened sutta without starting audio automatically', async () => {
  const savedTrack = track('mn2');
  mockStore.listListenings.mockReturnValue([{ track: savedTrack, position: 40, duration: savedTrack.version.duration_seconds,
    rate: 1, completed: false, updatedAt: 1_800_000_000_000 }]);
  (ReminderNotifications.getLastDailyReminderResponse as jest.Mock).mockResolvedValue({
    identifier: 'reminder-1', date: 1_800_000_000_000,
    data: { kind: 'daily-sutta-reminder', language: 'en', hour: 20, minute: 30 },
  });
  const view = await render(<App />);
  expect(await view.findByRole('header', { name: 'All the Defilements' })).toBeTruthy();
  expect(mockPlayback.playTrack).not.toHaveBeenCalled();
  await view.unmount();
});

test('a reminder without listening history opens the current daily reading and waits for a play tap', async () => {
  (ReminderNotifications.getLastDailyReminderResponse as jest.Mock).mockResolvedValue({
    identifier: 'reminder-daily', date: 1_800_000_000_001,
    data: { kind: 'daily-sutta-reminder', language: 'en', hour: 7, minute: 30 },
  });
  const database = new OfflineTextDatabase();
  const item = dailyReadingForDate(await database.getCatalog(), new Date(), 'en');
  expect(item).toBeTruthy();
  const view = await render(<App />);
  expect(await view.findByRole('header', { name: catalogTitle(item!, 'en') })).toBeTruthy();
  expect(mockPlayback.playTrack).not.toHaveBeenCalled();
  await view.unmount();
});

test('a reminder explains when neither listening history nor a daily offline sutta is available', async () => {
  const getCatalog = jest.spyOn(OfflineTextDatabase.prototype, 'getCatalog').mockResolvedValue({
    schemaVersion: 1, sourceCommit: 'test', documentCount: 0, segmentCount: 0,
    collections: [],
  });
  const alert = jest.spyOn(Alert, 'alert');
  (ReminderNotifications.getLastDailyReminderResponse as jest.Mock).mockResolvedValue({
    identifier: 'reminder-empty', date: 1_800_000_000_002,
    data: { kind: 'daily-sutta-reminder', language: 'en', hour: 7, minute: 30 },
  });
  const view = await render(<App />);
  await waitFor(() => expect(alert).toHaveBeenCalledWith(
    translate('en', 'reminder.openFailedTitle'), translate('en', 'reminder.openFailedBody'),
  ));
  await view.unmount();
  getCatalog.mockRestore();
});

test('app and library share actions send public links through the native share sheet', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.shareApp') }));
  expect(share).toHaveBeenLastCalledWith({
    title: translate('en', 'app.name'),
    message: `${translate('en', 'share.appMessage')}\nhttps://streamentry.github.io/kinh-tang-pali/app/`,
  });
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.library') }));
  const title = 'The Root of All Things';
  await fireEvent.press(await view.findByRole('button', { name: translate('en', 'share.suttaFor', { title }) }));
  expect(share).toHaveBeenLastCalledWith({
    title,
    message: `${title}\nhttps://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/`,
  });
  await view.unmount();
  share.mockRestore();
});

test('daily, home, bookmark, and recent cards all share canonical public sutta links', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
  const page = 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/';
  const saved = { ...track('mn2'), title: 'Kinh mn2' };
  mockStore.listReadings.mockReturnValue([{ pageUrl: page, title: 'Kinh mn1', uid: 'mn1', segmentId: 'mn1:1.2',
    segmentOffset: 0, scrollRatio: 0.4, mode: 'en', column: 'english', textSize: 1, updatedAt: 1_800_000_000_000 }]);
  mockStore.listListenings.mockReturnValue([{ track: saved, position: 20, duration: 120, rate: 1,
    completed: false, updatedAt: 1_800_000_000_000 }]);
  mockStore.getBookmarks.mockReturnValue([{ pageUrl: page, title: 'Kinh mn1', uid: 'mn1', updatedAt: 1_800_000_000_000 }]);
  const view = await render(<App />);

  const daily = await view.findByRole('button', { name: /Read today's/ });
  const dailyLabel = String(daily.props.accessibilityLabel);
  const dailyTitle = dailyLabel.split(': ').slice(1).join(': ');
  const dailyUid = dailyLabel.match(/(?:DN|MN|SN|AN|KN)[0-9][a-z0-9.]*/i)?.[0];
  expect(dailyUid).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'share.suttaFor', { title: dailyTitle }) }));
  expect(share).toHaveBeenLastCalledWith({
    title: dailyTitle,
    message: `${dailyTitle}\nhttps://streamentry.github.io/kinh-tang-pali/sutta/${dailyUid!.slice(0, 2).toLowerCase()}/${dailyUid!.toLowerCase()}/`,
  });

  await fireEvent.press(view.getByRole('button', { name: translate('en', 'share.suttaFor', { title: 'The Root of All Things' }) }));
  expect(share).toHaveBeenLastCalledWith({ title: 'The Root of All Things', message: `The Root of All Things\n${page}` });
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'share.audioFor', { title: 'All the Defilements' }) }));
  expect(share).toHaveBeenLastCalledWith({
    title: 'All the Defilements',
    message: `All the Defilements\n${localizeAudioVersionMetadata('en', saved.version).label}\nhttps://streamentry.github.io/kinh-tang-pali/sutta/mn/mn2/`,
  });

  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.saved') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'share.suttaFor', { title: 'The Root of All Things' }) }));
  expect(share).toHaveBeenLastCalledWith({ title: 'The Root of All Things', message: `The Root of All Things\n${page}` });
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'saved.recent') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'share.suttaFor', { title: 'The Root of All Things' }) }));
  expect(share).toHaveBeenLastCalledWith({ title: 'The Root of All Things', message: `The Root of All Things\n${page}` });
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'share.audioFor', { title: 'All the Defilements' }) }));
  expect(share).toHaveBeenLastCalledWith(expect.objectContaining({
    title: 'All the Defilements', message: expect.stringContaining('/sutta/mn/mn2/'),
  }));
  await view.unmount();
  share.mockRestore();
});

test('sharing from the private note editor shares only the public sutta page', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
  const privateBody = 'Keep this private reflection out of the share sheet.';
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.library') }));
  await fireEvent.press(await view.findByRole('button', { name: /MN1 The Root of All Things/i }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'notes.add') }));
  await fireEvent.changeText(view.getByLabelText(translate('en', 'notes.placeholder')), privateBody);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'notes.sharePage') }));

  expect(share).toHaveBeenLastCalledWith({
    title: 'The Root of All Things',
    message: 'The Root of All Things\nhttps://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/',
  });
  expect(JSON.stringify(share.mock.calls)).not.toContain(privateBody);
  await view.unmount();
  share.mockRestore();
});

test('changing the app language to English changes library titles and opens English text', async () => {
  mockStore.getAppLanguage.mockReturnValue('vi');
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('button', { name: translate('vi', 'nav.settings') }));
  await fireEvent.press(view.getByRole('radio', { name: translate('vi', 'settings.english') }));
  await waitFor(() => expect(view.getByText(translate('en', 'settings.title'))).toBeTruthy());
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.closeSettings') }));
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.library') }));

  expect(await view.findByRole('header', { name: translate('en', 'library.title') })).toBeTruthy();
  expect(view.queryByRole('header', { name: translate('vi', 'library.title') })).toBeNull();
  await view.findByText('The Root of All Things');
  await fireEvent.press(view.getByRole('button', { name: /MN1 The Root of All Things/i }));
  expect(await view.findByText(/So I have heard/i)).toBeTruthy();
  expect(view.queryByText('Tôi nghe như vầy.')).toBeNull();
  expect(view.getByRole('tab', { name: 'English' }).props.accessibilityState.selected).toBe(true);
  await view.unmount();
});


test('offline sutta notes save locally, appear under Saved, and reopen with their text', async () => {
  const pageUrl = 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/';
  const body = 'Notice how the mind adds a story to what is seen.';
  let savedNote: Record<string, unknown> | null = null;
  mockStore.getNote.mockImplementation(() => savedNote);
  mockStore.listNotes.mockImplementation(() => savedNote ? [savedNote] : []);
  mockStore.saveNote.mockImplementation((input: Record<string, unknown>) => {
    savedNote = { ...input, updatedAt: 1_800_000_000_000 };
    return savedNote;
  });
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.library') }));
  await fireEvent.press(await view.findByRole('button', { name: /MN1 The Root of All Things/i }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'notes.add') }));
  await fireEvent.changeText(view.getByLabelText(translate('en', 'notes.placeholder')), body);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'notes.save') }));
  expect(mockStore.saveNote).toHaveBeenCalledWith({
    pageUrl, title: 'The Root of All Things', uid: 'mn1', body,
  });
  expect(view.getByRole('button', { name: translate('en', 'notes.edit') })).toBeTruthy();

  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.back') }));
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.saved') }));
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'saved.notes') }));
  expect(await view.findByText(body)).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'notes.open', { title: 'The Root of All Things' }) }));
  await fireEvent.press(await view.findByRole('button', { name: translate('en', 'notes.edit') }));
  expect(view.getByLabelText(translate('en', 'notes.placeholder')).props.value).toBe(body);
  await view.unmount();
});


test('note read and save errors stay visible without losing the draft', async () => {
  mockStore.getNote.mockImplementation(() => { throw new Error('Corrupt local note'); });
  mockStore.saveNote.mockImplementation(() => { throw new Error('Storage unavailable'); });
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.library') }));
  await fireEvent.press(await view.findByRole('button', { name: /MN1 The Root of All Things/i }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'notes.add') }));
  expect(await view.findByText(translate('en', 'notes.loadFailed'))).toBeTruthy();
  expect(view.getByRole('button', { name: translate('en', 'notes.save') }).props.accessibilityState.disabled).toBe(true);

  const draft = 'A draft to keep if local storage fails.';
  await fireEvent.changeText(view.getByLabelText(translate('en', 'notes.placeholder')), draft);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'notes.save') }));
  expect(await view.findByText(translate('en', 'notes.saveFailed'))).toBeTruthy();
  expect(view.getByLabelText(translate('en', 'notes.placeholder')).props.value).toBe(draft);
  await view.unmount();
});

test('note deletion is confirmed, and storage errors keep the note editor open', async () => {
  const pageUrl = 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/';
  let savedNote: Record<string, unknown> | null = {
    pageUrl, title: 'The Root of All Things', uid: 'mn1', body: 'Keep the mind steady.', updatedAt: 1_800_000_000_000,
  };
  mockStore.getNote.mockImplementation(() => savedNote);
  mockStore.listNotes.mockImplementation(() => savedNote ? [savedNote] : []);
  mockStore.deleteNote.mockImplementation(() => { throw new Error('Storage unavailable'); });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.library') }));
  await fireEvent.press(await view.findByRole('button', { name: /MN1 The Root of All Things/i }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'notes.edit') }));

  const confirmDelete = async () => {
    await fireEvent.press(view.getByRole('button', { name: translate('en', 'notes.delete') }));
    const [title, body, buttons] = alert.mock.calls.at(-1)!;
    expect(title).toBe(translate('en', 'notes.deleteTitle'));
    expect(body).toBe(translate('en', 'notes.deleteBody'));
    expect(buttons?.map(button => button.text)).toEqual([translate('en', 'common.cancel'), translate('en', 'notes.delete')]);
    await act(async () => { buttons?.[1]?.onPress?.(); });
  };

  await confirmDelete();
  expect(await view.findByText(translate('en', 'notes.deleteFailed'))).toBeTruthy();
  expect(view.getByLabelText(translate('en', 'notes.placeholder')).props.value).toBe('Keep the mind steady.');

  mockStore.deleteNote.mockImplementation(() => { savedNote = null; return true; });
  await confirmDelete();
  await waitFor(() => expect(view.getByRole('button', { name: translate('en', 'notes.add') })).toBeTruthy());
  expect(mockStore.deleteNote).toHaveBeenCalledWith(pageUrl);
  await view.unmount();
  alert.mockRestore();
});


test('a corrupt note does not hide saved reading and bookmark records', async () => {
  const bookmark = {
    pageUrl: 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/',
    title: 'The Root of All Things', uid: 'mn1', updatedAt: 1_800_000_000_000,
  };
  mockStore.getBookmarks.mockReturnValue([bookmark]);
  mockStore.listNotes.mockImplementation(() => { throw new Error('Corrupt note record'); });
  const view = await render(<App />);
  expect(await view.findByText(translate('en', 'saved.notesLoadFailed'))).toBeTruthy();
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.saved') }));
  expect(await view.findByRole('button', { name: /Open The Root of All Things/i })).toBeTruthy();
  expect(view.queryByText(translate('en', 'saved.noBookmarks'))).toBeNull();
  await view.unmount();
});


test('offline notes use Vietnamese labels and keep the note private to this device', async () => {
  mockStore.getAppLanguage.mockReturnValue('vi');
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('tab', { name: translate('vi', 'tab.library') }));
  await fireEvent.press(await view.findByRole('button', { name: /MN1 Kinh Pháp Môn Căn Bản/i }));
  await fireEvent.press(view.getByRole('button', { name: translate('vi', 'notes.add') }));
  expect(await view.findByRole('header', { name: translate('vi', 'notes.title', { title: 'Kinh Pháp Môn Căn Bản' }) })).toBeTruthy();
  expect(view.getByText(translate('vi', 'notes.localOnly'))).toBeTruthy();
  expect(view.getByRole('button', { name: translate('vi', 'notes.save') })).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('vi', 'common.close') }));
  expect(alert).not.toHaveBeenCalled();
  expect(view.queryByLabelText(translate('vi', 'notes.placeholder'))).toBeNull();
  await view.unmount();
  alert.mockRestore();
});


test('closing a changed note asks for confirmation and keeps the draft when cancelled', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.library') }));
  await fireEvent.press(await view.findByRole('button', { name: /MN1 The Root of All Things/i }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'notes.add') }));
  const draft = 'A reflection that is not saved yet.';
  await fireEvent.changeText(view.getByLabelText(translate('en', 'notes.placeholder')), draft);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'common.close') }));

  const [title, message, buttons] = alert.mock.calls[0]!;
  expect(title).toBe(translate('en', 'notes.discardTitle'));
  expect(message).toBe(translate('en', 'notes.discardBody'));
  expect(buttons?.map(button => button.text)).toEqual([translate('en', 'common.cancel'), translate('en', 'notes.discard')]);
  expect(view.getByLabelText(translate('en', 'notes.placeholder')).props.value).toBe(draft);

  await act(async () => { buttons?.[0]?.onPress?.(); });
  expect(view.getByLabelText(translate('en', 'notes.placeholder')).props.value).toBe(draft);
  await act(async () => { buttons?.[1]?.onPress?.(); });
  await waitFor(() => expect(view.queryByLabelText(translate('en', 'notes.placeholder'))).toBeNull());
  await view.unmount();
  alert.mockRestore();
});

test('home resumes an English reading with the saved layer and offers a bookmark action', async () => {
  const saved = {
    pageUrl: 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/',
    title: 'MN 1', uid: 'mn1', segmentId: 'mn1:1.4', segmentOffset: 0.5,
    scrollRatio: 0.2, mode: 'vi' as const, column: 'english' as const, textSize: 2, updatedAt: 1_800_000_000_000,
  };
  mockStore.listReadings.mockReturnValue([saved]);
  mockStore.getReading.mockReturnValue(saved);
  const view = await render(<App />);
  const label = translate('en', 'reading.continue', { title: 'The Root of All Things' });
  await fireEvent.press(await view.findByRole('button', { name: label }));
  expect(await view.findByText(/So I have heard/i)).toBeTruthy();
  expect(view.getByRole('tab', { name: 'English' }).props.accessibilityState.selected).toBe(true);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.bookmark') }));
  expect(mockStore.toggleBookmark).toHaveBeenCalledWith(expect.objectContaining({ uid: 'mn1' }));
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.shareSutta') }));
  expect(share).toHaveBeenCalledWith({
    title: 'The Root of All Things',
    message: 'The Root of All Things\nhttps://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/',
  });
  share.mockRestore();
  const openUrl = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.openBrowser') }));
  expect(openUrl).toHaveBeenCalledWith(saved.pageUrl);
  openUrl.mockRestore();
  await view.unmount();
});


test('share errors use a short localized message and keep the reader open', async () => {
  const share = jest.spyOn(Share, 'share').mockRejectedValue(new Error('No share target'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.library') }));
  await fireEvent.press(await view.findByRole('button', { name: /MN1 The Root of All Things/i }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.shareSutta') }));
  await waitFor(() => expect(alert).toHaveBeenCalledWith(
    translate('en', 'error.shareSutta'), translate('en', 'error.shareSuttaUnavailable'),
  ));
  expect(view.getByRole('header', { name: 'The Root of All Things' })).toBeTruthy();
  await view.unmount();
  share.mockRestore();
  alert.mockRestore();
});

test('settings exports a progress snapshot and a cancelled import leaves it unchanged', async () => {
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.settings') }));

  await fireEvent.press(view.getByRole('button', { name: translate('en', 'settings.exportAccessibility') }));
  await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledWith(
    expect.stringMatching(/kinh-tang-pali-progress-.*\.json$/),
    expect.objectContaining({ mimeType: 'application/json', UTI: 'public.json' }),
  ));
  expect(mockStore.exportSnapshot).toHaveBeenCalledTimes(1);
  expect(mockPlayback.flush).toHaveBeenCalled();

  await fireEvent.press(view.getByRole('button', { name: translate('en', 'settings.importAccessibility') }));
  await waitFor(() => expect(DocumentPicker.getDocumentAsync).toHaveBeenCalledTimes(1));
  expect(mockStore.importSnapshot).not.toHaveBeenCalled();
  expect(mockPlayback.stop).not.toHaveBeenCalled();
  await view.unmount();
});

test('recent tab shows one current record per audio version and a reading position', async () => {
  const pageUrl = 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/';
  const reading = {
    pageUrl, title: 'MN 1', uid: 'mn1', segmentId: 'mn1:1.4', segmentOffset: 0.25,
    scrollRatio: 0.4, mode: 'vi' as const, column: 'english' as const, textSize: 1, updatedAt: 1_800_000_000_000,
  };
  const listening = {
    track: {
      uid: 'mn1', title: 'MN 1', pageUrl, version: {
        id: 'original', label: 'Kinh văn Việt 2026', description: 'Dùng lại audio chuẩn hiện có; bắt đầu từ mốc kinh văn.', kind: 'sutta',
        url: 'https://audio.example.org/mn1.mp3', duration_seconds: 120,
        scripture_start_seconds: 0, start_seconds: 0, review_status: 'approved',
      },
    },
    position: 35, duration: 120, completed: false, rate: 1, updatedAt: 1_800_000_000_000,
  };
  mockStore.listReadings.mockReturnValue([reading]);
  mockStore.listListenings.mockReturnValue([listening, { ...listening, position: 60, updatedAt: listening.updatedAt + 1 }]);
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.saved') }));
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'saved.recent') }));

  expect(await view.findByRole('header', { name: translate('en', 'saved.recentReadings') })).toBeTruthy();
  expect(view.getByRole('button', { name: translate('en', 'reading.continue', { title: 'The Root of All Things' }) })).toBeTruthy();
  expect(view.getByRole('header', { name: translate('en', 'saved.recentAudio') })).toBeTruthy();
  expect(await view.findByRole('button', {
    name: translate('en', 'listening.continue', { title: 'The Root of All Things', version: 'Vietnamese 2026' }),
  })).toBeTruthy();
  expect(view.queryByText('Kinh văn Việt 2026')).toBeNull();
  expect(view.getAllByRole('button', {
    name: translate('en', 'listening.continue', { title: 'The Root of All Things', version: 'Vietnamese 2026' }),
  })).toHaveLength(1);
  await fireEvent.press(view.getByRole('button', {
    name: translate('en', 'reading.continue', { title: 'The Root of All Things' }),
  }));
  expect(await view.findByText(/So I have heard/i)).toBeTruthy();
  await view.unmount();
});

test('startup storage failure can open the website and retry into Home', async () => {
  const openUrl = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  (openProgressStore as jest.Mock)
    .mockImplementationOnce(() => { throw new Error('Database unavailable'); })
    .mockReturnValue(mockStore);
  const view = await render(<App />);
  expect(view.getByText(translate('en', 'app.openDataError'))).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'common.readOnWebsite') }));
  expect(openUrl).toHaveBeenCalledWith('https://streamentry.github.io/kinh-tang-pali/');
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'common.retry') }));
  expect(await view.findByRole('header', { name: translate('en', 'home.title') })).toBeTruthy();
  await view.unmount();
  openUrl.mockRestore();
});

test('home opens its daily reading shortcut in the local reader', async () => {
  const view = await render(<App />);
  const daily = await view.findByRole('button', { name: /Read today's/ });
  const label = String(daily.props.accessibilityLabel);
  const title = label.split(': ').slice(1).join(': ');
  await fireEvent.press(daily);
  expect(await view.findByRole('header', { name: title })).toBeTruthy();
  await view.unmount();
});

test('Home opens recent history when more than four reading positions are saved', async () => {
  const readings = Array.from({ length: 5 }, (_, index) => ({
    pageUrl: `https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn${index + 1}/`,
    title: `MN ${index + 1}`, uid: `mn${index + 1}`, segmentId: `mn${index + 1}:1.1`,
    segmentOffset: 0, scrollRatio: 0.1, mode: 'en' as const, column: 'english' as const,
    textSize: 1, updatedAt: 1_800_000_000_000 - index,
  }));
  mockStore.listReadings.mockReturnValue(readings);
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'home.history') }));
  expect(await view.findByRole('header', { name: translate('en', 'saved.recentReadings') })).toBeTruthy();
  await view.unmount();
});

test('settings source action opens the credits page', async () => {
  const openUrl = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.settings') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'settings.sources') }));
  expect(openUrl).toHaveBeenCalledWith('https://streamentry.github.io/kinh-tang-pali/credits/');
  openUrl.mockRestore();
  await view.unmount();
});

test('resuming a saved recording loads the current same-version queue and presents localized playback', async () => {
  const pageUrl = 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/';
  const original = {
    id: 'original', label: 'Vietnamese 2026', description: 'Sutta reading', kind: 'sutta',
    url: 'https://audio.example.org/mn1.mp3', duration_seconds: 120,
    scripture_start_seconds: 0, start_seconds: 0, review_status: 'approved',
  };
  const nextVersion = { ...original, url: 'https://audio.example.org/mn2.mp3' };
  const playlist = [
    { uid: 'mn1', title: 'The Root of All Things', order: 1, url: original.url, duration_seconds: 120,
      scripture_start_seconds: 0, review_status: 'approved', versions: [original] },
    { uid: 'mn2', title: 'All the Defilements', order: 2, url: nextVersion.url, duration_seconds: 120,
      scripture_start_seconds: 0, review_status: 'approved', versions: [nextVersion] },
  ];
  const savedListening = {
    track: { uid: 'mn1', title: 'MN 1', pageUrl, version: { ...original, url: 'https://audio.example.org/mn1-old.mp3' } },
    position: 35, duration: 120, completed: false, rate: 1, updatedAt: 1_800_000_000_000,
  };
  mockStore.listListenings.mockReturnValue([savedListening]);
  const savedFetch = global.fetch;
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const fetchMock = jest.fn(async () => ({ ok: true, json: async () => playlist }) as never);
  global.fetch = fetchMock as never;
  try {
    const view = await render(<App />);
    const continueLabel = translate('en', 'listening.continue', { title: 'The Root of All Things', version: 'Vietnamese 2026' });
    await fireEvent.press(await view.findByRole('button', { name: continueLabel }));
    await waitFor(() => expect(mockPlayback.playTrack).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('audio-playlists/mn/all.json'), expect.anything());
    const [current, _position, next] = mockPlayback.playTrack.mock.calls[0];
    expect(current).toEqual(expect.objectContaining({ uid: 'mn1', title: 'The Root of All Things' }));
    expect(next).toEqual([expect.objectContaining({ uid: 'mn2', title: 'All the Defilements' })]);
    expect(alert).toHaveBeenCalledWith(translate('en', 'error.audioUpdatedTitle'), translate('en', 'error.audioUpdatedBody'));
    mockPlayback.playTrack.mockClear();
    await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.saved') }));
    await fireEvent.press(view.getByRole('tab', { name: translate('en', 'saved.recent') }));
    await fireEvent.press(view.getByRole('button', { name: continueLabel }));
    await waitFor(() => expect(mockPlayback.playTrack).toHaveBeenCalled());
  } finally {
    global.fetch = savedFetch;
    alert.mockRestore();
  }
});


test('App forwards player controls and unsaved-progress retries to the playback controller', async () => {
  const pageUrl = 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/';
  const track = {
    uid: 'mn1', title: 'The Root of All Things', pageUrl,
    version: { id: 'original', label: 'Vietnamese 2026', description: 'Sutta reading', kind: 'sutta',
      url: 'https://audio.example.org/mn1.mp3', duration_seconds: 120,
      scripture_start_seconds: 20, start_seconds: 0, review_status: 'pending' },
  };
  Object.assign(mockPlayback, {
    track,
    status: { ...mockPlayback.status, position: 35, duration: 120, playing: true,
      queueRemaining: 2, previousAvailable: true, error: 'Network request failed' },
    persistence: { pendingCount: 1, error: 'Could not save listening position.' },
  });
  for (const method of [mockPlayback.toggle, mockPlayback.retry, mockPlayback.retrySaves, mockPlayback.stop,
    mockPlayback.seek, mockPlayback.skip, mockPlayback.nextTrack, mockPlayback.previousTrack, mockPlayback.setRate,
    mockPlayback.setAutoNext]) method.mockClear();
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.retrySave') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.pauseAudio') }));
  await fireEvent.press(view.getByRole('button', {
    name: translate('en', 'player.open', { title: track.title }),
  }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.pause') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.back15') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.forward15') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.previous') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.next') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.rate', { rate: 1.5 }) }));
  await fireEvent(view.getByRole('switch', { name: translate('en', 'player.autoNextAccessibility') }), 'valueChange', false);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.summary') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.sutta') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.retry') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.stop') }));
  expect(mockPlayback.retrySaves).toHaveBeenCalledTimes(1);
  expect(mockPlayback.toggle).toHaveBeenCalledTimes(2);
  expect(mockPlayback.skip).toHaveBeenNthCalledWith(1, -15);
  expect(mockPlayback.skip).toHaveBeenNthCalledWith(2, 15);
  expect(mockPlayback.previousTrack).toHaveBeenCalledTimes(1);
  expect(mockPlayback.nextTrack).toHaveBeenCalledTimes(1);
  expect(mockPlayback.setRate).toHaveBeenCalledWith(1.5);
  expect(mockPlayback.setAutoNext).toHaveBeenCalledWith(false);
  expect(mockPlayback.seek).toHaveBeenNthCalledWith(1, 0);
  expect(mockPlayback.seek).toHaveBeenNthCalledWith(2, 20);
  expect(mockPlayback.retry).toHaveBeenCalledTimes(1);
  expect(mockPlayback.stop).toHaveBeenCalledTimes(1);
  await view.unmount();
});

test('valid backup import stops audio, suspends the reader, and imports the selected snapshot', async () => {
  const snapshot = { schemaVersion: 1, readings: [], listenings: [], bookmarks: [] };
  const fileMock = File as unknown as { nextText: string; nextSize: number };
  fileMock.nextText = JSON.stringify(snapshot);
  fileMock.nextSize = 12;
  (DocumentPicker.getDocumentAsync as jest.Mock).mockResolvedValueOnce({
    canceled: false, assets: [{ uri: 'file:///progress.json' }],
  });
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.settings') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'settings.importAccessibility') }));
  await waitFor(() => expect(mockStore.importSnapshot).toHaveBeenCalledWith(snapshot, 'https://streamentry.github.io/kinh-tang-pali/'));
  expect(mockPlayback.stop).toHaveBeenCalledTimes(1);
  expect(view.getByRole('header', { name: translate('en', 'home.title') })).toBeTruthy();
  await view.unmount();
});

test('oversized backup is rejected before stopping audio or changing stored progress', async () => {
  const fileMock = File as unknown as { nextText: string; nextSize: number };
  fileMock.nextText = JSON.stringify({ schemaVersion: 1 });
  fileMock.nextSize = 20 * 1024 * 1024 + 1;
  (DocumentPicker.getDocumentAsync as jest.Mock).mockResolvedValueOnce({
    canceled: false, assets: [{ uri: 'file:///too-large.json' }],
  });
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.settings') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'settings.importAccessibility') }));
  await waitFor(() => expect(mockPlayback.stop).not.toHaveBeenCalled());
  expect(mockStore.importSnapshot).not.toHaveBeenCalled();
  await view.unmount();
  fileMock.nextText = '';
  fileMock.nextSize = 0;
});


test('saved audio falls back to bundled same-version neighbors when the live queue is unavailable', async () => {
  const database = new OfflineTextDatabase();
  const bundled = await database.getAudioPlaylist('mn');
  const current = bundled.find(item => item.uid === 'mn1')!;
  const version = current.versions[0];
  const manifest = {
    v: 1, uid: current.uid, title: current.title,
    pagePath: '/kinh-tang-pali/sutta/mn/mn1/', versions: current.versions,
  };
  mockStore.listListenings.mockReturnValue([{
    track: { uid: current.uid, title: current.title, pageUrl: 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/', version },
    position: 20, duration: version.duration_seconds, completed: false, rate: 1, updatedAt: 1_800_000_000_000,
  }]);
  mockPlayback.playTrack.mockImplementation((playingTrack: unknown, _position: unknown, queue: unknown[]) => {
    Object.assign(mockPlayback, { track: playingTrack, status: { ...mockPlayback.status, queueRemaining: queue.length } });
  });
  const savedFetch = global.fetch;
  const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
    if (String(input).includes('audio-playlists/')) return { ok: false, json: async () => ({}) } as Response;
    return { ok: true, json: async () => manifest } as Response;
  });
  global.fetch = fetchMock as never;
  try {
    const view = await render(<App />);
    const audioVersion = localizeAudioVersionMetadata('en', version);
    const continueLabel = translate('en', 'listening.continue', { title: 'The Root of All Things', version: audioVersion.label });
    await fireEvent.press(await view.findByRole('button', { name: continueLabel }));
    expect(await view.findByText(translate('en', 'error.audioQueueFallback'))).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [playingTrack, _position, queue] = mockPlayback.playTrack.mock.calls[0];
    expect(playingTrack.uid).toBe('mn1');
    expect(playingTrack.version.label).toBe(audioVersion.label);
    expect(queue.length).toBeGreaterThan(0);
    expect(queue.every((neighbor: { version: { id: string } }) => neighbor.version.id === version.id)).toBe(true);
    await view.unmount();
  } finally {
    global.fetch = savedFetch;
  }
});


test('a saved sutta URL opens the matching offline page from the app link', async () => {
  const initialUrl = jest.spyOn(Linking, 'getInitialURL').mockResolvedValue('https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/');
  const view = await render(<App />);
  expect(await view.findByText(/So I have heard/)).toBeTruthy();
  expect(view.getAllByText('The Root of All Things').length).toBeGreaterThan(0);
  await view.unmount();
});

test('bookmark write failure is visible, recoverable, and does not close the reader', async () => {
  mockStore.toggleBookmark.mockImplementationOnce(() => { throw new Error('Bookmark write failed.'); });
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.library') }));
  await fireEvent.press(await view.findByRole('button', { name: /MN1 The Root of All Things/i }));
  await fireEvent.press(await view.findByRole('button', { name: translate('en', 'nav.bookmark') }));
  expect(await view.findByRole('alert')).toBeTruthy();
  expect(view.getAllByText('The Root of All Things').length).toBeGreaterThan(0);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'common.retry') }));
  await waitFor(() => expect(view.queryByRole('alert')).toBeNull());
  expect(view.getAllByText('The Root of All Things').length).toBeGreaterThan(0);
  await view.unmount();
});


test('audio load failure explains the missing connection and keeps the saved item', async () => {
  const pageUrl = 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/';
  const savedListening = {
    track: { uid: 'mn1', title: 'MN 1', pageUrl, version: {
      id: 'original', label: 'Vietnamese 2026', description: 'Sutta', kind: 'sutta',
      url: 'https://audio.example.org/mn1.mp3', duration_seconds: 120,
      scripture_start_seconds: 0, start_seconds: 0, review_status: 'approved',
    } },
    position: 35, duration: 120, completed: false, rate: 1, updatedAt: 1_800_000_000_000,
  };
  mockStore.listListenings.mockReturnValue([savedListening]);
  const savedFetch = global.fetch;
  const fetchMock = jest.fn(async () => ({ ok: false, json: async () => ({}) }) as Response);
  global.fetch = fetchMock as never;
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    const view = await render(<App />);
    const label = translate('en', 'listening.continue', { title: 'The Root of All Things', version: 'Vietnamese 2026' });
    await fireEvent.press(await view.findByRole('button', { name: label }));
    await waitFor(() => expect(alert).toHaveBeenCalledWith(
      translate('en', 'error.audioOpenTitle'), translate('en', 'reader.audioNotOnWebsite'),
    ));
    expect(mockPlayback.playTrack).not.toHaveBeenCalled();
    await view.unmount();
  } finally {
    global.fetch = savedFetch;
    alert.mockRestore();
  }
});

test('offline reader progress errors remain visible after the sutta title loads', async () => {
  mockStore.getReading.mockImplementation(() => { throw new Error('Network request failed'); });
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.library') }));
  await fireEvent.press(await view.findByRole('button', { name: /MN1 The Root of All Things/i }));
  expect(mockStore.getReading).toHaveBeenCalled();
  expect(await view.findByText(translate('en', 'error.libraryUnavailable'))).toBeTruthy();
  expect(view.getByRole('header', { name: 'The Root of All Things' })).toBeTruthy();
  await view.unmount();
});

test('Saved bookmark opens its offline sutta and selected English passage', async () => {
  mockStore.getBookmarks.mockReturnValue([{
    pageUrl: 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/',
    title: 'MN 1', uid: 'mn1', updatedAt: 1_800_000_000_000,
  }]);
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.saved') }));
  await fireEvent.press(view.getByRole('button', { name: `${translate('en', 'common.open')} The Root of All Things` }));
  expect(await view.findByText(/So I have heard/i)).toBeTruthy();
  await view.unmount();
});

test('Saved bookmark removal updates the local collection and shows empty state', async () => {
  const bookmark = {
    pageUrl: 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/',
    title: 'MN 1', uid: 'mn1', updatedAt: 1_800_000_000_000,
  };
  let saved = true;
  mockStore.getBookmarks.mockImplementation(() => saved ? [bookmark] : []);
  mockStore.toggleBookmark.mockImplementation(() => { saved = false; });
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.saved') }));
  const title = 'The Root of All Things';
  await fireEvent.press(view.getByRole('button', { name: `${translate('en', 'nav.removeBookmark')} ${title}` }));
  expect(mockStore.toggleBookmark).toHaveBeenCalledWith(expect.objectContaining({ uid: 'mn1' }));
  expect(await view.findByText(translate('en', 'saved.noBookmarks'))).toBeTruthy();
  await view.unmount();
});

test('Saved bookmark removal failure stays visible and can be retried', async () => {
  const bookmark = {
    pageUrl: 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/',
    title: 'MN 1', uid: 'mn1', updatedAt: 1_800_000_000_000,
  };
  mockStore.getBookmarks.mockReturnValue([bookmark]);
  mockStore.toggleBookmark.mockImplementationOnce(() => { throw new Error('bookmark store unavailable'); });
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.saved') }));
  await fireEvent.press(view.getByRole('button', {
    name: `${translate('en', 'nav.removeBookmark')} The Root of All Things`,
  }));
  expect(await view.findByRole('alert')).toBeTruthy();
  expect(view.getByRole('button', {
    name: `${translate('en', 'nav.removeBookmark')} The Root of All Things`,
  })).toBeTruthy();
  await view.unmount();
});


test('backup export waits for failed reading progress and retries before sharing', async () => {
  mockStore.saveReading.mockImplementation(() => { throw new Error('reading store unavailable'); });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.library') }));
  await fireEvent.press(await view.findByRole('button', { name: /MN1 The Root of All Things/i }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.back') }));
  expect(await view.findByRole('alert')).toBeTruthy();
  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.home') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'nav.settings') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'settings.exportAccessibility') }));
  await waitFor(() => expect(alert).toHaveBeenCalledWith(
    translate('en', 'error.createBackup'), translate('en', 'error.progressSave'),
  ));
  expect(Sharing.shareAsync).not.toHaveBeenCalled();

  const fileMock = File as unknown as { nextText: string; nextSize: number };
  fileMock.nextText = JSON.stringify({ format: 'kinh-tang-pali-progress', version: 1, exportedAt: 1_800_000_000_000, readings: [], listenings: [], bookmarks: [] });
  fileMock.nextSize = 12;
  (DocumentPicker.getDocumentAsync as jest.Mock).mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///restore.json' }] });
  alert.mockClear();
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'settings.importAccessibility') }));
  await waitFor(() => expect(alert).toHaveBeenCalledWith(
    translate('en', 'error.importBackup'), translate('en', 'error.progressSave'),
  ));
  expect(mockStore.importSnapshot).not.toHaveBeenCalled();

  mockStore.saveReading.mockImplementation((position: Record<string, unknown>) => ({ ...position, updatedAt: 1_800_000_000_001 }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'common.retry') }));
  await waitFor(() => expect(view.queryByRole('alert')).toBeNull());
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'settings.exportAccessibility') }));
  await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalled());
  await view.unmount();
  alert.mockRestore();
});

test('a failed saved-history read shows a retry action and clears after storage recovers', async () => {
  mockStore.listReadings.mockImplementationOnce(() => { throw new Error('History store unavailable'); });
  const view = await render(<App />);
  expect(await view.findByRole('alert')).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'common.retry') }));
  await waitFor(() => expect(view.queryByRole('alert')).toBeNull());
  await view.unmount();
});

test('reader audio selection reaches the native queue with English metadata', async () => {
  const database = new OfflineTextDatabase();
  const playlist = await database.getAudioPlaylist('mn');
  const mn1 = playlist.find(item => item.uid === 'mn1')!;
  const version = mn1.versions[0];
  const savedFetch = global.fetch;
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => playlist }) as Response) as never;
  try {
    const view = await render(<App />);
    await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.library') }));
    await fireEvent.press(await view.findByRole('button', { name: /MN1 The Root of All Things/i }));
    await fireEvent.press(view.getByRole('button', { name: translate('en', 'reader.openAudio') }));
    await view.findByText(translate('en', 'reader.audioNeedsInternet'));
    const audioVersion = localizeAudioVersionMetadata('en', version);
    await fireEvent.press(view.getByRole('button', { name: translate('en', 'reader.playVersion', { version: audioVersion.label }) }));
    await waitFor(() => expect(mockPlayback.playTrack).toHaveBeenCalled());
    expect(mockPlayback.playTrack.mock.calls[0][0]).toEqual(expect.objectContaining({
      uid: 'mn1', title: 'The Root of All Things', version: { ...version, ...audioVersion },
    }));
    await view.unmount();
  } finally { global.fetch = savedFetch; }
});


test('hardware Back exits Saved, then closes a reading, and stays on Home', async () => {
  type BackHandlerListener = Parameters<typeof BackHandler.addEventListener>[1];
  let onBack: BackHandlerListener | undefined;
  const pressBack = () => onBack?.({} as Parameters<BackHandlerListener>[0]);
  const remove = jest.fn();
  const listener = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, callback) => {
    onBack = callback;
    return { remove } as never;
  });
  const view = await render(<App />);
  expect(pressBack()).toBe(false);

  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.saved') }));
  await act(async () => { expect(pressBack()).toBe(true); });
  await waitFor(() => expect(view.getByRole('header', { name: translate('en', 'home.title') })).toBeTruthy());

  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'tab.library') }));
  await fireEvent.press(await view.findByRole('button', { name: /MN1 The Root of All Things/i }));
  expect(await view.findByText(/So I have heard/)).toBeTruthy();
  await act(async () => {
    expect(pressBack()).toBe(true);
    await new Promise(resolve => setImmediate(resolve));
  });
  expect(await view.findByRole('header', { name: translate('en', 'library.title') })).toBeTruthy();

  await view.unmount();
  expect(remove).toHaveBeenCalled();
  listener.mockRestore();
});
