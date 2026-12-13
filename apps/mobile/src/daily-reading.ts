import type { OfflineCatalog, OfflineCatalogItem } from './offline-database-core';

/** A small householder-focused rotation, expressed only as canonical UIDs. */
export const DAILY_READING_UIDS = [
  'an4.55', // A happy pair of householders
  'an5.41', // The proper use of wealth
  'an5.57', // Five subjects for frequent recollection
  'an8.54', // Advice for household welfare
  'sn55.7', // A layperson's confidence and conduct
  'sn56.11', // The first teaching on the Four Noble Truths
  'snp2.4', // The blessings discourse
] as const;

export function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/** Pick one published project sutta from the local seven-day reading rotation. */
export function dailyReadingForDate(catalog: OfflineCatalog, date: Date, language: 'en' | 'vi' = 'vi'): OfflineCatalogItem | null {
  const byUid = new Map(catalog.collections.flatMap(collection => collection.documents).map(item => [item.uid, item]));
  const candidates = DAILY_READING_UIDS.map(uid => byUid.get(uid))
    .filter((item): item is OfflineCatalogItem => Boolean(item && item.status === 'published'
      && item.hasProjectData && item.segmentCount > 0 && item.segmentCount <= 90
      && (language === 'vi' || item.hasEnglishText === true)));
  if (!candidates.length) return null;
  const day = date.getDay();
  return candidates[((day % candidates.length) + candidates.length) % candidates.length];
}
