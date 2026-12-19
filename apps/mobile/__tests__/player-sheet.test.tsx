import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { LanguageProvider } from '../src/LanguageProvider';
import { ListeningSaveNotice, MiniPlayer, PlayerSheet } from '../src/PlayerSheet';
import { translate } from '../src/localization';

const track = {
  uid: 'mn1',
  title: 'The Root of All Things',
  pageUrl: 'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/',
  version: {
    id: 'original', label: 'Kinh văn Việt 2026', description: 'Dùng lại audio chuẩn hiện có; bắt đầu từ mốc kinh văn.', kind: 'sutta',
    url: 'https://streamentry.github.io/kinh-tang-pali/audio/mn1.mp3', duration_seconds: 120,
    scripture_start_seconds: 20, start_seconds: 0, review_status: 'pending',
  },
};

type TestPlayback = {
  track: typeof track | null;
  status: {
    position: number; duration: number; playing: boolean; loading: boolean; completed: boolean;
    error: string | null; rate: number; autoNext: boolean; queueRemaining: number;
    previousAvailable: boolean; stopAfterCurrent: boolean; preferenceError: string | null;
  };
  persistence: { pendingCount: number; error: string | null };
  toggle: jest.Mock; skip: jest.Mock; seek: jest.Mock; setAutoNext: jest.Mock;
  stopAfterCurrent: jest.Mock;
  previousTrack: jest.Mock; nextTrack: jest.Mock; setRate: jest.Mock; stop: jest.Mock;
  retry: jest.Mock; retrySaves: jest.Mock; flush: jest.Mock; playTrack: jest.Mock;
  queueNotice?: string | null;
};

function playback(overrides: Partial<TestPlayback> = {}): TestPlayback {
  const defaults: TestPlayback = {
    track,
    status: {
      position: 30, duration: 120, playing: false, loading: false, completed: false,
      error: null, rate: 1, autoNext: true, queueRemaining: 2,
      previousAvailable: true, stopAfterCurrent: false, preferenceError: null,
    },
    persistence: { pendingCount: 0, error: null },
    toggle: jest.fn(), skip: jest.fn(), seek: jest.fn(), setAutoNext: jest.fn(),
    stopAfterCurrent: jest.fn(),
    previousTrack: jest.fn(), nextTrack: jest.fn(), setRate: jest.fn(), stop: jest.fn(),
    retry: jest.fn(), retrySaves: jest.fn(), flush: jest.fn(() => true), playTrack: jest.fn(),
  };
  return {
    ...defaults,
    ...overrides,
    status: { ...defaults.status, ...overrides.status },
    persistence: { ...defaults.persistence, ...overrides.persistence },
  };
}

const renderPlayer = async (value: ReturnType<typeof playback>, onClose = jest.fn(), onRead = jest.fn(), onInteraction = jest.fn(), onShare = jest.fn(), visible = true) => {
  const view = await render(<LanguageProvider store={null}>
    <PlayerSheet visible={visible} onClose={onClose} playback={value as never} onRead={onRead} onInteraction={onInteraction} onShare={onShare} />
  </LanguageProvider>);
  return { view, onClose, onRead, onInteraction, onShare };
};

test('player controls preserve auto-next, track navigation, rate, seek, and reading actions', async () => {
  const state = playback();
  const { view, onClose, onRead, onInteraction, onShare } = await renderPlayer(state);
  expect(view.getByText(/Vietnamese 2026/)).toBeTruthy();
  expect(view.queryByText('Kinh văn Việt 2026')).toBeNull();

  const autoNext = view.getByRole('switch', { name: translate('en', 'player.autoNextAccessibility') });
  expect(autoNext.props.value).toBe(true);
  await fireEvent(autoNext, 'valueChange', false);
  expect(state.setAutoNext).toHaveBeenCalledWith(false);

  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.shareTrack') }));
  expect(onShare).toHaveBeenCalledWith(track);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.play') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.back15') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.forward15') }));
  expect(state.toggle).toHaveBeenCalledTimes(1);
  expect(state.skip).toHaveBeenNthCalledWith(1, -15);
  expect(state.skip).toHaveBeenNthCalledWith(2, 15);

  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.next') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.previous') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.rate', { rate: 1.5 }) }));
  expect(state.nextTrack).toHaveBeenCalledTimes(1);
  expect(state.previousTrack).toHaveBeenCalledTimes(1);
  expect(state.setRate).toHaveBeenCalledWith(1.5);

  const slider = view.getByTestId('mock-slider');
  await fireEvent(slider, 'slidingStart', 25);
  await fireEvent(slider, 'valueChange', 40);
  await fireEvent(slider, 'slidingComplete', 40);
  expect(state.seek).toHaveBeenCalledWith(40);
  await fireEvent(slider, 'valueChange', 55);
  expect(state.seek).toHaveBeenCalledWith(55);
  expect(onInteraction).toHaveBeenCalled();

  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.summary') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.sutta') }));
  expect(state.seek).toHaveBeenNthCalledWith(3, 0);
  expect(state.seek).toHaveBeenNthCalledWith(4, 20);

  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.showInfo') }));
  expect(view.getByText('Reuses the standard Vietnamese audio and starts at the sutta text.')).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.read') }));
  expect(onRead).toHaveBeenCalledWith(track.pageUrl);
  expect(onClose).toHaveBeenCalled();
});

test('player shows media and save errors, retries them, and can stop playback', async () => {
  const state = playback({
    queueNotice: 'The live audio list is unavailable.',
    status: {
      position: 12, duration: 120, playing: true, loading: false, completed: false,
      error: 'network request failed', rate: 1, autoNext: false, queueRemaining: 0,
      previousAvailable: false, stopAfterCurrent: false, preferenceError: 'storage unavailable',
    },
    persistence: { pendingCount: 2, error: 'saved position could not be written' },
  });
  const { view, onClose } = await renderPlayer(state);
  expect(view.getAllByRole('alert').length).toBeGreaterThanOrEqual(3);
  expect(view.getByText('The live audio list is unavailable.')).toBeTruthy();
  expect(view.getByText(translate('en', 'player.unsavedCount', { count: 2 }))).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.pause') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.retry') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.retrySave') }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.stop') }));
  expect(state.toggle).toHaveBeenCalledTimes(1);
  expect(state.retry).toHaveBeenCalledTimes(1);
  expect(state.retrySaves).toHaveBeenCalledTimes(1);
  expect(state.stop).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalled();
});

test('player can finish the current sutta instead of auto-playing the remaining queue', async () => {
  const state = playback();
  const { view } = await renderPlayer(state);
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.endAfterSutta') }));
  expect(state.stopAfterCurrent).toHaveBeenCalledTimes(1);
});

test('player distinguishes a waiting queue when auto-next is off', async () => {
  const state = playback();
  state.status.autoNext = false;
  state.status.queueRemaining = 2;
  const { view } = await renderPlayer(state);
  expect(view.getByRole('switch', { name: translate('en', 'player.autoNextAccessibility') }).props.value).toBe(false);
  expect(view.getByText(translate('en', 'player.autoNextQueued', { count: '2' }))).toBeTruthy();
});

test('player explains when the current sutta is the last one in the queue', async () => {
  const state = playback();
  state.status.queueRemaining = 0;
  state.status.stopAfterCurrent = true;
  const { view } = await renderPlayer(state);
  expect(view.getByText(translate('en', 'player.willEndAfterSutta'))).toBeTruthy();
  expect(view.queryByRole('button', { name: translate('en', 'player.endAfterSutta') })).toBeNull();
});

test('mini player is absent without a track and exposes pause and open actions with one', async () => {
  const empty = playback({ track: null });
  const emptyView = await render(<LanguageProvider store={null}><MiniPlayer playback={empty as never} onOpen={jest.fn()} /></LanguageProvider>);
  expect(emptyView.queryByRole('button')).toBeNull();
  await emptyView.unmount();

  const state = playback({ status: { ...playback().status, playing: true } });
  const onOpen = jest.fn();
  const view = await render(<LanguageProvider store={null}><MiniPlayer playback={state as never} onOpen={onOpen} /></LanguageProvider>);
  expect(view.getByText('The Root of All Things')).toBeTruthy();
  expect(view.getByText(/Vietnamese 2026/)).toBeTruthy();
  expect(view.queryByText('Kinh văn Việt 2026')).toBeNull();
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.open', { title: track.title }) }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'player.pauseAudio') }));
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(state.toggle).toHaveBeenCalledTimes(1);
});

test('save notice stays hidden at zero and displays unsaved work without a current track', async () => {
  const hidden = playback();
  const hiddenView = await render(<LanguageProvider store={null}><ListeningSaveNotice playback={hidden as never} /></LanguageProvider>);
  expect(hiddenView.toJSON()).toBeNull();
  await hiddenView.unmount();

  const pending = playback({ track: null, persistence: { pendingCount: 1, error: null } });
  const pendingView = await render(<LanguageProvider store={null}><ListeningSaveNotice playback={pending as never} /></LanguageProvider>);
  expect(pendingView.getByText(translate('en', 'player.unsavedPosition'))).toBeTruthy();
});

test('loading controls remain cancellable and explanation tracks omit scripture-only seeks', async () => {
  const explanation = {
    ...track,
    version: { ...track.version, id: 'children', label: 'For children', kind: 'explanation', scripture_start_seconds: 0 },
  };
  const baseStatus = playback().status;
  const state = playback({ track: explanation, status: { ...baseStatus, loading: true, playing: false, queueRemaining: 0, previousAvailable: false } });
  const { view } = await renderPlayer(state);
  const cancel = view.getByRole('button', { name: translate('en', 'player.cancelWait') });
  await fireEvent.press(cancel);
  expect(state.toggle).toHaveBeenCalledTimes(1);
  expect(view.queryByText(translate('en', 'player.summary'))).toBeNull();
  expect(view.queryByText(translate('en', 'player.sutta'))).toBeNull();
  const selectedSpeed = view.getByRole('button', { name: translate('en', 'player.rate', { rate: 1 }) });
  expect(selectedSpeed.props.accessibilityState.selected).toBe(true);
});

test('player ignores slider completion without a drag and gives pressed feedback', async () => {
  const state = playback();
  const { view, onInteraction } = await renderPlayer(state);
  const slider = view.getByTestId('mock-slider');
  await fireEvent(slider, 'slidingStart', Number.NaN);
  await fireEvent(slider, 'slidingComplete', 35);
  expect(state.seek).not.toHaveBeenCalled();
  expect(onInteraction).not.toHaveBeenCalled();

  const play = view.getByRole('button', { name: translate('en', 'player.play') });
  await fireEvent(play, 'pressIn');
  await fireEvent(play, 'pressOut');
  expect(state.toggle).not.toHaveBeenCalled();
});

test('mini player uses a loading action label while a track is buffering', async () => {
  const state = playback({ status: { ...playback().status, loading: true } });
  const view = await render(<LanguageProvider store={null}><MiniPlayer playback={state as never} onOpen={jest.fn()} /></LanguageProvider>);
  expect(view.getByRole('button', { name: translate('en', 'player.stopLoading') })).toBeTruthy();
});

test('mini player uses a play label when the track is paused and ready', async () => {
  const state = playback();
  const view = await render(<LanguageProvider store={null}><MiniPlayer playback={state as never} onOpen={jest.fn()} /></LanguageProvider>);
  expect(view.getByRole('button', { name: translate('en', 'player.playAudio') })).toBeTruthy();
});
