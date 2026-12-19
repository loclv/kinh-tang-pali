import { useMemo } from 'react';
import type { TelemetryHandle } from '../../../src/lib/telemetry/controller';
import { useLanguage } from './LanguageProvider';
import type { ProgressStore } from './storage-core';
import { nativeTelemetry } from './telemetry';

/** Stable for the life of the store; the language is only the first-run locale hint. */
export function useTelemetry(store: ProgressStore): TelemetryHandle {
  const { language } = useLanguage();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => nativeTelemetry(store, language), [store]);
}
