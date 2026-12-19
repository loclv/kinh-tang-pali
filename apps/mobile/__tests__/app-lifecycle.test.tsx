import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { translate } from '../src/localization';

const mockDay = { value: 'day-one' };
const dailyItem = {
  id: 1, collection: 'an', uid: 'an4.55', order: 1,
  title: 'A Happy Pair of Household‍ers', titleEnglish: 'With Jīvaka', titlePali: 'Jīvakasutta',
  hasEnglishText: true, status: 'published', segmentCount: 55, hasProjectData: true, audioAvailable: false,
};
const mockCatalog = {
  schemaVersion: 1, sourceCommit: 'test', documentCount: 1, segmentCount: 55,
  collections: [
    { code: 'mn', titleVi: 'MN', titlePali: 'Majjhima', documents: [] },
    { code: 'dn', titleVi: 'DN', titlePali: 'Dīgha', documents: [] },
    { code: 'sn', titleVi: 'SN', titlePali: 'Saṁyutta', documents: [] },
    { code: 'an', titleVi: 'AN', titlePali: 'Aṅguttara', documents: [dailyItem] },
    { code: 'kn', titleVi: 'KN', titlePali: 'Khuddaka', documents: [] },
  ],
};
const mockDatabase = {
  manifest: { documentCount: 1, segmentCount: 55 },
  getCatalog: jest.fn(async () => mockCatalog),
  getDocument: jest.fn(async () => { throw new Error('not used'); }),
  getAudioPlaylist: jest.fn(async () => []),
  search: jest.fn(async () => []),
};
const mockStore = {
  getAppLanguage: jest.fn(() => 'en'), setAppLanguage: jest.fn(),
  listReadings: jest.fn(() => []), listListenings: jest.fn(() => []), getBookmarks: jest.fn(() => []), listNotes: jest.fn(() => []),
  getNote: jest.fn(() => null), saveNote: jest.fn(), deleteNote: jest.fn(),
  getReading: jest.fn(() => null), toggleBookmark: jest.fn(), saveReading: jest.fn(),
  getAutoNext: jest.fn(() => true), setAutoNext: jest.fn(), getDailyReminder: jest.fn(() => null), setDailyReminder: jest.fn(), exportSnapshot: jest.fn(() => ({})), importSnapshot: jest.fn(),
};
const mockPlayback = {
  track: null,
  status: { position: 0, duration: 0, playing: false, loading: false, rate: 1, queueRemaining: 0,
    autoNext: true, previousAvailable: false, completed: false, error: null, preferenceError: null, stopAfterCurrent: false },
  persistence: { pendingCount: 0, error: null },
  flush: jest.fn(() => true), stop: jest.fn(() => true), toggle: jest.fn(), retry: jest.fn(), retrySaves: jest.fn(),
  pause: jest.fn(), stopAfterCurrent: jest.fn(), seek: jest.fn(), skip: jest.fn(), nextTrack: jest.fn(),
  previousTrack: jest.fn(), setRate: jest.fn(), setAutoNext: jest.fn(), playTrack: jest.fn(),
};

jest.doMock('../src/storage', () => ({ openProgressStore: () => mockStore }));
jest.doMock('../src/usePlayback', () => ({ usePlayback: () => mockPlayback }));
jest.doMock('../src/offline-text-database', () => ({ useOfflineTextDatabase: () => ({ status: 'ready', database: mockDatabase }) }));
jest.doMock('../src/daily-reading', () => ({
  ...jest.requireActual('../src/daily-reading'),
  localDateKey: () => mockDay.value,
}));
jest.doMock('../src/NativeReaderScreen', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    NativeReaderScreen: React.forwardRef((_props: unknown, ref: unknown) => {
      React.useImperativeHandle(ref, () => ({
        capture: async () => true, goBack: jest.fn(), navigate: async () => true, reload: jest.fn(), suspend: jest.fn(),
      }), []);
      return React.createElement(View, { testID: 'mock-native-reader' });
    }),
  };
});

let App: React.ComponentType;
beforeAll(() => { App = require('../App').default; });
beforeEach(() => {
  mockDay.value = 'day-one';
  mockDatabase.getCatalog.mockClear();
});

test('home refreshes the daily reading only when the app returns on a new local date', async () => {
  let onChange: ((state: string) => void) | undefined;
  const remove = jest.fn();
  const addListener = jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    onChange = listener as (state: string) => void;
    return { remove } as never;
  });
  const view = await render(<App />);
  expect(await view.findByText(translate('en', 'daily.title'))).toBeTruthy();
  await waitFor(() => expect(mockDatabase.getCatalog).toHaveBeenCalledTimes(1));

  await act(async () => { onChange?.('background'); });
  expect(mockDatabase.getCatalog).toHaveBeenCalledTimes(1);
  await act(async () => { onChange?.('active'); });
  expect(mockDatabase.getCatalog).toHaveBeenCalledTimes(1);

  mockDay.value = 'day-two';
  await act(async () => { onChange?.('active'); });
  await waitFor(() => expect(mockDatabase.getCatalog).toHaveBeenCalledTimes(2));
  expect(view.getByText('With Jīvaka')).toBeTruthy();
  await view.unmount();
  expect(remove).toHaveBeenCalled();
  addListener.mockRestore();
});

test('a bundled catalog read failure hides only the daily card', async () => {
  const addListener = jest.spyOn(AppState, 'addEventListener').mockImplementation(() => ({ remove: jest.fn() }) as never);
  mockDatabase.getCatalog.mockRejectedValueOnce(new Error('temporary read failure'));
  const view = await render(<App />);
  expect(await view.findByRole('header', { name: translate('en', 'home.title') })).toBeTruthy();
  expect(view.queryByText(translate('en', 'daily.title'))).toBeNull();
  await view.unmount();
  addListener.mockRestore();
});
