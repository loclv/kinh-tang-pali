import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  ActivityIndicator, FlatList, Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { CanonLayerId, CanonSegment, CollectionCode } from '../../../src/lib/canon/types';
import type { NativeTrack, PageInfo, ReadingPosition } from '../../../src/lib/native/protocol';
import type { OfflineAudioTrack, OfflineCatalogItem, OfflineTextDocument } from './offline-database-core';
import type { OfflineDatabaseState, OfflineTextDatabase } from './offline-text-database';
import {
  catalogTitle, documentTitle, layerCreditForLanguage, layerNoteForLanguage,
  readerColumnOrder, readerLayerForLanguage,
} from './offline-database-core';
import { colors } from './theme';
import { Button, clock, EmptyState, Icon, IconButton, InfoRow, pressFeedback, ui, type IconName } from './ui';
import { useLanguage } from './LanguageProvider';
import { formatNumber, localizeAudioVersionMetadata, translateError, type MessageKey } from './localization';

export interface NativeReaderHandle {
  capture(): Promise<boolean>;
  goBack(): void;
  navigate(url: string, position?: ReadingPosition): Promise<boolean>;
  reload(): void;
  suspend(): void;
}

interface NativeReaderProps {
  active: boolean;
  database: OfflineDatabaseState;
  siteUrl: string;
  getReading(url: string): ReadingPosition | null;
  onPage(page: PageInfo): void;
  onReading(position: ReadingPosition): boolean;
  onNavigation(back: boolean): void;
  onAudio(track: NativeTrack): void;
  onShare?(url: string, title: string, detail?: string): void;
  /** A search ran. Carries nothing: the query never leaves this screen (anonymous usage statistics count the fact only). */
  onSearchUsed?(): void;
  onError(message: string): void;
}

const collectionCodes = [
  { code: 'mn', short: 'MN', key: 'collection.mn' },
  { code: 'dn', short: 'DN', key: 'collection.dn' },
  { code: 'sn', short: 'SN', key: 'collection.sn' },
  { code: 'an', short: 'AN', key: 'collection.an' },
  { code: 'kn', short: 'KN', key: 'collection.kn' },
] as const satisfies ReadonlyArray<{ code: CollectionCode; short: string; key: MessageKey }>;

const columns: ReadonlyArray<{ id: CanonLayerId; label: MessageKey }> = [
  { id: 'vi', label: 'layer.vietnamese2026' },
  { id: 'pali', label: 'layer.pali' },
  { id: 'english', label: 'layer.english' },
  { id: 'viCurrent', label: 'layer.currentVietnamese' },
];
const statusIcon: Record<string, IconName> = { draft: 'create-outline', review: 'time-outline', published: 'checkmark-circle-outline' };
const pageUrl = (siteUrl: string, collection: CollectionCode, uid: string) =>
  new URL(`sutta/${collection}/${uid}/`, siteUrl).href;

function routeFromUrl(url: string, siteUrl: string): { collection: CollectionCode; uid: string } | null {
  try {
    const page = new URL(url);
    const site = new URL(siteUrl);
    const basePath = site.pathname.replace(/\/+$/, '');
    if (page.origin !== site.origin || (basePath && page.pathname !== basePath && !page.pathname.startsWith(`${basePath}/`))) return null;
    const pathname = basePath ? page.pathname.slice(basePath.length) : page.pathname;
    const match = pathname.match(/^\/sutta\/(dn|mn|sn|an|kn)\/([a-z][a-z0-9.-]*)\/?$/);
    return match ? { collection: match[1] as CollectionCode, uid: match[2] } : null;
  } catch { return null; }
}

function statusMessage(status: string, t: (key: MessageKey, values?: Record<string, string | number>) => string): string {
  if (status === 'draft') return t('library.statusDraft');
  if (status === 'review') return t('library.statusReview');
  if (status === 'published') return t('library.statusPublished');
  return t('library.statusUnknown');
}

function absenceText(layer: CanonLayerId, segment: CanonSegment, t: (key: MessageKey) => string): string {
  if (layer === 'pali') return t('reader.noPali');
  if (layer === 'english') return segment.absence.en === 'not-published-upstream'
    ? t('reader.noEnglishEdition') : t('reader.noEnglishPassage');
  if (layer === 'viCurrent') return segment.absence.viCurrent === 'not-published-upstream'
    ? t('reader.noCurrentVietnameseEdition') : t('reader.noCurrentVietnamesePassage');
  return t('reader.notTranslated');
}

export const NativeReaderScreen = forwardRef<NativeReaderHandle, NativeReaderProps>(function NativeReaderScreen(props, ref) {
  const { language, t } = useLanguage();
  const collections = collectionCodes.map(item => ({ ...item, label: t(item.key) }));
  const [selectedCollection, setSelectedCollection] = useState<CollectionCode>('mn');
  const [query, setQuery] = useState('');
  const [catalog, setCatalog] = useState<OfflineCatalogItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [document, setDocument] = useState<OfflineTextDocument | null>(null);
  const [documentLoading, setDocumentLoading] = useState(false);
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const [layerCreditExpanded, setLayerCreditExpanded] = useState(false);
  const [layer, setLayer] = useState<CanonLayerId>(() => readerLayerForLanguage(language));
  const [textSize, setTextSize] = useState(1);
  const [audioVersions, setAudioVersions] = useState<OfflineAudioTrack['versions']>([]);
  const [expandedAudioVersion, setExpandedAudioVersion] = useState<string | null>(null);
  const [audioSheetVisible, setAudioSheetVisible] = useState(false);
  const [audioLoading, setAudioLoading] = useState(false);
  const [viewError, setViewError] = useState<string | null>(null);
  const [readerKey, setReaderKey] = useState(0);
  const list = useRef<FlatList<CanonSegment>>(null);
  const currentDoc = useRef<OfflineTextDocument | null>(null);
  const currentLayer = useRef<CanonLayerId>(readerLayerForLanguage(language));
  const currentSize = useRef(1);
  const visibleSegment = useRef<string | null>(null);
  const scrollMetrics = useRef({ offset: 0, content: 1, viewport: 1 });
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSaved = useRef('');
  const pendingPositions = useRef(new Map<string, ReadingPosition>());
  const navigationRequest = useRef(0);
  const scheduleSaveRef = useRef<() => void>(() => {});
  const data = props.database.database;

  currentDoc.current = document;
  currentLayer.current = layer;
  currentSize.current = textSize;

  const retryPendingPositions = useCallback((exceptPageUrl?: string) => {
    let complete = true;
    for (const [savedPageUrl, position] of pendingPositions.current) {
      if (savedPageUrl === exceptPageUrl) continue;
      let saved = false;
      try { saved = props.onReading(position); } catch { /* Keep failed progress available for retry. */ }
      if (saved) pendingPositions.current.delete(savedPageUrl);
      else complete = false;
    }
    return complete;
  }, [props.onReading]);

  const saveVisiblePosition = useCallback(() => {
    const activeDoc = currentDoc.current;
    const activePageUrl = activeDoc ? pageUrl(props.siteUrl, activeDoc.collection, activeDoc.uid) : undefined;
    const pendingSaved = retryPendingPositions(activePageUrl);
    if (!activeDoc) return pendingSaved;
    const ratio = Math.max(0, Math.min(1,
      scrollMetrics.current.offset / Math.max(1, scrollMetrics.current.content - scrollMetrics.current.viewport)));
    const segmentId = visibleSegment.current;
    const position: ReadingPosition = {
      pageUrl: activePageUrl!,
      title: documentTitle(activeDoc, language),
      uid: activeDoc.uid,
      segmentId,
      segmentOffset: 0,
      scrollRatio: ratio,
      mode: 'vi',
      column: currentLayer.current,
      textSize: currentSize.current,
    };
    const signature = JSON.stringify(position);
    if (signature === lastSaved.current && !pendingPositions.current.has(position.pageUrl)) return pendingSaved;
    let saved = false;
    try { saved = props.onReading(position); } catch { /* Keep failed progress available for retry. */ }
    if (saved) {
      lastSaved.current = signature;
      pendingPositions.current.delete(position.pageUrl);
    } else pendingPositions.current.set(position.pageUrl, position);
    return saved && pendingSaved;
  }, [language, props.onReading, props.siteUrl, retryPendingPositions]);

  const scheduleSave = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      saveVisiblePosition();
    }, 650);
  }, [saveVisiblePosition]);

  const openDocument = useCallback(async (
    collection: CollectionCode, uid: string, requestedPosition?: ReadingPosition,
  ) => {
    if (!data) return false;
    const request = ++navigationRequest.current;
    setDocumentLoading(true);
    setViewError(null);
    try {
      const loaded = await data.getDocument(collection, uid);
      if (request !== navigationRequest.current) return false;
      const canonicalUrl = pageUrl(props.siteUrl, collection, uid);
      let saved = requestedPosition ?? null;
      let readingError: string | null = null;
      try { saved ??= props.getReading(canonicalUrl); }
      catch (error) { readingError = error instanceof Error ? error.message : 'Không đọc được vị trí đã lưu.'; }
      const preferredLayer = readerLayerForLanguage(language, saved?.column, loaded.offlineExcludedLayers);
      const preferredSize = Math.max(0, Math.min(4, saved?.textSize ?? 1));
      visibleSegment.current = saved?.segmentId ?? loaded.segments[0]?.id ?? null;
      lastSaved.current = '';
      currentDoc.current = loaded;
      currentLayer.current = preferredLayer;
      currentSize.current = preferredSize;
      setDocument(loaded);
      setSummaryExpanded(false);
      setLayerCreditExpanded(false);
      setLayer(preferredLayer);
      setTextSize(preferredSize);
      setReaderKey(value => value + 1);
      setDocumentLoading(false);
      props.onPage({ url: canonicalUrl, title: documentTitle(loaded, language), uid: loaded.uid });
      props.onNavigation(true);
      if (readingError) props.onError(readingError);
      if (saved) {
        const segmentIndex = loaded.segments.findIndex(segment => segment.id === saved!.segmentId);
        const fallbackIndex = Math.round(saved.scrollRatio * Math.max(0, loaded.segments.length - 1));
        const index = segmentIndex >= 0 ? segmentIndex : fallbackIndex;
        setTimeout(() => {
          if (request === navigationRequest.current && loaded.segments.length > 0) {
            list.current?.scrollToIndex({ index: Math.min(index, loaded.segments.length - 1), animated: false, viewPosition: 0.12 });
          }
        }, 120);
      } else {
        list.current?.scrollToOffset({ offset: 0, animated: false });
      }
      return true;
    } catch (error) {
      if (request === navigationRequest.current) {
        setDocumentLoading(false);
        setViewError(error instanceof Error ? error.message : 'Không mở được bài kinh đã lưu.');
        props.onNavigation(false);
      }
      return false;
    }
  }, [data, language, props.getReading, props.onError, props.onNavigation, props.onPage, props.siteUrl]);

  const closeDocument = useCallback(() => {
    navigationRequest.current++;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    saveVisiblePosition();
    currentDoc.current = null;
    visibleSegment.current = null;
    setDocument(null);
    setDocumentLoading(false);
    setAudioSheetVisible(false);
    setAudioVersions([]);
    setViewError(null);
    props.onPage({ url: props.siteUrl, title: t('library.title'), uid: null });
    props.onNavigation(false);
  }, [props.onNavigation, props.onPage, props.siteUrl, saveVisiblePosition, t]);

  useImperativeHandle(ref, () => ({
    capture: async () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = null;
      return saveVisiblePosition();
    },
    goBack: closeDocument,
    navigate: async (url, position) => {
      const route = routeFromUrl(url, props.siteUrl);
      if (!route) {
        setViewError('Chỉ có các bài kinh trong năm bộ Nikāya được lưu trên thiết bị.');
        return false;
      }
      return openDocument(route.collection, route.uid, position);
    },
    reload: () => {
      const activeDoc = currentDoc.current;
      if (activeDoc) void openDocument(activeDoc.collection, activeDoc.uid);
    },
    suspend: closeDocument,
  }), [closeDocument, openDocument, props.siteUrl, saveVisiblePosition]);

  useEffect(() => {
    if (!data) return;
    const trimmed = query.trim();
    if (!trimmed) {
      void data.getCatalog().then(result => setCatalog(result.collections
        .find(item => item.code === selectedCollection)?.documents ?? []));
      setSearching(false);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      setSearching(true);
      props.onSearchUsed?.();
      void data.search(trimmed).then(results => {
        if (!cancelled) setCatalog(results);
      }).catch(error => {
        if (!cancelled) setViewError(error instanceof Error ? error.message : 'Không tìm được trong thư viện.');
      }).finally(() => { if (!cancelled) setSearching(false); });
    }, 180);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [data, query, selectedCollection]);

  useEffect(() => {
    if (!props.active) {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = null;
      saveVisiblePosition();
    }
  }, [props.active, saveVisiblePosition]);
  useEffect(() => {
    if (!document) return;
    const nextLayer = readerLayerForLanguage(language, currentLayer.current, document.offlineExcludedLayers);
    if (nextLayer !== currentLayer.current) {
      currentLayer.current = nextLayer;
      setLayer(nextLayer);
      setLayerCreditExpanded(false);
      scheduleSave();
    }
    props.onPage({
      url: pageUrl(props.siteUrl, document.collection, document.uid),
      title: documentTitle(document, language),
      uid: document.uid,
    });
  }, [document, language, props.onPage, props.siteUrl, scheduleSave]);
  useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current); }, []);

  const openAudioChoices = useCallback(async () => {
    setAudioLoading(true);
    try {
      const playlist = await data!.getAudioPlaylist(document!.collection);
      const track = playlist.find(item => item.uid === document!.uid);
      if (!track?.versions.length) {
        setViewError('Bản audio của bài này chưa có trên website.');
        return;
      }
      setAudioVersions(track.versions);
      setExpandedAudioVersion(null);
      setAudioSheetVisible(true);
    } catch (error) {
      setViewError(error instanceof Error ? error.message : 'Không mở được danh sách audio.');
    } finally { setAudioLoading(false); }
  }, [data, document]);
  const closeAudioChoices = useCallback(() => setAudioSheetVisible(false), []);

  const startAudio = useCallback(async (versionId: OfflineAudioTrack['versions'][number]['id']) => {
    try {
      const playlist = await data!.getAudioPlaylist(document!.collection);
      const startIndex = playlist.findIndex(item => item.uid === document!.uid);
      const current = playlist[startIndex];
      const version = current?.versions.find(item => item.id === versionId);
      if (!current || !version) throw new Error('Bản audio đã chọn không còn trong danh sách.');
      const track: NativeTrack = {
        uid: document!.uid, title: documentTitle(document!, language),
        pageUrl: pageUrl(props.siteUrl, document!.collection, document!.uid), version,
      };
      setAudioSheetVisible(false);
      props.onAudio(track);
    } catch (error) {
      setViewError(error instanceof Error ? error.message : 'Không phát được audio.');
    }
  }, [data, document, language, props.onAudio, props.siteUrl]);

  const onViewableItemsChanged = useRef(({ viewableItems }: {
    viewableItems: ReadonlyArray<{ item: CanonSegment | null; isViewable: boolean }>;
  }) => {
    const first = viewableItems.find(token => token.isViewable && token.item);
    if (first?.item?.id && first.item.id !== visibleSegment.current) {
      visibleSegment.current = first.item.id;
      scheduleSaveRef.current?.();
    }
  }).current;
  scheduleSaveRef.current = scheduleSave;
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 28 }).current;

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    scrollMetrics.current = { offset: contentOffset.y, content: contentSize.height, viewport: layoutMeasurement.height };
    scheduleSave();
  };

  const activeColumn = document?.layers.find(item => item.id === layer);
  const activeColumnCredit = activeColumn ? layerCreditForLanguage(activeColumn, language) : undefined;
  const activeColumnNote = activeColumn ? layerNoteForLanguage(activeColumn, language) : undefined;
  const collectionLabel = (code: CollectionCode) => collections.find(item => item.code === code)!.label;

  if (documentLoading) return <View style={styles.center}><ActivityIndicator color={colors.accent} /><Text style={ui.body}>{t('reader.openingSavedText')}</Text></View>;
  if (viewError && !document) return <View style={ui.content}><EmptyState icon="alert-circle-outline" title={t('reader.couldNotOpen')}>{translateError(language, viewError)}</EmptyState><Button secondary onPress={() => setViewError(null)}>{t('common.close')}</Button></View>;
  if (!document) return <View style={styles.library}>
    <View style={styles.libraryIntro}>
      <Text style={ui.sectionTitle}>{t('library.collections')}</Text>
      {query.trim()
        ? <InfoRow icon="search-outline">{t('library.searchAllCollections')}</InfoRow>
        : <InfoRow icon="cloud-offline-outline">{t('library.offlineCount', { count: formatNumber(catalog.length, language) })}</InfoRow>}
    </View>
    <View style={styles.searchField}>
      <Icon name="search-outline" color={colors.muted} size={20} />
      <TextInput value={query} onChangeText={setQuery} accessibilityLabel={t('library.searchAccessibility')}
        placeholder={t('library.searchPlaceholder')} placeholderTextColor={colors.muted}
        autoCapitalize="none" autoCorrect={false} spellCheck={false}
        returnKeyType="search" onSubmitEditing={Keyboard.dismiss} clearButtonMode="never" style={styles.search} />
      {query.length > 0 && <IconButton icon="close-circle-outline" label={t('library.clearSearch')} onPress={() => setQuery('')} />}
    </View>
    {!query.trim() && <View style={styles.collectionTabs} accessibilityRole="tablist">
      {collections.map(item => <Pressable key={item.code} accessibilityRole="tab" accessibilityLabel={item.label}
        accessibilityState={{ selected: item.code === selectedCollection }} onPress={() => setSelectedCollection(item.code)}
        style={[styles.collectionTab, item.code === selectedCollection && styles.collectionTabSelected]}>
        <Text style={[styles.collectionLabel, item.code === selectedCollection && styles.collectionLabelSelected]}>{item.short}</Text>
      </Pressable>)}
    </View>}
    {searching && <View style={styles.searching}><ActivityIndicator size="small" color={colors.accent} /><Text style={ui.small}>{t('library.searching')}</Text></View>}
    <FlatList<OfflineCatalogItem> data={catalog} keyExtractor={item => `${item.collection}/${item.uid}`}
      contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled"
      ListEmptyComponent={<EmptyState icon="search-outline" title={query.trim() ? t('library.noResults') : t('library.noSuttas')}>{t('library.changeSearch')}</EmptyState>}
      renderItem={({ item }) => {
        const title = catalogTitle(item, language);
        const statusLabel = language === 'en'
          ? t(item.hasEnglishText ? 'library.englishAvailable' : 'library.paliOnly')
          : statusMessage(item.status, t);
        const statusIconName = language === 'en'
          ? item.hasEnglishText ? 'checkmark-circle-outline' : 'alert-circle-outline'
          : statusIcon[item.status] ?? 'document-outline';
        const itemUrl = new URL(`sutta/${item.collection}/${item.uid}/`, props.siteUrl).href;
        return <View style={styles.suttaRow}>
          <Pressable accessibilityRole="button" accessibilityLabel={`${t('common.open')} ${item.uid.toUpperCase()} ${title}`}
            onPress={() => void openDocument(item.collection, item.uid)} style={({ pressed }) => pressFeedback(styles.suttaMain, pressed)}>
            <View style={styles.rowMeta}><Text style={ui.eyebrow}>{item.uid.toUpperCase()}</Text>
              {query.trim() && <Text style={ui.small}>{collectionLabel(item.collection)}</Text>}
            </View>
            <View style={ui.grow}><Text style={styles.suttaTitle}>{title}</Text>
              <View style={styles.suttaMeta}><Text style={ui.small}>{t('library.segments', { count: formatNumber(item.segmentCount, language) })}</Text>
                <View style={styles.statusMeta}><Icon name={statusIconName} color={colors.muted} size={14} /><Text style={ui.small}>{statusLabel}</Text></View>
              </View>
            </View>
            <Icon name="chevron-forward-outline" size={18} />
          </Pressable>
          {props.onShare && <IconButton icon="share-outline" label={t('share.suttaFor', { title })}
            onPress={() => props.onShare?.(itemUrl, title)} />}
        </View>;
      }} />
  </View>;

  const readerTitle = documentTitle(document, language);
  const englishAvailable = document.layers.some(item => item.id === 'english' && item.withText > 0);
  const readerStatus = language === 'en'
    ? t(englishAvailable ? 'library.englishAvailable' : 'library.paliOnly')
    : statusMessage(document.status, t);
  const readerStatusIcon: IconName = language === 'en'
    ? englishAvailable ? 'checkmark-circle-outline' : 'alert-circle-outline'
    : statusIcon[document.status] ?? 'document-outline';
  const currentVietnameseAvailable = document.layers.some(item => item.id === 'viCurrent' && item.withText > 0);
  const visibleColumns = readerColumnOrder(language, currentVietnameseAvailable)
    .map(id => columns.find(item => item.id === id)!).filter(Boolean);
  const layers = document.layers;
  return <View style={styles.reader}>
    <FlatList<CanonSegment> key={`${document.collection}/${document.uid}/${readerKey}`} ref={list}
      testID="native-reader-segments"
      data={document.segments} keyExtractor={segment => segment.id} onScroll={onScroll} scrollEventThrottle={250}
      onViewableItemsChanged={onViewableItemsChanged} viewabilityConfig={viewabilityConfig}
      onScrollToIndexFailed={({ index }) => setTimeout(() => list.current?.scrollToIndex({ index, animated: false, viewPosition: 0.12 }), 100)}
      initialNumToRender={12} maxToRenderPerBatch={12} windowSize={7} removeClippedSubviews
      contentContainerStyle={styles.segmentList}
      ListHeaderComponent={<View style={styles.readerHeader}>
        <Text style={ui.eyebrow}>{collectionLabel(document.collection)} · {document.uid.toUpperCase()}</Text>
        <Text style={styles.readerTitle}>{readerTitle}</Text>
        {document.paliTitle && readerTitle !== document.paliTitle && <Text style={styles.paliTitle}>{document.paliTitle}</Text>}
        <View style={styles.readerMeta}><View style={styles.statusMeta}>
          <Icon name={readerStatusIcon} color={colors.muted} size={14} />
          <Text style={language === 'en' ? ui.small : styles.status}>{readerStatus}</Text>
        </View>
          <Text style={ui.small}>{t('library.segments', { count: formatNumber(document.segments.length, language) })} Pāli</Text>
        </View>
        <View style={styles.layerTabs} accessibilityRole="tablist">
          {visibleColumns.map(item => {
            const excluded = Boolean(document.offlineExcludedLayers?.[item.id]);
            const label = excluded ? t('layer.currentVietnameseOnline') : t(item.label);
            return <Pressable key={item.id} accessibilityRole="tab"
              accessibilityLabel={excluded ? t('reader.excludedLayerAccessibility', { layer: t(item.label) }) : label}
              accessibilityState={{ selected: layer === item.id, disabled: excluded }} disabled={excluded}
              onPress={() => { setLayer(item.id); setLayerCreditExpanded(false); currentLayer.current = item.id; scheduleSave(); }}
              style={[styles.layerTab, layer === item.id && styles.layerTabSelected, excluded && styles.layerTabDisabled]}>
              <Text style={[styles.layerLabel, layer === item.id && styles.layerLabelSelected, excluded && styles.layerLabelDisabled]}>{label}</Text>
            </Pressable>;
          })}
        </View>
        {document.offlineExcludedLayers?.viCurrent && <InfoRow icon="globe-outline">{t('reader.excludedLayerNotice')}</InfoRow>}
        {activeColumn && <View style={styles.layerCredit}>
          <Text style={styles.layerTitle}>{t(columns.find(item => item.id === activeColumn.id)!.label)} · {activeColumn.standing === 'authority' ? t('layer.paliAuthority') : activeColumn.standing === 'reference' ? t('layer.reference') : t('layer.project')}</Text>
          {!!activeColumnCredit && <Text numberOfLines={layerCreditExpanded ? undefined : 2} style={ui.small}>{activeColumnCredit}</Text>}
          {!!activeColumnNote && layerCreditExpanded && <Text style={ui.small}>{activeColumnNote}</Text>}
          {(activeColumnCredit || activeColumnNote) && <Pressable accessibilityRole="button"
            accessibilityLabel={t(layerCreditExpanded ? 'layer.hideSource' : 'layer.showSource', { title: t(columns.find(item => item.id === activeColumn.id)!.label) })}
            accessibilityState={{ expanded: layerCreditExpanded }} onPress={() => setLayerCreditExpanded(value => !value)} style={styles.layerInfoToggle}>
            <Icon name="information-circle-outline" size={16} />
            <Text style={ui.small}>{layerCreditExpanded ? t('common.hide') : t('layer.source')}</Text>
            <Icon name={layerCreditExpanded ? 'chevron-up-outline' : 'chevron-down-outline'} size={15} />
          </Pressable>}
        </View>}
        {document.summary && language === 'vi' && <>
          <Pressable accessibilityRole="button" accessibilityLabel={summaryExpanded ? t('layer.hideSummary') : t('layer.showSummary')} accessibilityState={{ expanded: summaryExpanded }}
            onPress={() => setSummaryExpanded(value => !value)} style={styles.summaryToggle}>
            <Icon name="document-text-outline" size={18} />
            <Text style={[ui.small, ui.grow]}>{t('layer.summary')}</Text>
            <Icon name={summaryExpanded ? 'chevron-up-outline' : 'chevron-down-outline'} size={18} />
          </Pressable>
          {summaryExpanded && <View style={styles.summary}><Text style={ui.body}>{document.summary}</Text></View>}
        </>}
        {document.segments.length === 0 && <EmptyState icon="document-text-outline" title={t('reader.noSegments')}>{t('reader.paliNotSynced')}</EmptyState>}
        {!!viewError && <View style={ui.warning}><Text accessibilityRole="alert" style={ui.warningText}>{translateError(language, viewError)}</Text><Button secondary onPress={() => setViewError(null)}>{t('common.close')}</Button></View>}
        <View style={styles.readerActions}>
          <View style={styles.textSize}><Pressable accessibilityRole="button" accessibilityLabel={t('reader.sizeDown')} onPress={() => setTextSize(value => Math.max(0, value - 1))} style={styles.sizeButton}><Text style={ui.body}>A−</Text></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={t('reader.sizeUp')} onPress={() => setTextSize(value => Math.min(4, value + 1))} style={styles.sizeButton}><Text style={ui.body}>A+</Text></Pressable>
          </View>
          {document.segments.length > 0 && <Button secondary icon="headset-outline" onPress={() => void openAudioChoices()} disabled={audioLoading}>
            {audioLoading ? t('reader.openingAudio') : t('reader.openAudio')}
          </Button>}
        </View>
      </View>}
      renderItem={({ item }) => <SegmentRow segment={item} layer={layer} textSize={textSize} />}
    />
    <Modal visible={audioSheetVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={closeAudioChoices}>
      <SafeAreaView style={ui.page}>
        <View style={styles.audioHeader}><Text style={ui.eyebrow}>{t('reader.audioListTitle')}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t('reader.closeAudioList')} onPress={closeAudioChoices} style={styles.close}><Icon name="close-outline" /></Pressable>
        </View>
        <ScrollView contentContainerStyle={ui.content}>
          <Text accessibilityRole="header" style={ui.sectionTitle}>{document.uid.toUpperCase()} · {documentTitle(document, language)}</Text>
          <InfoRow icon="cloud-outline">{t('reader.audioNeedsInternet')}</InfoRow>
          {audioVersions.map(version => {
            const audioVersion = localizeAudioVersionMetadata(language, version);
            const pageUrl = new URL(`sutta/${document.collection}/${document.uid}/`, props.siteUrl).href;
            return <View key={version.id} style={[ui.card, styles.audioVersion]}>
              <View style={styles.audioChoiceRow}>
                <Pressable accessibilityRole="button" accessibilityLabel={t('reader.playVersion', { version: audioVersion.label })} onPress={() => void startAudio(version.id)}
                  style={({ pressed }) => pressFeedback(styles.audioChoice, pressed)}>
                  <Icon name="play-circle-outline" size={22} />
                  <View style={ui.grow}><Text style={ui.body}>{audioVersion.label}</Text>
                    <Text style={ui.small}>{clock(version.duration_seconds)} · {version.review_status === 'pending' ? t('reader.pendingReview') : t('reader.reviewed')}</Text></View>
                </Pressable>
                {props.onShare && <IconButton icon="share-outline" label={t('share.audioFor', { title: `${documentTitle(document, language)} · ${audioVersion.label}` })}
                  onPress={() => props.onShare?.(pageUrl, documentTitle(document, language), audioVersion.label)} />}
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={expandedAudioVersion === version.id
                ? t('reader.hideAudioInfo', { version: audioVersion.label }) : t('reader.showAudioInfo', { version: audioVersion.label })}
                accessibilityState={{ expanded: expandedAudioVersion === version.id }} onPress={() => setExpandedAudioVersion(current => current === version.id ? null : version.id)}
                style={styles.audioInfo}>
                <Icon name="information-circle-outline" size={17} /><Text style={ui.small}>{t('reader.audioInfo')}</Text>
                <Icon name={expandedAudioVersion === version.id ? 'chevron-up-outline' : 'chevron-down-outline'} size={16} />
              </Pressable>
              {expandedAudioVersion === version.id && <Text style={ui.small}>{audioVersion.description}</Text>}
            </View>;
          })}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  </View>;
});

function SegmentRow({ segment, layer, textSize }: {
  segment: CanonSegment; layer: CanonLayerId; textSize: number;
}) {
  const { t } = useLanguage();
  const [commentExpanded, setCommentExpanded] = useState(false);
  const content = layer === 'pali' ? segment.pali : layer === 'english' ? segment.en
    : layer === 'viCurrent' ? segment.viCurrent : segment.vi;
  const number = segment.id.slice(segment.id.indexOf(':') + 1).split('.');
  const heading = number[0] === '0' || number[number.length - 1] === '0' || number[number.length - 2] === '0';
  const scale = [0.9, 1, 1.1, 1.2, 1.35][textSize];
  return <View style={styles.segmentRow} accessibilityLabel={t('reader.segmentAccessibility', { id: segment.id })}>
    <Text style={styles.segmentNumber}>{segment.id.slice(segment.id.indexOf(':') + 1)}</Text>
    <Text style={[styles.segmentText, heading && styles.segmentHeading, { fontSize: 18 * scale, lineHeight: 35 * scale }]}>
      {content?.trim() ? content : <Text style={styles.missing}>{absenceText(layer, segment, t)}</Text>}
    </Text>
    {layer === 'english' && segment.enFrom === 'english-project' && <Text style={styles.fillLabel}>{t('reader.projectFill')}</Text>}
    {layer === 'vi' && segment.commentVi && <View style={styles.commentBlock}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: commentExpanded }}
        accessibilityLabel={commentExpanded ? t('reader.hideNote') : t('reader.openNote')}
        onPress={() => setCommentExpanded(value => !value)} style={styles.commentToggle}>
        <Text style={styles.commentLabel}>{t('reader.note')}</Text>
        <Icon name={commentExpanded ? 'chevron-up-outline' : 'chevron-down-outline'} size={16} />
      </Pressable>
      {commentExpanded && <Text style={styles.comment}>{segment.commentVi}</Text>}
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  library: { flex: 1 },
  libraryIntro: { paddingHorizontal: 24, paddingTop: 18, paddingBottom: 8, gap: 4 },
  searchField: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 20, marginVertical: 12, minHeight: 48,
    paddingHorizontal: 14, borderRadius: 4, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  search: { flex: 1, minHeight: 46, paddingVertical: 8, color: colors.ink, fontSize: 15 },
  collectionTabs: { flexDirection: 'row', gap: 4, paddingHorizontal: 16, paddingBottom: 8 },
  collectionTab: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 4 },
  collectionTabSelected: { backgroundColor: colors.accentSoft },
  collectionLabel: { color: colors.muted, fontSize: 13, fontWeight: '600' },
  collectionLabelSelected: { color: colors.accent },
  searching: { flexDirection: 'row', justifyContent: 'center', gap: 8, paddingVertical: 8 },
  listContent: { paddingHorizontal: 16, paddingBottom: 24 },
  suttaRow: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  suttaMain: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowMeta: { width: 54, gap: 2 },
  suttaMeta: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 10 },
  statusMeta: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  suttaTitle: { color: colors.ink, fontFamily: 'serif', fontSize: 17, lineHeight: 24 },
  reader: { flex: 1, backgroundColor: colors.paper },
  segmentList: { paddingHorizontal: 22, paddingBottom: 40 },
  readerHeader: { paddingTop: 10, paddingBottom: 14, gap: 8 },
  readerTitle: { color: colors.ink, fontFamily: 'serif', fontSize: 22, lineHeight: 30 },
  paliTitle: { color: colors.muted, fontFamily: 'serif', fontSize: 15, lineHeight: 22, fontStyle: 'italic' },
  readerMeta: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  status: { color: colors.accent, backgroundColor: colors.accentSoft, fontSize: 12, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 4 },
  summary: { gap: 6, padding: 14, backgroundColor: colors.soft, borderRadius: 4 },
  summaryToggle: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, backgroundColor: colors.soft, borderRadius: 4 },
  layerTabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  layerTab: { minHeight: 44, paddingHorizontal: 11, justifyContent: 'center', borderRadius: 4 },
  layerTabSelected: { backgroundColor: colors.accentSoft },
  layerLabel: { color: colors.muted, fontSize: 13 },
  layerLabelSelected: { color: colors.accent, fontWeight: '600' },
  layerTabDisabled: { opacity: 0.6 },
  layerLabelDisabled: { color: colors.muted },
  layerCredit: { gap: 4, paddingTop: 4 },
  layerInfoToggle: { minHeight: 44, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6 },
  layerTitle: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  readerActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  textSize: { flexDirection: 'row', gap: 4 },
  sizeButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 4, backgroundColor: colors.soft },
  segmentRow: { paddingVertical: 14, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line, gap: 7 },
  segmentNumber: { color: colors.muted, fontSize: 11, fontFamily: 'monospace' },
  segmentText: { color: colors.ink, fontFamily: 'serif', lineHeight: 35 },
  segmentHeading: { fontWeight: '600' },
  missing: { color: colors.warning, fontFamily: 'sans-serif', fontSize: 14, fontStyle: 'italic' },
  fillLabel: { alignSelf: 'flex-start', color: colors.warning, backgroundColor: colors.warningSoft, fontSize: 11, paddingHorizontal: 7, paddingVertical: 4, borderRadius: 3 },
  commentBlock: { gap: 2 },
  commentToggle: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4 },
  commentLabel: { color: colors.muted, fontSize: 12 },
  comment: { color: colors.muted, fontSize: 13, lineHeight: 21, paddingLeft: 10, borderLeftWidth: 2, borderColor: colors.line },
  audioHeader: { minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, borderBottomWidth: 1, borderColor: colors.line },
  audioVersion: { gap: 8, padding: 12 },
  audioChoiceRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  audioChoice: { flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10 },
  audioInfo: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' },
  close: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
});
