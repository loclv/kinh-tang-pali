import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, BackHandler, Image, Linking, Modal, Pressable, ScrollView, Share, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import {
  isTrustedPageUrl, normalizePageUrl, trackKey, WEBSITE_URL,
  type NativeTrack, type PageInfo, type ReadingPosition,
} from '../../src/lib/native/protocol';
import { openProgressStore, type Bookmark, type ProgressStore, type SavedListening, type SavedReading, type SuttaNote } from './src/storage';
import { resolveReadingAppLink, sharePublicPage } from './src/app-links';
import { usePlayback } from './src/usePlayback';
import { audioCollectionFor, cachedAudioPlaylist, currentAudioPlaylist, currentAudioTrack } from './src/current-audio';
import { NativeReaderScreen, type NativeReaderHandle } from './src/NativeReaderScreen';
import { useOfflineTextDatabase } from './src/offline-text-database';
import { catalogTitle, type OfflineCatalog, type OfflineCatalogItem } from './src/offline-database-core';
import { dailyReadingForDate, latestReminderTarget, localDateKey } from './src/daily-reading';
import { ListeningSaveNotice, MiniPlayer, PlayerSheet } from './src/PlayerSheet';
import { NavigationRequests } from './src/navigation-requests';
import { DAILY_REMINDER_PRESETS, formatDailyReminderTime, type DailyReminderTime } from './src/daily-reminder';
import { addDailyReminderResponseListener, cancelDailyReminderNotifications, getLastDailyReminderResponse, scheduleDailyReminderNotification } from './src/daily-reminder-notifications';
import { Button, clock, dateLabel, EmptyState, Icon, IconButton, InfoRow, pressFeedback, ProgressBar, Section, ui, type IconName } from './src/ui';
import { colors } from './src/theme';
import { LanguageProvider, useLanguage } from './src/LanguageProvider';
import { TelemetrySettings } from './src/TelemetrySettings';
import { useTelemetry } from './src/useTelemetry';
import { formatNumber, localizeAudioVersionMetadata, translateError } from './src/localization';
import { createMobileAppEnvironment, validateMobileAppSiteUrl } from './src/app-environment';
import { runExclusiveOperation, runIfUnlocked } from './src/operation-lock';
import identity from './app-identity.json';

const { siteUrl: SITE_URL, scheme: APP_SCHEME } = createMobileAppEnvironment(
  process.env.EXPO_PUBLIC_SITE_URL, process.env.EXPO_PUBLIC_APP_VARIANT,
);
type Tab = 'home' | 'reader' | 'saved';
type Records = { readings: SavedReading[]; listenings: SavedListening[]; bookmarks: Bookmark[]; notes: SuttaNote[] };
type StorageIssue = { kind: 'history' | 'reading' | 'reader' | 'bookmark' | 'note' | 'preference'; message: string; pageUrl?: string };
const emptyRecords: Records = { readings: [], listenings: [], bookmarks: [], notes: [] };
const cleanTitle = (title: string) => title.replace(/\s*·\s*(?:Kinh Tạng Pāli Việt|Nghe Kinh Phật - Kinh Nikaya)\s*$/, '');

export default function App() {
  const [attempt, setAttempt] = useState(0);
  const opened = useMemo((): { store: ProgressStore; error: null } | { store: null; error: string } => {
    try {
      validateMobileAppSiteUrl(SITE_URL, __DEV__);
      return { store: openProgressStore(), error: null };
    } catch (error) {
      return { store: null, error: error instanceof Error ? error.message : 'Không mở được dữ liệu đã lưu.' };
    }
  }, [attempt]);
  return <LanguageProvider store={opened.store}><SafeAreaProvider><StatusBar style="dark" />
    {opened.store ? <Companion store={opened.store} /> : <StartupError message={opened.error} onRetry={() => setAttempt(value => value + 1)} />}
  </SafeAreaProvider></LanguageProvider>;
}

function StartupError({ message, onRetry }: { message: string; onRetry(): void }) {
  const { language, t } = useLanguage();
  return <SafeAreaView style={ui.page}><View style={ui.content}>
    <Icon name="folder-open-outline" size={40} /><Text style={ui.title}>{t('app.openDataError')}</Text>
    <Text style={ui.body}>{translateError(language, message || t('app.savedDataMissing'))}</Text>
    <Text style={ui.small}>{t('app.progressPreserved')}</Text>
    <Button onPress={onRetry}>{t('common.retry')}</Button>
    <Button secondary onPress={() => void Linking.openURL(WEBSITE_URL)}>{t('common.readOnWebsite')}</Button>
  </View></SafeAreaView>;
}

function Companion({ store }: { store: ProgressStore }) {
  const { language, t, changeLanguage } = useLanguage();
  const [tab, setTab] = useState<Tab>('home');
  const [history, setHistory] = useState(false);
  const [notesView, setNotesView] = useState(false);
  const [records, setRecords] = useState<Records>(emptyRecords);
  const [dailyReminder, setDailyReminder] = useState<DailyReminderTime | null>(null);
  const [reminderChoicesVisible, setReminderChoicesVisible] = useState(false);
  const [reminderBusy, setReminderBusy] = useState(false);
  const [reminderPermissionOff, setReminderPermissionOff] = useState(false);
  const [pendingDailyReminderOpen, setPendingDailyReminderOpen] = useState(false);
  const [dailyReading, setDailyReading] = useState<OfflineCatalogItem | null>(null);
  const [offlineCatalog, setOfflineCatalog] = useState<OfflineCatalog | null>(null);
  const [storageError, setStorageError] = useState<StorageIssue | null>(null);
  const [page, setPage] = useState<PageInfo>(() => ({ url: SITE_URL, title: t('library.title'), uid: null }));
  const currentPageUrl = useRef(SITE_URL);
  const [incomingLink, setIncomingLink] = useState<string | null>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [playerVisible, setPlayerVisible] = useState(false);
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [noteVisible, setNoteVisible] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [resolvingAudio, setResolvingAudio] = useState(false);
  const [audioQueueNotice, setAudioQueueNotice] = useState<string | null>(null);
  const reader = useRef<NativeReaderHandle>(null);
  const audioRequest = useRef(0);
  const audioAbort = useRef<AbortController | null>(null);
  const navigation = useRef(new NavigationRequests()).current;
  const backupOperation = useRef(false);
  const sequence = useRef(0);
  const handledReminderResponses = useRef(new Set<string>());
  const playback = usePlayback(store);
  const telemetry = useTelemetry(store);
  // Only the fact that audio played or a search ran is counted, never which track or what was searched.
  useEffect(() => { if (playback.status.playing) telemetry.feature('audio_play'); }, [playback.status.playing, telemetry]);
  const offlineDatabase = useOfflineTextDatabase();
  useEffect(() => {
    let active = true;
    let dateKey = localDateKey(new Date());
    const load = async () => {
      try {
        const catalog = await offlineDatabase.database.getCatalog();
        if (active) {
          setOfflineCatalog(catalog);
          setDailyReading(dailyReadingForDate(catalog, new Date(), language));
        }
      } catch {
        if (active) setDailyReading(null);
      }
    };
    void load();
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') return;
      const nextDate = localDateKey(new Date());
      if (nextDate !== dateKey) { dateKey = nextDate; void load(); }
    });
    return () => { active = false; subscription.remove(); };
  }, [language, offlineDatabase.database]);
  const catalogByUid = useMemo(() => {
    const items = new Map<string, OfflineCatalogItem>();
    for (const collection of offlineCatalog?.collections ?? []) {
      for (const item of collection.documents) items.set(item.uid, item);
    }
    return items;
  }, [offlineCatalog]);
  const displayTitle = useCallback((uid: string | null | undefined, fallback: string) => {
    const item = uid ? catalogByUid.get(uid) : undefined;
    return item ? catalogTitle(item, language) : fallback;
  }, [catalogByUid, language]);
  const localizedTrack = useCallback((track: NativeTrack): NativeTrack => ({
    ...track,
    title: displayTitle(track.uid, track.title),
    version: { ...track.version, ...localizeAudioVersionMetadata(language, track.version) },
  }), [displayTitle, language]);
  const refresh = useCallback((retry = false) => {
    try {
      const readings = store.listReadings().filter(item => isTrustedPageUrl(item.pageUrl, SITE_URL));
      const listenings = store.listListenings().filter(item => isTrustedPageUrl(item.track.pageUrl, SITE_URL));
      const bookmarks = store.getBookmarks().filter(item => isTrustedPageUrl(item.pageUrl, SITE_URL));
      let notes: SuttaNote[] = [];
      let noteIssue: StorageIssue | null = null;
      try { notes = store.listNotes().filter(item => isTrustedPageUrl(item.pageUrl, SITE_URL)); }
      catch { noteIssue = { kind: 'note', message: t('saved.notesLoadFailed') }; }
      setRecords({ readings, listenings, bookmarks, notes });
      setStorageError(previous => noteIssue ?? (retry || previous?.kind === 'history' || previous?.kind === 'note' ? null : previous));
      return noteIssue === null;
    } catch (error) {
      setStorageError({ kind: 'history', message: translateError(language, error instanceof Error ? error.message : t('error.progressRead')) });
      return false;
    }
  }, [language, store, t]);
  useEffect(() => { refresh(); }, [refresh, tab, playback.track, playback.status.playing, playback.persistence.pendingCount]);

  useEffect(() => {
    try { setDailyReminder(store.getDailyReminder()); }
    catch { setStorageError({ kind: 'preference', message: t('settings.reminderLoadFailed') }); }
  }, [store, t]);

  useEffect(() => {
    if (!dailyReminder) { setReminderPermissionOff(false); return; }
    let active = true;
    const sync = async () => {
      try {
        const result = await scheduleDailyReminderNotification(dailyReminder, language, false);
        if (active) {
          setReminderPermissionOff(result.status === 'permission-denied');
          if (result.status === 'scheduled') setStorageError(issue => issue?.kind === 'preference' ? null : issue);
        }
      } catch {
        if (active) {
          setReminderPermissionOff(false);
          setStorageError({ kind: 'preference', message: t('settings.reminderScheduleFailed') });
        }
      }
    };
    void sync();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void sync(); });
    return () => { active = false; subscription.remove(); };
  }, [dailyReminder, language]);

  const cancelPendingAudio = useCallback(() => {
    ++audioRequest.current;
    audioAbort.current?.abort(); audioAbort.current = null;
    setResolvingAudio(false);
  }, []);
  useEffect(() => () => {
    ++audioRequest.current; navigation.invalidate();
    audioAbort.current?.abort();
  }, [navigation]);
  const openPage = useCallback((url: string, position?: ReadingPosition) => {
    if (!isTrustedPageUrl(url, SITE_URL)) {
      Alert.alert(t('error.cannotOpenSutta'), t('error.linkNotInLibrary')); return;
    }
    void navigation.afterCapture(() => reader.current?.capture(), () => {
      setTab('reader');
      void (async () => {
        const opened = await reader.current?.navigate(url, position);
        if (opened === false) Alert.alert(t('error.cannotOpenSutta'), t('error.suttaNotBundled'));
      })();
    });
  }, [navigation, t]);
  useEffect(() => {
    let active = true;
    void Linking.getInitialURL().then(url => { if (active && url) setIncomingLink(url); }).catch(() => {});
    const subscription = Linking.addEventListener('url', event => { if (active) setIncomingLink(event.url); });
    return () => { active = false; subscription.remove(); };
  }, []);
  useEffect(() => {
    if (!incomingLink) return;
    const pageUrl = resolveReadingAppLink(incomingLink, SITE_URL, APP_SCHEME);
    setIncomingLink(null);
    if (pageUrl) openPage(pageUrl);
  }, [incomingLink, openPage]);

  useEffect(() => {
    let active = true;
    const handleReminder = (response: { identifier: string; date: number }) => {
      const key = `${response.identifier}:${response.date}`;
      if (handledReminderResponses.current.has(key)) return;
      handledReminderResponses.current.add(key);
      setPendingDailyReminderOpen(true);
    };
    void getLastDailyReminderResponse().then(response => {
      if (active && response) handleReminder(response);
    }).catch(() => {});
    const subscription = addDailyReminderResponseListener(handleReminder);
    return () => { active = false; subscription.remove(); };
  }, []);

  useEffect(() => {
    if (!pendingDailyReminderOpen) return;
    let readings: SavedReading[] = [];
    let listenings: SavedListening[] = [];
    try { readings = store.listReadings(); } catch { /* The offline daily sutta remains available. */ }
    try { listenings = store.listListenings(); } catch { /* The offline daily sutta remains available. */ }
    const fallbackPageUrl = dailyReading
      ? new URL(`sutta/${dailyReading.collection}/${dailyReading.uid}/`, SITE_URL).href
      : null;
    const target = latestReminderTarget(readings, listenings, SITE_URL, fallbackPageUrl);
    if (target) {
      setPendingDailyReminderOpen(false);
      setSettingsVisible(false);
      setReminderChoicesVisible(false);
      setPlayerVisible(false);
      cancelPendingAudio();
      openPage(target.pageUrl, target.position);
    } else if (offlineCatalog) {
      setPendingDailyReminderOpen(false);
      Alert.alert(t('reminder.openFailedTitle'), t('reminder.openFailedBody'));
    }
  }, [pendingDailyReminderOpen, dailyReading, offlineCatalog, openPage, store, t]);

  const selectTab = (next: Tab) => {
    navigation.invalidate();
    void reader.current?.capture(); playback.flush();
    setTab(next);
    refresh();
  };
  const back = useCallback(() => {
    void navigation.afterCapture(() => reader.current?.capture(), () => {
      if (canGoBack) reader.current?.goBack(); else setTab('home');
    });
  }, [canGoBack, navigation]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      navigation.invalidate();
      if (tab === 'reader') { back(); return true; }
      if (tab === 'saved') { setTab('home'); return true; }
      return false;
    });
    return () => subscription.remove();
  }, [tab, back, navigation]);
  const onPage = useCallback((incoming: PageInfo) => {
    const nextUrl = normalizePageUrl(incoming.url);
    const pageChanged = currentPageUrl.current !== nextUrl;
    currentPageUrl.current = nextUrl;
    setPage(previous => ({ ...incoming, title: cleanTitle(incoming.title),
      uid: incoming.uid ?? (normalizePageUrl(previous.url) === nextUrl ? previous.uid : null) }));
    if (pageChanged) setStorageError(previous => previous?.kind === 'reader' ? null : previous);
  }, [t]);
  const saveReading = useCallback((position: ReadingPosition) => {
    try {
      const saved = store.saveReading(position);
      setRecords(previous => ({ ...previous, readings: [saved, ...previous.readings.filter(item => item.pageUrl !== saved.pageUrl)]
        .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 100) }));
      setStorageError(previous => previous?.kind === 'reading' && previous.pageUrl === saved.pageUrl ? null : previous);
      return true;
    } catch (error) {
      setStorageError({ kind: 'reading', pageUrl: normalizePageUrl(position.pageUrl),
        message: translateError(language, error instanceof Error ? error.message : t('error.progressSave')) });
      return false;
    }
  }, [language, store, t]);
  const bookmarked = Boolean(page.uid && records.bookmarks.some(item => normalizePageUrl(item.pageUrl) === normalizePageUrl(page.url)));
  const bookmark = () => {
    try {
      store.toggleBookmark(page); refresh();
      setStorageError(previous => previous?.kind === 'bookmark' ? null : previous);
    }
    catch (error) { setStorageError({ kind: 'bookmark', message: translateError(language, error instanceof Error ? error.message : t('error.bookmarkSave')) }); }
  };
  const openNoteEditor = () => {
    // The edit/add control is rendered only for canonical reader pages.
    try {
      setNoteDraft(store.getNote(page.url)?.body ?? '');
      setNoteError(null);
      setNoteVisible(true);
    } catch {
      setNoteDraft('');
      setNoteError(t('notes.loadFailed'));
      setNoteVisible(true);
    }
  };
  const saveNote = () => {
    try {
      store.saveNote({ pageUrl: page.url, title: displayTitle(page.uid, page.title), uid: page.uid!, body: noteDraft });
      refresh();
      setNoteVisible(false);
      setNoteError(null);
    } catch {
      setNoteError(t('notes.saveFailed'));
    }
  };
  const confirmDeleteNote = () => {
    Alert.alert(t('notes.deleteTitle'), t('notes.deleteBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('notes.delete'), style: 'destructive', onPress: () => {
        try { store.deleteNote(page.url); refresh(); setNoteVisible(false); setNoteError(null); }
        catch { setNoteError(t('notes.deleteFailed')); }
      } },
    ]);
  };
  const sharePage = async (url: string, title: string, detail?: string) => {
    await sharePublicPage(url, title, detail, SITE_URL, payload => Share.share(payload), () => {
      Alert.alert(t('error.shareSutta'), t('error.shareSuttaUnavailable'));
    });
  };
  const shareSutta = () => {
    if (page.uid) void sharePage(page.url, displayTitle(page.uid, page.title));
  };
  const shareApp = async () => {
    const title = t('app.name');
    try { await Share.share({ title, message: `${t('share.appMessage')}\n${new URL('app/', SITE_URL).href}` }); }
    catch { Alert.alert(t('error.shareSutta'), t('error.shareSuttaUnavailable')); }
  };
  const playCurrentAudio = (savedTrack: NativeTrack) => runIfUnlocked(backupOperation, async () => {
    cancelPendingAudio();
    const request = ++audioRequest.current;
    const controller = new AbortController(); audioAbort.current = controller;
    setResolvingAudio(true);
    setAudioQueueNotice(null);
    try {
      let resolved: { track: NativeTrack; previous: NativeTrack[]; next: NativeTrack[] };
      let queueNotice: string | null = null;
      try {
        resolved = await currentAudioPlaylist(savedTrack, SITE_URL, undefined, controller.signal);
      } catch (queueError) {
        if (controller.signal.aborted) throw queueError;
        const current = await currentAudioTrack(savedTrack, SITE_URL, undefined, controller.signal);
        const collection = audioCollectionFor(savedTrack, SITE_URL);
        const cached = await offlineDatabase.database.getAudioPlaylist(collection);
        resolved = cachedAudioPlaylist(savedTrack, current, cached, SITE_URL);
        queueNotice = resolved.next.length
          ? t('error.audioQueueFallback')
          : t('error.audioQueueUnavailable');
      }
      // Explicit cancellation advances the request generation before aborting its signal.
      if (request !== audioRequest.current) return;
      playback.playTrack(
        localizedTrack(resolved.track), undefined,
        resolved.next.map(localizedTrack), resolved.previous.map(localizedTrack),
      );
      setAudioQueueNotice(queueNotice);
      setPlayerVisible(true); refresh();
      if (trackKey(resolved.track) !== trackKey(savedTrack)) {
        Alert.alert(t('error.audioUpdatedTitle'), t('error.audioUpdatedBody'));
      }
    } catch (error) {
      if (request === audioRequest.current) Alert.alert(t('error.audioOpenTitle'), error instanceof Error && error.name !== 'AbortError'
        ? translateError(language, error.message) : t('error.libraryUnavailable'));
    } finally {
      if (request === audioRequest.current) { audioAbort.current = null; setResolvingAudio(false); }
    }
  });
  const resumeAudio = (saved: SavedListening) => { void playCurrentAudio(saved.track); };
  // A late network response must not undo an explicit action on the current
  // player. Keep native controller/lifecycle saves independent of these controls.
  const playerControls = {
    ...playback,
    queueNotice: audioQueueNotice,
    toggle: () => { cancelPendingAudio(); playback.toggle(); },
    retry: () => { cancelPendingAudio(); playback.retry(); },
    retrySaves: () => { cancelPendingAudio(); const saved = playback.retrySaves(); refresh(); return saved; },
    stop: () => { cancelPendingAudio(); setAudioQueueNotice(null); const saved = playback.stop(); refresh(); return saved; },
    stopAfterCurrent: () => { cancelPendingAudio(); playback.stopAfterCurrent(); },
    seek: (seconds: number) => { cancelPendingAudio(); playback.seek(seconds); },
    skip: (seconds: number) => { cancelPendingAudio(); playback.skip(seconds); },
    nextTrack: () => { cancelPendingAudio(); return playback.nextTrack(); },
    previousTrack: () => { cancelPendingAudio(); return playback.previousTrack(); },
    setRate: (rate: number) => { cancelPendingAudio(); playback.setRate(rate); },
    setAutoNext: (enabled: boolean) => playback.setAutoNext(enabled),
  };
  const exportProgress = async () => runExclusiveOperation(backupOperation, setBackupBusy, async () => {
    cancelPendingAudio();
    try {
      if (!playback.flush()) throw new Error(t('error.unsavedListeningExport'));
      const readingSaved = await reader.current?.capture();
      if (readingSaved === false) throw new Error(t('error.progressSave'));
      if (!await Sharing.isAvailableAsync()) throw new Error(t('error.sharingUnavailable'));
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const file = new File(Paths.cache, `kinh-tang-pali-progress-${timestamp}-${++sequence.current}.json`);
      file.create();
      if (!playback.flush()) throw new Error(t('error.unsavedListeningExport'));
      await file.write(JSON.stringify(store.exportSnapshot(), null, 2));
      await Sharing.shareAsync(file.uri, { mimeType: 'application/json', UTI: 'public.json', dialogTitle: t('backup.shareTitle') });
    } catch (error) { Alert.alert(t('error.createBackup'), error instanceof Error ? translateError(language, error.message) : t('common.retry')); }
    // A share chooser returning does not prove the receiving app has read the
    // content URI. Leave this unique export in private cache for OS cleanup.
  });
  const importProgress = async () => runExclusiveOperation(backupOperation, setBackupBusy, async () => {
    navigation.invalidate();
    cancelPendingAudio();
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'text/plain'], copyToCacheDirectory: true, multiple: false });
      if (picked.canceled) return;
      const file = new File(picked.assets[0].uri);
      if (file.size > 20 * 1024 * 1024) throw new Error(t('error.backupTooLarge'));
      const snapshot: unknown = JSON.parse(await file.text());
      if (!playback.stop()) throw new Error(t('error.stopAudioBeforeImport'));
      const readingSaved = await reader.current?.capture();
      if (readingSaved === false) throw new Error(t('error.progressSave'));
      // Invalidate immediately, not merely on React's next render, so queued
      // callbacks cannot write old positions over the imported records.
      reader.current?.suspend();
      navigation.invalidate();
      setCanGoBack(false); setPlayerVisible(false); setTab('home');
      setPage({ url: SITE_URL, title: t('library.title'), uid: null });
      const imported = store.importSnapshot(snapshot, SITE_URL);
      refresh(true);
      Alert.alert(t('error.restoreBackup'), t('error.restoreSummary', imported));
    } catch (error) { Alert.alert(t('error.importBackup'), error instanceof Error ? translateError(language, error.message) : t('error.invalidBackup')); }
  });
  // Show the most recent recording for each variant, while backups retain all
  // source-specific positions for recoverability after editorial updates.
  const listenings = records.listenings.filter((item, index, all) => all.findIndex(other => other.track.uid === item.track.uid && other.track.version.id === item.track.version.id) === index);
  const currentNote = page.uid ? records.notes.find(item => normalizePageUrl(item.pageUrl) === normalizePageUrl(page.url)) ?? null : null;
  const enableDailyReminder = async (time: DailyReminderTime) => {
    const previous = dailyReminder;
    setReminderBusy(true);
    try {
      const result = await scheduleDailyReminderNotification(time, language, true);
      if (result.status === 'permission-denied') {
        setReminderPermissionOff(true);
        setReminderChoicesVisible(false);
        return;
      }
      try { store.setDailyReminder(time); }
      catch (error) {
        await cancelDailyReminderNotifications();
        if (previous) {
          store.setDailyReminder(previous);
          await scheduleDailyReminderNotification(previous, language, false);
        }
        throw error;
      }
      setDailyReminder(time);
      setReminderPermissionOff(false);
      setReminderChoicesVisible(false);
      setStorageError(issue => issue?.kind === 'preference' ? null : issue);
    } catch {
      setStorageError({ kind: 'preference', message: t('settings.reminderScheduleFailed') });
    } finally { setReminderBusy(false); }
  };
  const disableDailyReminder = async () => {
    const previous = dailyReminder;
    setReminderBusy(true);
    try {
      await cancelDailyReminderNotifications();
      store.setDailyReminder(null);
      setDailyReminder(null);
      setReminderPermissionOff(false);
      setStorageError(issue => issue?.kind === 'preference' ? null : issue);
    } catch {
      if (previous) {
        try { await scheduleDailyReminderNotification(previous, language, false); }
        catch { /* Keep the stored preference and show the schedule error. */ }
      }
      setStorageError({ kind: 'preference', message: t('settings.reminderScheduleFailed') });
    } finally { setReminderBusy(false); }
  };

  const closeNoteEditor = () => {
    if (!noteDraft.trim() || noteDraft === (currentNote?.body ?? '')) {
      setNoteVisible(false);
      return;
    }
    Alert.alert(t('notes.discardTitle'), t('notes.discardBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('notes.discard'), style: 'destructive', onPress: () => setNoteVisible(false) },
    ]);
  };
  return <SafeAreaView style={ui.page} edges={['top', 'left', 'right', 'bottom']}>
    <View style={styles.header}>
      {tab === 'reader' ? <>
        <IconButton icon="arrow-back-outline" label={t('nav.back')} onPress={back} />
        <Text accessibilityRole="header" numberOfLines={1} style={styles.headerTitle}>
          {page.uid ? page.title : t('library.title')}
        </Text>
        {page.uid && <IconButton icon={currentNote ? 'create' : 'create-outline'} label={currentNote ? t('notes.edit') : t('notes.add')} selected={Boolean(currentNote)} onPress={openNoteEditor} />}
        {page.uid && <IconButton icon={bookmarked ? 'bookmark' : 'bookmark-outline'} label={bookmarked ? t('nav.removeBookmark') : t('nav.bookmark')} selected={bookmarked} onPress={bookmark} />}
        {page.uid && <IconButton icon="share-outline" label={t('nav.shareSutta')} onPress={() => void shareSutta()} />}
        {page.uid && <IconButton icon="open-outline" label={t('nav.openBrowser')} onPress={() => void Linking.openURL(page.url)} />}
      </> : <>
        <Image source={require('./assets/icon.png')} style={styles.brand} accessibilityIgnoresInvertColors />
        <Text style={styles.headerTitle}>{t('app.name')}</Text>
        <IconButton icon="share-outline" label={t('nav.shareApp')} onPress={() => void shareApp()} />
        <IconButton icon="settings-outline" label={t('nav.settings')} onPress={() => { navigation.invalidate(); cancelPendingAudio(); playback.flush(); refresh(); setSettingsVisible(true); }} />
      </>}
    </View>
    {storageError && <View style={ui.warning}><Text accessibilityRole="alert" style={ui.warningText}>{translateError(language, storageError.message)}</Text>
      <Button secondary onPress={() => {
        const issue = storageError;
        refresh(true);
        if (issue.kind === 'reader') reader.current?.reload();
        else if (issue.kind === 'reading') void reader.current?.capture();
      }}>{t('common.retry')}</Button>
    </View>}
    <ListeningSaveNotice playback={playerControls} />
    {resolvingAudio && <View style={styles.resolving}><ActivityIndicator color={colors.accent} /><Text style={[ui.small, ui.grow]}>{t('error.latestAudioLoading')}</Text>
      <IconButton icon="close-outline" label={t('nav.cancelAudio')} onPress={cancelPendingAudio} />
    </View>}
    <View style={styles.body}>
      <View style={[StyleSheet.absoluteFill, tab !== 'reader' && styles.hidden]} pointerEvents={tab === 'reader' ? 'auto' : 'none'} accessibilityElementsHidden={tab !== 'reader'} importantForAccessibility={tab === 'reader' ? 'auto' : 'no-hide-descendants'}>
        <NativeReaderScreen ref={reader} active={tab === 'reader' && !playerVisible && !settingsVisible && !backupBusy}
          database={offlineDatabase} siteUrl={SITE_URL} getReading={url => store.getReading(url)} onPage={onPage}
          onReading={saveReading} onNavigation={setCanGoBack}
          onError={message => setStorageError({ kind: 'reader', message })}
          onAudio={track => void playCurrentAudio(track)}
          onShare={(url, title, detail) => void sharePage(url, title, detail)}
          onSearchUsed={() => telemetry.feature('search')} />
      </View>
      {tab === 'home' && <ScrollView style={ui.page} contentContainerStyle={ui.content}>
        <Text accessibilityRole="header" style={ui.title}>{t('home.title')}</Text>
        <View style={styles.availability}>
          <InfoRow icon="cloud-offline-outline">{t('home.offlineCount', { count: formatNumber(offlineDatabase.database.manifest.documentCount, language) })}</InfoRow>
          <InfoRow icon="headset-outline">{t('home.audioNeedsInternet')}</InfoRow>
        </View>
        <Button icon="book-outline" accessibilityLabel={t('nav.openLibrary')} onPress={() => selectTab('reader')}>{t('home.chooseSutta')}</Button>
        {dailyReading && <View style={[ui.card, styles.shareableHomeCard]}>
          <Pressable accessibilityRole="button"
            accessibilityLabel={t('daily.open', { uid: dailyReading.uid.toUpperCase(), title: catalogTitle(dailyReading, language) })}
            onPress={() => openPage(new URL(`sutta/${dailyReading.collection}/${dailyReading.uid}/`, SITE_URL).href)}
            style={({ pressed }) => pressFeedback(styles.shareableHomeMain, pressed)}>
            <Icon name="sunny-outline" size={22} />
            <View style={ui.grow}>
              <Text style={ui.eyebrow}>{t('daily.title')}</Text>
              <Text style={ui.cardTitle}>{catalogTitle(dailyReading, language)}</Text>
              <Text style={ui.small}>{t('daily.subtitle')}</Text>
            </View>
            <Icon name="chevron-forward-outline" size={18} />
          </Pressable>
          <IconButton icon="share-outline" label={t('share.suttaFor', { title: catalogTitle(dailyReading, language) })}
            onPress={() => void sharePage(new URL(`sutta/${dailyReading.collection}/${dailyReading.uid}/`, SITE_URL).href, catalogTitle(dailyReading, language))} />
        </View>}
        {records.readings.length > 0 && <Section title={t('home.reading')} icon="book-outline">{records.readings.slice(0, 4).map(item => <ReadingCard key={item.pageUrl} item={item} title={displayTitle(item.uid, item.title)} onPress={() => openPage(item.pageUrl)} onShare={() => void sharePage(item.pageUrl, displayTitle(item.uid, item.title))} />)}</Section>}
        {listenings.length > 0 && <Section title={t('home.listening')} icon="headset-outline">{listenings.slice(0, 3).map(item => <ListeningCard key={trackKey(item.track)} item={item} title={displayTitle(item.track.uid, item.track.title)} onPress={() => void resumeAudio(item)} onShare={() => void sharePage(item.track.pageUrl, displayTitle(item.track.uid, item.track.title), localizeAudioVersionMetadata(language, item.track.version).label)} />)}</Section>}
        {!records.readings.length && !listenings.length && <InfoRow icon="bookmark-outline">{t('home.noProgress')}</InfoRow>}
        {(records.readings.length > 4 || listenings.length > 3) && <Button secondary icon="time-outline" accessibilityLabel={t('home.history')} onPress={() => { setHistory(true); setNotesView(false); selectTab('saved'); }}>{t('home.history')}</Button>}
        <View style={styles.note}><Icon name="phone-portrait-outline" size={19} /><Text style={[ui.small, ui.grow]}>{t('home.localProgress')}</Text></View>
      </ScrollView>}
      {tab === 'saved' && <ScrollView style={ui.page} contentContainerStyle={ui.content}>
        <Text accessibilityRole="header" style={ui.title}>{t('saved.title')}</Text>
        <View style={styles.switcher}>{[
          { value: 'bookmarks' as const, title: t('saved.bookmarks'), icon: 'bookmark-outline' as const },
          { value: 'recent' as const, title: t('saved.recent'), icon: 'time-outline' as const },
          { value: 'notes' as const, title: t('saved.notes'), icon: 'create-outline' as const },
        ].map(item => {
          const selected = item.value === 'bookmarks' ? !history && !notesView : item.value === 'recent' ? history : notesView;
          return <Pressable key={item.value} accessibilityRole="tab" accessibilityLabel={item.title} accessibilityState={{ selected }}
            onPress={() => { setHistory(item.value === 'recent'); setNotesView(item.value === 'notes'); }}
            style={[styles.switch, selected && styles.selectedSwitch]}><Icon name={item.icon} size={18} color={selected ? colors.accent : colors.muted} /><Text style={[ui.body, selected && { color: colors.accent, fontWeight: '600' }]}>{item.title}</Text></Pressable>;
        })}</View>
        {!history && !notesView && (records.bookmarks.length ? records.bookmarks.map(item => {
          const title = displayTitle(item.uid, item.title);
          return <View key={item.pageUrl} style={[ui.card, ui.row]}>
            <Pressable accessibilityRole="button" accessibilityLabel={`${t('common.open')} ${title}`} onPress={() => openPage(item.pageUrl, item.position)} style={[ui.grow, { gap: 6 }]}>
              {item.uid && <Text style={ui.eyebrow}>{item.uid.toUpperCase()}</Text>}<Text style={ui.cardTitle}>{title}</Text>
            </Pressable>
            <IconButton icon="bookmark" label={`${t('nav.removeBookmark')} ${title}`} onPress={() => { try {
              store.toggleBookmark({ url: item.pageUrl, title: item.title, uid: item.uid }); refresh();
              setStorageError(previous => previous?.kind === 'bookmark' ? null : previous);
            } catch { setStorageError({ kind: 'bookmark', message: t('error.bookmarkUpdate') }); } }} />
            <IconButton icon="share-outline" label={t('share.suttaFor', { title })} onPress={() => void sharePage(item.pageUrl, title)} />
          </View>;
        }) : <EmptyState icon="bookmark-outline" title={t('saved.noBookmarks')}>{t('saved.tapBookmark')}</EmptyState>)}
        {history && <>
          <Section title={t('saved.recentReadings')} icon="book-outline">{records.readings.length ? records.readings.map(item => <ReadingCard key={item.pageUrl} item={item} title={displayTitle(item.uid, item.title)} onPress={() => openPage(item.pageUrl)} onShare={() => void sharePage(item.pageUrl, displayTitle(item.uid, item.title))} />) : <EmptyState icon="book-outline" title={t('saved.noRecentReading')}>{t('saved.readingWillAppear')}</EmptyState>}</Section>
          <Section title={t('saved.recentAudio')} icon="headset-outline">{listenings.length ? listenings.map(item => <ListeningCard key={trackKey(item.track)} item={item} title={displayTitle(item.track.uid, item.track.title)} onPress={() => void resumeAudio(item)} onShare={() => void sharePage(item.track.pageUrl, displayTitle(item.track.uid, item.track.title), localizeAudioVersionMetadata(language, item.track.version).label)} />) : <EmptyState icon="headset-outline" title={t('saved.noRecentAudio')}>{t('saved.audioWillAppear')}</EmptyState>}</Section>
        </>}
        {notesView && <View style={{ gap: 12 }}>
          {records.notes.length ? records.notes.map(item => {
            const title = displayTitle(item.uid, item.title);
            return <Pressable key={item.pageUrl} accessibilityRole="button" accessibilityLabel={t('notes.open', { title })}
              onPress={() => openPage(item.pageUrl)} style={({ pressed }) => pressFeedback(ui.card, pressed)}>
              <View style={ui.row}><View style={ui.grow}><Text style={ui.eyebrow}>{item.uid.toUpperCase()}</Text><Text style={ui.cardTitle}>{title}</Text></View><Icon name="chevron-forward-outline" size={18} /></View>
              <Text numberOfLines={4} style={ui.body}>{item.body}</Text>
              <Text style={ui.small}>{dateLabel(item.updatedAt, language)}</Text>
            </Pressable>;
          }) : <EmptyState icon="create-outline" title={t('saved.noNotes')}>{t('saved.notesHint')}</EmptyState>}
        </View>}
      </ScrollView>}
    </View>
    <MiniPlayer playback={playerControls} onOpen={() => { cancelPendingAudio(); setPlayerVisible(true); }} />
    {!page.uid && <View style={styles.tabs} accessibilityRole="tablist">
      {([{ id: 'home', label: t('tab.home'), icon: 'home-outline' }, { id: 'reader', label: t('tab.library'), icon: 'book-outline' }, { id: 'saved', label: t('tab.saved'), icon: 'bookmark-outline' }] as { id: Tab; label: string; icon: IconName }[]).map(item => <Pressable key={item.id}
        accessibilityRole="tab" accessibilityState={{ selected: tab === item.id }} onPress={() => selectTab(item.id)} style={styles.tab}>
        <Icon name={item.icon} color={tab === item.id ? colors.accent : colors.muted} /><Text style={[styles.tabLabel, tab === item.id && styles.selectedLabel]}>{item.label}</Text>
      </Pressable>)}
    </View>}
    <PlayerSheet visible={playerVisible} onClose={() => { cancelPendingAudio(); setPlayerVisible(false); }} playback={playerControls} onRead={openPage} onInteraction={cancelPendingAudio}
      onShare={track => void sharePage(track.pageUrl, displayTitle(track.uid, track.title), localizeAudioVersionMetadata(language, track.version).label)} />
    <Modal visible={noteVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={closeNoteEditor}>
      <SafeAreaView style={ui.page}>
        <View style={styles.header}><Text style={styles.headerTitle}>{currentNote ? t('notes.edit') : t('notes.add')}</Text>
          {page.uid && <IconButton icon="share-outline" label={t('notes.sharePage')} onPress={shareSutta} />}
          <IconButton icon="close-outline" label={t('common.close')} onPress={closeNoteEditor} /></View>
        <ScrollView contentContainerStyle={ui.content} keyboardShouldPersistTaps="handled">
          <Text accessibilityRole="header" style={ui.sectionTitle}>{t('notes.title', { title: page.title })}</Text>
          <InfoRow icon="phone-portrait-outline">{t('notes.localOnly')}</InfoRow>
          <TextInput accessibilityLabel={t('notes.placeholder')} value={noteDraft} onChangeText={setNoteDraft}
            placeholder={t('notes.placeholder')} placeholderTextColor={colors.muted} maxLength={4_000}
            multiline autoCapitalize="sentences" autoCorrect textAlignVertical="top" style={styles.noteInput} />
          <Text style={ui.small}>{formatNumber(noteDraft.length, language)} / 4,000</Text>
          {noteError && <View style={ui.warning}><Text accessibilityRole="alert" style={ui.warningText}>{noteError}</Text></View>}
          <Button icon="save-outline" onPress={saveNote} disabled={!noteDraft.trim()}>{t('notes.save')}</Button>
          {currentNote && <Button secondary icon="trash-outline" onPress={confirmDeleteNote}>{t('notes.delete')}</Button>}
        </ScrollView>
      </SafeAreaView>
    </Modal>
    <Modal testID="settings-modal" visible={settingsVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setSettingsVisible(false)}>
      <SafeAreaView style={ui.page}><View style={styles.header}><Text style={styles.headerTitle}>{t('settings.title')}</Text><IconButton icon="close-outline" label={t('nav.closeSettings')} onPress={() => setSettingsVisible(false)} /></View>
        <ScrollView contentContainerStyle={ui.content}>
          <ListeningSaveNotice playback={playerControls} />
          <Section title={t('settings.language')} icon="language-outline">
            <Text style={ui.small}>{t('settings.languageHint')}</Text>
            <View style={styles.languageOptions} accessibilityRole="radiogroup" accessibilityLabel={t('settings.language')}>
              {(['en', 'vi'] as const).map(option => {
                const selected = language === option;
                const label = option === 'en' ? t('settings.english') : t('settings.vietnamese');
                const accessibleLabel = selected
                  ? option === 'en' ? t('settings.englishSelected') : t('settings.vietnameseSelected')
                  : label;
                return <Pressable key={option} accessibilityRole="radio" accessibilityLabel={accessibleLabel}
                  accessibilityState={{ selected }} onPress={() => {
                    if (!changeLanguage(option)) setStorageError({ kind: 'preference', message: t('settings.languageSaveFailed') });
                    else setStorageError(previous => previous?.kind === 'preference' ? null : previous);
                  }} style={[styles.languageOption, selected && styles.languageOptionSelected]}>
                  <Text style={[ui.body, selected && styles.languageOptionTextSelected]}>{label}</Text>
                </Pressable>;
              })}
            </View>
          </Section>
          <Section title={t('settings.reminder')} icon="notifications-outline">
            <View style={styles.reminderSwitchRow}>
              <View style={ui.grow}>
                <Text style={ui.body}>{t('settings.reminderLocal')}</Text>
                <Text style={ui.small}>{dailyReminder
                  ? t('settings.reminderAt', { time: formatDailyReminderTime(dailyReminder, language) })
                  : t('settings.reminderOff')}</Text>
              </View>
              <Switch accessibilityRole="switch" accessibilityLabel={t('settings.reminderToggle')}
                accessibilityState={{ checked: Boolean(dailyReminder), disabled: reminderBusy }}
                value={Boolean(dailyReminder)} disabled={reminderBusy}
                onValueChange={enabled => enabled ? setReminderChoicesVisible(true) : void disableDailyReminder()} />
            </View>
            {dailyReminder && <Button secondary icon="time-outline" disabled={reminderBusy}
              onPress={() => setReminderChoicesVisible(value => !value)}>{t('settings.reminderChangeTime')}</Button>}
            {reminderPermissionOff && <InfoRow icon="notifications-off-outline">{t('settings.reminderSystemDisabled')}</InfoRow>}
            {reminderPermissionOff && <Button secondary icon="settings-outline" onPress={() => {
              void Linking.openSettings().catch(() => setStorageError({ kind: 'preference', message: t('settings.reminderSettingsFailed') }));
            }}>{t('settings.openSystemSettings')}</Button>}
            {reminderChoicesVisible && <View style={styles.reminderChoices}>
              <Text style={ui.small}>{t('reminder.chooseTitle')}</Text>
              {DAILY_REMINDER_PRESETS.map(preset => {
                const selected = dailyReminder?.hour === preset.hour && dailyReminder.minute === preset.minute;
                return <Pressable key={preset.id} accessibilityRole="radio" accessibilityLabel={`${t(preset.label)} ${formatDailyReminderTime(preset, language)}`}
                  accessibilityState={{ selected, disabled: reminderBusy }} disabled={reminderBusy}
                  onPress={() => void enableDailyReminder(preset)}
                  style={[styles.reminderChoice, selected && styles.reminderChoiceSelected, ui.row]}>
                  <Icon name={preset.id === 'morning' ? 'sunny-outline' : preset.id === 'midday' ? 'sunny' : 'moon-outline'} size={19} />
                  <Text style={[ui.body, ui.grow]}>{t(preset.label)}</Text>
                  <Text style={ui.small}>{formatDailyReminderTime(preset, language)}</Text>
                </Pressable>;
              })}
              <Button secondary icon="close-outline" onPress={() => setReminderChoicesVisible(false)}>{t('common.cancel')}</Button>
            </View>}
          </Section>
          <Section title={t('settings.backup')} icon="documents-outline">
            <InfoRow icon="documents-outline">{t('settings.progressAndBookmarks')}</InfoRow>
            <View style={styles.backupActions}>
              <Button icon="share-outline" accessibilityLabel={t('settings.exportAccessibility')} onPress={() => void exportProgress()} disabled={backupBusy}>{t('settings.export')}</Button>
              <Button secondary icon="document-outline" accessibilityLabel={t('settings.importAccessibility')} onPress={() => void importProgress()} disabled={backupBusy}>{t('settings.import')}</Button>
            </View>
            {backupBusy && <ActivityIndicator color={colors.accent} />}
            <InfoRow icon="git-merge-outline">{t('settings.mergeNewer')}</InfoRow>
            <InfoRow icon="alert-circle-outline">{t('settings.importStopsAudio')}</InfoRow>
          </Section>
          <Section title={t('settings.offline')} icon="cloud-offline-outline">
            <InfoRow icon="cloud-offline-outline">{t('settings.offlineSummary', {
              texts: formatNumber(offlineDatabase.database.manifest.documentCount, language),
              segments: formatNumber(offlineDatabase.database.manifest.segmentCount, language),
            })}</InfoRow>
            <InfoRow icon="search-outline">{t('settings.fullTextSearch')}</InfoRow>
            <InfoRow icon="headset-outline">{t('settings.audioNeedsInternet')}</InfoRow>
          </Section>
          <Section title={t('settings.contentPrivacy')} icon="shield-checkmark-outline">
            <InfoRow icon="book-outline">{t('settings.contentAvailable')}</InfoRow>
            <InfoRow icon="globe-outline">{t('settings.currentVietnameseOnline')}</InfoRow>
            <InfoRow icon="phone-portrait-outline">{t('settings.progressLocal')}</InfoRow>
            <Button secondary icon="open-outline" accessibilityLabel={t('settings.sources')} onPress={() => { setSettingsVisible(false); void Linking.openURL(new URL('credits/', SITE_URL).href); }}>{t('settings.sources')}</Button>
          </Section>
          <TelemetrySettings telemetry={telemetry} onOpenPrivacy={() => { setSettingsVisible(false); void Linking.openURL(new URL('privacy/', SITE_URL).href); }} />
          <Text style={ui.small}>{t('app.name')} · {identity.version}</Text>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  </SafeAreaView>;
}

function ReadingCard({ item, title, onPress, onShare }: { item: SavedReading; title: string; onPress(): void; onShare(): void }) {
  const { language, t } = useLanguage();
  return <View style={[ui.card, styles.shareableRecordCard]}>
    <Pressable accessibilityRole="button" accessibilityLabel={t('reading.continue', { title })} onPress={onPress} style={({ pressed }) => pressFeedback(styles.shareableRecordMain, pressed)}>
      <View style={ui.row}><Text style={[ui.eyebrow, ui.grow]}>{item.uid?.toUpperCase() ?? t('reading.continueAll')}</Text><Text style={ui.small}>{dateLabel(item.updatedAt, language)}</Text></View>
      <Text style={ui.cardTitle}>{cleanTitle(title)}</Text><ProgressBar value={item.scrollRatio} />
      <View style={ui.row}><Text style={[ui.small, ui.grow]}>{item.segmentId
        ? t('reading.segment', { segment: item.segmentId })
        : t('reading.position', { percent: Math.round(item.scrollRatio * 100) })}</Text><Icon name="arrow-forward-outline" size={18} /></View>
    </Pressable>
    <IconButton icon="share-outline" label={t('share.suttaFor', { title })} onPress={onShare} />
  </View>;
}
function ListeningCard({ item, title, onPress, onShare }: { item: SavedListening; title: string; onPress(): void; onShare(): void }) {
  const { language, t } = useLanguage();
  const version = localizeAudioVersionMetadata(language, item.track.version);
  return <View style={[ui.card, styles.shareableRecordCard]}>
    <Pressable accessibilityRole="button" accessibilityLabel={t('listening.continue', { title, version: version.label })} onPress={onPress} style={({ pressed }) => pressFeedback(styles.shareableRecordMain, pressed)}>
      <View style={ui.row}><Icon name="headset-outline" size={18} /><Text style={[ui.eyebrow, ui.grow]}>{item.track.uid.toUpperCase()}</Text><Text style={ui.small}>{dateLabel(item.updatedAt, language)}</Text></View>
      <Text style={ui.cardTitle}>{title}</Text><Text style={ui.small}>{version.label}</Text>
      <ProgressBar value={item.position / item.duration} /><Text style={ui.small}>{item.completed ? t('listening.completed') : `${clock(item.position)} / ${clock(item.duration)}`}</Text>
    </Pressable>
    <IconButton icon="share-outline" label={t('share.audioFor', { title })} onPress={onShare} />
  </View>;
}

const styles = StyleSheet.create({
  header: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
  brand: { width: 30, height: 30, marginHorizontal: 6, borderRadius: 4 },
  headerTitle: { flex: 1, color: colors.ink, fontSize: 16, fontWeight: '600', lineHeight: 24 },
  body: { flex: 1 }, hidden: { opacity: 0 },
  resolving: { flexDirection: 'row', gap: 10, justifyContent: 'center', padding: 10, backgroundColor: colors.soft },
  tabs: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 6, backgroundColor: colors.paper },
  tab: { flex: 1, minHeight: 58, gap: 4, alignItems: 'center', justifyContent: 'center', paddingBottom: 5 },
  tabLabel: { fontSize: 12, lineHeight: 18, color: colors.muted }, selectedLabel: { color: colors.accent, fontWeight: '600' },
  note: { flexDirection: 'row', gap: 10, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 20 },
  availability: { gap: 4 },
  shareableHomeCard: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  shareableHomeMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  shareableRecordCard: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  shareableRecordMain: { flex: 1, gap: 10 },
  backupActions: { flexDirection: 'row', gap: 8 },
  languageOptions: { flexDirection: 'row', gap: 8 },
  languageOption: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 4, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  languageOptionSelected: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  languageOptionTextSelected: { color: colors.accent, fontWeight: '600' },
  reminderSwitchRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12 },
  reminderChoices: { gap: 8, paddingTop: 4 },
  reminderChoice: { minHeight: 48, paddingHorizontal: 12, borderWidth: 1, borderColor: colors.line, borderRadius: 4 },
  reminderChoiceSelected: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  noteInput: { minHeight: 180, padding: 12, color: colors.ink, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 4, fontSize: 16, lineHeight: 24 },
  switcher: { flexDirection: 'row', backgroundColor: colors.soft, borderRadius: 4, padding: 3 },
  switch: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' }, selectedSwitch: { backgroundColor: colors.surface, borderRadius: 3 },
});
