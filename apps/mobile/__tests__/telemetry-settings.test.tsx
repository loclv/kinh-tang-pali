import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { getLocales } from 'expo-localization';
import { LanguageProvider } from '../src/LanguageProvider';
import { TelemetrySettings } from '../src/TelemetrySettings';
import { translate } from '../src/localization';
import { NO_TELEMETRY, type TelemetryHandle } from '../../../src/lib/telemetry/controller';

/** A handle that behaves like the real one for the cases the row has to show: on by default, off after a switch. */
function handle(initiallyOn: boolean, allowTurnOn = true) {
  let on = initiallyOn;
  const setEnabled = jest.fn((wanted: boolean) => { if (!wanted) on = false; else if (allowTurnOn) on = true; return on; });
  return { available: true, blocked: false, isEnabled: () => on, setEnabled, feature: jest.fn(), dispose: jest.fn() } satisfies TelemetryHandle & { setEnabled: jest.Mock };
}
const language = { getAppLanguage: () => 'en' as const, setAppLanguage: () => {} };
const renderRow = (telemetry: TelemetryHandle, onOpenPrivacy = jest.fn()) => render(
  <LanguageProvider store={language as never}><TelemetrySettings telemetry={telemetry} onOpenPrivacy={onOpenPrivacy} /></LanguageProvider>);

beforeEach(() => { (getLocales as jest.Mock).mockReturnValue([{ languageCode: 'en', languageTag: 'en-US' }]); });

test('the row is on by default, says what is sent, and turns off with one press', async () => {
  const telemetry = handle(true);
  const view = await renderRow(telemetry);
  const toggle = view.getByRole('switch', { name: 'Share anonymous usage statistics' });
  expect(toggle.props.accessibilityState).toEqual({ checked: true });
  expect(view.getByText(translate('en', 'settings.usageStatsSummary'))).toBeTruthy();
  expect(view.getByText('On')).toBeTruthy();
  await fireEvent.press(toggle);
  expect(telemetry.setEnabled).toHaveBeenCalledWith(false);
  expect(view.getByRole('switch', { name: 'Share anonymous usage statistics' }).props.accessibilityState).toEqual({ checked: false });
  expect(view.getByText('Off')).toBeTruthy();
  expect(view.queryByRole('alert')).toBeNull();
});

test('turning it back on that fails says so and stays off', async () => {
  const telemetry = handle(false, false);
  const view = await renderRow(telemetry);
  await fireEvent.press(view.getByRole('switch', { name: 'Share anonymous usage statistics' }));
  expect(telemetry.setEnabled).toHaveBeenCalledWith(true);
  expect(view.getByRole('alert')).toBeTruthy();
  expect(view.getByRole('switch', { name: 'Share anonymous usage statistics' }).props.accessibilityState).toEqual({ checked: false });
});

test('the privacy policy button opens the privacy page callback', async () => {
  const onOpenPrivacy = jest.fn();
  const view = await renderRow(handle(true), onOpenPrivacy);
  await fireEvent.press(view.getByText(translate('en', 'settings.privacyPolicy')));
  expect(onOpenPrivacy).toHaveBeenCalledTimes(1);
});

test('a build without telemetry configuration shows no row at all', async () => {
  const view = await renderRow(NO_TELEMETRY);
  expect(view.queryByRole('switch')).toBeNull();
  expect(view.queryByText(translate('en', 'settings.usageStats'))).toBeNull();
});
