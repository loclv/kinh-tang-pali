import React from 'react';
import { Alert, AppState, BackHandler, Linking } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { translate } from '../src/localization';

const mockTrack = {
  uid: 'mn1', title: 'MN 1', pageUrl: 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/',
  version: { id: 'original', label: 'Vietnamese 2026', description: 'Sutta', kind: 'sutta',
    url: 'https://audio.example.org/mn1.mp3', duration_seconds: 120, start_seconds: 0,
    scripture_start_seconds: 0, review_status: 'approved' },
};
const mockStore = {
  getAppLanguage: jest.fn(() => 'en'), setAppLanguage: jest.fn(),
  listReadings: jest.fn(() => []), listListenings: jest.fn(() => []), getBookmarks: jest.fn(() => []), listNotes: jest.fn(() => []),
  getNote: jest.fn(() => null), saveNote: jest.fn(), deleteNote: jest.fn(),
  getReading: jest.fn(() => null), toggleBookmark: jest.fn(), saveReading: jest.fn(),
  getAutoNext: jest.fn(() => true), setAutoNext: jest.fn(), getDailyReminder: jest.fn(() => null), setDailyReminder: jest.fn(), exportSnapshot: jest.fn(() => ({})), importSnapshot: jest.fn(),
};
const mockPlayback = {
  track: mockTrack,
  status: { position: 0, duration: 120, playing: false, loading: false, rate: 1, queueRemaining: 0,
    autoNext: true, previousAvailable: false, completed: false, error: null, preferenceError: null, stopAfterCurrent: false },
  persistence: { pendingCount: 0, error: null },
  flush: jest.fn(() => true), stop: jest.fn(() => true), toggle: jest.fn(), retry: jest.fn(), retrySaves: jest.fn(),
  pause: jest.fn(), stopAfterCurrent: jest.fn(), seek: jest.fn(), skip: jest.fn(), nextTrack: jest.fn(),
  previousTrack: jest.fn(), setRate: jest.fn(), setAutoNext: jest.fn(), playTrack: jest.fn(),
};

let App: React.ComponentType;
beforeAll(() => {
  jest.doMock('../src/storage', () => ({ openProgressStore: () => mockStore }));
  jest.doMock('../src/usePlayback', () => ({ usePlayback: () => mockPlayback }));
  jest.doMock('../src/PlayerSheet', () => {
    const ReactModule = require('react');
    const { Pressable, Text } = require('react-native');
    return {
      PlayerSheet: ({ visible, onRead }: { visible: boolean; onRead(url: string): void }) => visible
        ? ReactModule.createElement(Pressable, { accessibilityRole: 'button', accessibilityLabel: 'Try untrusted link',
          onPress: () => onRead('https://evil.example/not-in-library') }, ReactModule.createElement(Text, null, 'Open')) : null,
      MiniPlayer: ({ playback, onOpen }: { playback: typeof mockPlayback; onOpen(): void }) => playback.track
        ? ReactModule.createElement(Pressable, { accessibilityRole: 'button', accessibilityLabel: 'Open player', onPress: onOpen }, ReactModule.createElement(Text, null, 'Player')) : null,
      ListeningSaveNotice: () => null,
    };
  });
  App = require('../App').default;
});

test('the player cannot open an untrusted page URL', async () => {
  const initial = jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
  const link = jest.spyOn(Linking, 'addEventListener').mockImplementation(() => ({ remove: jest.fn() }) as never);
  const appState = jest.spyOn(AppState, 'addEventListener').mockImplementation(() => ({ remove: jest.fn() }) as never);
  const backHandler = jest.spyOn(BackHandler, 'addEventListener').mockImplementation(() => ({ remove: jest.fn() }) as never);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const view = await render(<App />);
  await fireEvent.press(view.getByRole('button', { name: 'Open player' }));
  await fireEvent.press(view.getByRole('button', { name: 'Try untrusted link' }));
  expect(alert).toHaveBeenCalledWith(translate('en', 'error.cannotOpenSutta'), translate('en', 'error.linkNotInLibrary'));
  expect(view.queryByRole('header', { name: 'evil.example' })).toBeNull();
  await act(async () => { await view.unmount(); });
  initial.mockRestore(); link.mockRestore(); appState.mockRestore(); backHandler.mockRestore(); alert.mockRestore();
});
