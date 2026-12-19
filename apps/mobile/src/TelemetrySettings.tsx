import { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import type { TelemetryHandle } from '../../../src/lib/telemetry/controller';
import { useLanguage } from './LanguageProvider';
import { colors } from './theme';
import { Button, Section, ui } from './ui';

/** The only place the app shows the telemetry switch. On by default (owner decision of 2026-12-19); turning it off
 * deletes the install id and unsent events and stays off. Rendered only in builds that carry a telemetry
 * configuration, so an unconfigured build shows nothing it cannot honor. */
export function TelemetrySettings({ telemetry, onOpenPrivacy }: { telemetry: TelemetryHandle; onOpenPrivacy(): void }) {
  const { t } = useLanguage();
  const [enabled, setEnabled] = useState(telemetry.isEnabled());
  const [failed, setFailed] = useState(false);
  if (!telemetry.available) return null;
  const toggle = () => {
    const wanted = !enabled;
    const result = telemetry.setEnabled(wanted);
    setEnabled(result);
    setFailed(wanted && !result);
  };
  return <Section title={t('settings.usageStats')}>
    <Text style={ui.small}>{t('settings.usageStatsSummary')}</Text>
    <Pressable accessibilityRole="switch" accessibilityLabel={t('settings.usageStatsToggle')} accessibilityHint={t('settings.usageStatsSummary')}
      accessibilityState={{ checked: enabled }} onPress={toggle}
      style={({ pressed }) => [styles.row, enabled && styles.rowOn, pressed && ui.pressed]}>
      <Text style={[ui.body, styles.label]}>{t('settings.usageStatsToggle')}</Text>
      <Text style={[ui.body, enabled && styles.stateOn]}>{enabled ? t('settings.usageStatsOn') : t('settings.usageStatsOff')}</Text>
    </Pressable>
    {failed && <Text accessibilityRole="alert" style={ui.small}>{t('settings.usageStatsFailed')}</Text>}
    <Button secondary icon="open-outline" onPress={onOpenPrivacy}>{t('settings.privacyPolicy')}</Button>
  </Section>;
}

const styles = StyleSheet.create({
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, borderRadius: 4, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  rowOn: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  label: { flex: 1 },
  stateOn: { color: colors.accent, fontWeight: '600' },
});
