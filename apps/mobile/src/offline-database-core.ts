import type { CanonDocument, CanonLayerId, CanonLayerSummary, CanonSegment, CollectionCode } from '../../../src/lib/canon/types';
import type { AudioPart, AudioVersionPlayerData } from '../../../src/lib/audio/types';

export interface OfflineAudioTrack {
  uid: string;
  title: string;
  order: number;
  url: string;
  duration_seconds: number;
  scripture_start_seconds: number;
  review_status: 'pending' | 'approved';
  parts?: AudioPart[];
  versions: AudioVersionPlayerData[];
}

export interface OfflineCatalogItem {
  id: number;
  collection: CollectionCode;
  uid: string;
  order: number;
  title: string;
  titleEnglish?: string;
  titlePali?: string;
  hasEnglishText?: boolean;
  status: string;
  segmentCount: number;
  hasProjectData: boolean;
  audioAvailable: boolean;
}

export interface OfflineCollection {
  code: CollectionCode;
  titleVi: string;
  titlePali: string;
  documents: OfflineCatalogItem[];
}

export interface OfflineCatalog {
  schemaVersion: 1;
  sourceCommit: string;
  documentCount: number;
  segmentCount: number;
  collections: OfflineCollection[];
}

export interface OfflineDatabaseManifest {
  format: 'kinh-tang-pali-mobile-text-database';
  schemaVersion: 1;
  appVersion: string;
  sourceCommit: string;
  contentSha256: string;
  documentCount: number;
  segmentCount: number;
  collectionCount: number;
  fileCount: number;
  searchTerms: number;
  onlineOnly: string[];
  excluded: {
    images: boolean;
    audioFiles: boolean;
    unassertedReferenceTranslations: {
      layer: string;
      documents: number;
      segments: number;
      reason: string;
    };
    legacyFullTextTranslations: string;
  };
}

export type OfflineTextDocument = Omit<CanonDocument, 'segments'> & {
  segments: CanonSegment[];
  offlineExcludedLayers?: Partial<Record<CanonLayerId, 'rights-not-asserted'>>;
};
export type OfflineSearchIndex = { schemaVersion: 1; terms: Record<string, number[]> };

export function catalogTitle(item: OfflineCatalogItem, language: 'en' | 'vi'): string {
  if (language === 'vi') return item.title;
  return item.titleEnglish?.trim() || item.titlePali?.trim() || item.uid.toUpperCase();
}

export function documentTitle(
  document: Pick<OfflineTextDocument, 'uid' | 'viTitle' | 'paliTitle' | 'segments'>,
  language: 'en' | 'vi',
): string {
  if (language === 'vi') return document.viTitle;
  const suttaTitle = document.segments.find(segment => segment.id.endsWith(':0.3'));
  const sectionTitle = document.segments.find(segment => segment.id.endsWith(':0.2'));
  const englishTitle = suttaTitle?.en?.trim() || (!suttaTitle ? sectionTitle?.en?.trim() : undefined);
  return englishTitle || suttaTitle?.pali?.trim() || sectionTitle?.pali?.trim()
    || document.paliTitle?.trim() || document.uid.toUpperCase();
}

export function readerLayerForLanguage(
  language: 'en' | 'vi',
  savedColumn?: CanonLayerId | null,
  excludedLayers?: Partial<Record<CanonLayerId, unknown>>,
): CanonLayerId {
  const defaultLayer: CanonLayerId = language === 'en' ? 'english' : 'vi';
  if (!savedColumn || savedColumn === 'english' || savedColumn === 'vi' || excludedLayers?.[savedColumn]) {
    return defaultLayer;
  }
  return savedColumn;
}

export function readerColumnOrder(language: 'en' | 'vi', currentVietnameseAvailable = false): CanonLayerId[] {
  const order: CanonLayerId[] = language === 'en'
    ? ['english', 'pali', 'vi', 'viCurrent']
    : ['vi', 'pali', 'english', 'viCurrent'];
  return currentVietnameseAvailable ? order : order.filter(id => id !== 'viCurrent');
}

export function layerCreditForLanguage(
  layer: Pick<CanonLayerSummary, 'id' | 'credit'>,
  language: 'en' | 'vi',
): string | undefined {
  if (language === 'vi' || !layer.credit) return layer.credit;
  if (layer.id === 'english') return layer.credit.replace(' — lấy từ ', ' — from ');
  if (layer.id === 'pali') {
    return layer.credit
      .replace('phạm vi công cộng', 'public domain')
      .replace('Pāli là nguồn chuẩn duy nhất', 'Pāli is the sole authority');
  }
  if (layer.id === 'vi') {
    return layer.credit
      .replace('Bản dịch của dự án Kinh Tạng Pāli Việt', 'Kinh Tạng Pāli Việt project translation')
      .replace('không phải bản của SuttaCentral', 'not a SuttaCentral version');
  }
  return layer.credit.replace(' — lấy từ ', ' — from ');
}

export function layerNoteForLanguage(
  layer: Pick<CanonLayerSummary, 'id' | 'note' | 'sourceLayers'>,
  language: 'en' | 'vi',
): string | undefined {
  if (language === 'vi' || !layer.note) return layer.note;
  if (layer.id === 'english' && layer.sourceLayers.includes('english-project')) {
    return 'Includes project English where the Sujato reference is blank; each filled passage is labeled.';
  }
  if (layer.id === 'vi') return 'The project Vietnamese translation. Its editorial status appears above.';
  return layer.note;
}

export function prepareOfflineDocument(document: CanonDocument): { document: OfflineTextDocument; excludedViCurrentSegments: number } {
  const currentVi = document.layers.find(layer => layer.id === 'viCurrent');
  if (!currentVi?.withText || currentVi.license?.group !== 'third-party' || currentVi.license.spdx !== 'NOASSERTION') {
    return { document, excludedViCurrentSegments: 0 };
  }
  return {
    document: {
      ...document,
      segments: document.segments.map(segment => ({ ...segment, viCurrent: undefined })),
      layers: document.layers.map(layer => layer.id === 'viCurrent' ? { ...layer, withText: 0 } : layer),
      offlineExcludedLayers: { viCurrent: 'rights-not-asserted' },
    },
    excludedViCurrentSegments: currentVi.withText,
  };
}

export function normalizeSearchToken(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

export function tokenizeSearchText(value: string): string[] {
  return [...normalizeSearchToken(value).matchAll(/[\p{L}\p{N}]+/gu)]
    .map(match => match[0])
    .filter(token => token.length >= 2);
}

/** Return matching rows in corpus order; every query word must occur in a text. */
export function searchOfflineCatalog(
  query: string,
  catalog: OfflineCatalog,
  index: OfflineSearchIndex,
  limit = 100,
): OfflineCatalogItem[] {
  const tokens = [...new Set(tokenizeSearchText(query))];
  if (!tokens.length) return [];
  const matches = tokens.map(token => index.terms[token] ?? []);
  if (matches.some(ids => ids.length === 0)) return [];
  const smallest = [...matches].sort((a, b) => a.length - b.length)[0];
  const sets = matches.filter(ids => ids !== smallest).map(ids => new Set(ids));
  const wanted = new Set<number>();
  for (const id of smallest) if (sets.every(set => set.has(id))) wanted.add(id);
  const rows = catalog.collections.flatMap(collection => collection.documents)
    .filter(item => wanted.has(item.id))
    .sort((a, b) => a.id - b.id);
  return rows.slice(0, Math.max(1, limit));
}
