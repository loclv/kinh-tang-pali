import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { getLocales } from 'expo-localization';
import type { ProgressStore } from './storage';
import { detectAppLanguage, translate, type AppLanguage, type MessageKey } from './localization';

type LanguageContextValue = {
  language: AppLanguage;
  t(key: MessageKey, values?: Record<string, string | number>): string;
  changeLanguage(language: AppLanguage): boolean;
};

const LanguageContext = createContext<LanguageContextValue | null>(null);

function initialLanguage(store: ProgressStore | null): AppLanguage {
  try {
    const saved = store?.getAppLanguage();
    if (saved) return saved;
  } catch {
    // A language preference must never prevent the reader from opening.
  }
  const detected = detectAppLanguage(getLocales());
  try { store?.setAppLanguage(detected); }
  catch { /* Keep the detected language for this launch if storage is unavailable. */ }
  return detected;
}

export function LanguageProvider({ store, children }: { store: ProgressStore | null; children: ReactNode }) {
  const [language, setLanguage] = useState(() => initialLanguage(store));
  const changeLanguage = useCallback((next: AppLanguage) => {
    try { store?.setAppLanguage(next); }
    catch { return false; }
    setLanguage(next);
    return true;
  }, [store]);
  const t = useCallback((key: MessageKey, values?: Record<string, string | number>) =>
    translate(language, key, values), [language]);
  const value = useMemo(() => ({ language, t, changeLanguage }), [language, t, changeLanguage]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  const value = useContext(LanguageContext);
  if (!value) throw new Error('useLanguage must be used inside LanguageProvider.');
  return value;
}
