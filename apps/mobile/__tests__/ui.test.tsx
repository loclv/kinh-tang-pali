import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { Button, dateLabel, EmptyState, Icon, IconButton, InfoRow, pressFeedback, ProgressBar, Section, clock, ui } from '../src/ui';
import { LanguageProvider } from '../src/LanguageProvider';

test('icon buttons expose a clear accessible name, selected state, and one press action', async () => {
  const onPress = jest.fn();
  const view = await render(<IconButton icon="book-outline" label="Library" onPress={onPress} selected />);
  const button = view.getByRole('button', { name: 'Library' });
  expect(button.props.accessibilityState.selected).toBe(true);
  expect(view.getByTestId('icon-book-outline')).toBeTruthy();
  await fireEvent.press(button);
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('disabled icon and text buttons are not actionable and secondary buttons keep their label', async () => {
  const onIconPress = jest.fn();
  const onTextPress = jest.fn();
  const view = await render(<>
    <IconButton icon="bookmark-outline" label="Save" onPress={onIconPress} disabled />
    <Button icon="checkmark-outline" accessibilityLabel="Confirm save" onPress={onTextPress} secondary>Save</Button>
  </>);
  await fireEvent.press(view.getByRole('button', { name: 'Save' }));
  await fireEvent.press(view.getByRole('button', { name: 'Confirm save' }));
  expect(onIconPress).not.toHaveBeenCalled();
  expect(onTextPress).toHaveBeenCalledTimes(1);
});

test('icons, section headings, information rows, and empty states render their content', async () => {
  const view = await render(<>
    <Icon name="book-outline" />
    <Section title="Reading" icon="book-outline"><InfoRow icon="time-outline">Five minutes</InfoRow></Section>
    <EmptyState icon="bookmark-outline" title="Nothing saved">Save a passage to find it here.</EmptyState>
  </>);
  expect(view.getAllByTestId('icon-book-outline').length).toBeGreaterThanOrEqual(2);
  expect(view.getByRole('header', { name: 'Reading' })).toBeTruthy();
  expect(view.getByText('Five minutes')).toBeTruthy();
  expect(view.getByText('Nothing saved')).toBeTruthy();
  expect(view.getByText('Save a passage to find it here.')).toBeTruthy();
});

test('progress bars clamp percentages and expose a translated accessibility value', async () => {
  const view = await render(<LanguageProvider store={null}><ProgressBar value={1.5} /></LanguageProvider>);
  expect(view.getByRole('progressbar').props.accessibilityValue).toEqual({ min: 0, max: 100, now: 100 });
  await view.unmount();
  const empty = await render(<LanguageProvider store={null}><ProgressBar value={-1} /></LanguageProvider>);
  expect(empty.getByRole('progressbar').props.accessibilityValue.now).toBe(0);
});

test('time labels handle ordinary, long, negative, and non-finite values', () => {
  expect(clock(65)).toBe('1:05');
  expect(clock(3661)).toBe('1:01:01');
  expect(clock(-2)).toBe('0:00');
  expect(clock(Number.NaN)).toBe('0:00');
});


test('date labels support both UI locales and plain buttons use their visible text as the accessible name', async () => {
  expect(dateLabel(Date.UTC(2026, 0, 2), 'en')).toBeTruthy();
  expect(dateLabel(Date.UTC(2026, 0, 2), 'vi')).toBeTruthy();
  expect(dateLabel(Date.UTC(2026, 0, 2))).toBeTruthy();
  const onPress = jest.fn();
  const view = await render(<Button onPress={onPress}>Continue</Button>);
  await fireEvent.press(view.getByRole('button', { name: 'Continue' }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('shared press feedback has a quiet resting state and visible pressed state', () => {
  const base = { minHeight: 44 };
  expect(pressFeedback(base, false)).toBe(base);
  expect(pressFeedback(base, true)).toEqual([base, ui.pressed]);
});
