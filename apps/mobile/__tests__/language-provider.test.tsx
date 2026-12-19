import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { fireEvent, render, renderHook } from '@testing-library/react-native';
import { getLocales } from 'expo-localization';
import { LanguageProvider, useLanguage } from '../src/LanguageProvider';

beforeEach(() => {
  (getLocales as jest.Mock).mockReturnValue([{ languageCode: 'en', languageTag: 'en-US' }]);
});

type TestStore = { getAppLanguage(): 'en' | 'vi' | null; setAppLanguage(language: 'en' | 'vi'): void };

function Probe() {
  const { language, changeLanguage } = useLanguage();
  const [result, setResult] = useState('not changed');
  return <View>
    <Text testID="language">{language}</Text>
    <Text testID="change-result">{result}</Text>
    <Pressable testID="language-toggle" accessibilityRole="button" accessibilityLabel="Switch to Vietnamese"
      onPress={() => setResult(String(changeLanguage('vi')))}>
      <Text>Switch</Text>
    </Pressable>
  </View>;
}

function store(saved: 'en' | 'vi' | null = null, write: (language: 'en' | 'vi') => void = () => {}) {
  return {
    getAppLanguage: jest.fn(() => saved),
    setAppLanguage: jest.fn(write),
  } as TestStore;
}

test('first launch detects a supported device language and saves it', async () => {
  (getLocales as jest.Mock).mockReturnValue([{ languageCode: 'en', languageTag: 'en-US' }]);
  const progress = store();
  const view = await render(<LanguageProvider store={progress as never}><Probe /></LanguageProvider>);
  expect(view.getByTestId('language').props.children).toBe('en');
  expect(progress.setAppLanguage).toHaveBeenCalledWith('en');
});

test('first launch detects Vietnamese and a saved language takes priority', async () => {
  (getLocales as jest.Mock).mockReturnValue([{ languageCode: 'vi', languageTag: 'vi-VN' }]);
  const detected = store();
  const detectedView = await render(<LanguageProvider store={detected as never}><Probe /></LanguageProvider>);
  expect(detectedView.getByTestId('language').props.children).toBe('vi');
  expect(detected.setAppLanguage).toHaveBeenCalledWith('vi');
  await detectedView.unmount();

  const saved = store('en');
  const savedView = await render(<LanguageProvider store={saved as never}><Probe /></LanguageProvider>);
  expect(savedView.getByTestId('language').props.children).toBe('en');
  expect(saved.setAppLanguage).not.toHaveBeenCalled();
});

test('a language change persists before it updates the interface', async () => {
  const progress = store();
  const view = await render(<LanguageProvider store={progress as never}><Probe /></LanguageProvider>);
  await fireEvent.press(view.getByTestId('language-toggle'));
  expect(progress.setAppLanguage).toHaveBeenLastCalledWith('vi');
  expect(view.getByTestId('change-result').props.children).toBe('true');
  expect(view.getByTestId('language').props.children).toBe('vi');
});

test('a failed preference write leaves the current language unchanged', async () => {
  const progress = store(null, () => { throw new Error('disk full'); });
  const view = await render(<LanguageProvider store={progress as never}><Probe /></LanguageProvider>);
  await fireEvent.press(view.getByTestId('language-toggle'));
  expect(view.getByTestId('change-result').props.children).toBe('false');
  expect(view.getByTestId('language').props.children).toBe('en');
});


test('an unreadable saved language falls back to the device language and recovers', async () => {
  (getLocales as jest.Mock).mockReturnValue([{ languageCode: 'vi', languageTag: 'vi-VN' }]);
  const progress = {
    getAppLanguage: jest.fn(() => { throw new Error('database read failed'); }),
    setAppLanguage: jest.fn(),
  };
  const view = await render(<LanguageProvider store={progress as never}><Probe /></LanguageProvider>);
  expect(view.getByTestId('language').props.children).toBe('vi');
  expect(progress.setAppLanguage).toHaveBeenCalledWith('vi');
});

test('useLanguage fails clearly outside its provider', async () => {
  await expect(renderHook(() => useLanguage())).rejects.toThrow('useLanguage must be used inside LanguageProvider.');
});
