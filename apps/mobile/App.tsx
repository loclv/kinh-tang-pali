import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Image, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import {
  isTrustedPageUrl, normalizePageUrl, trackKey, WEBSITE_URL,
  type NativeTrack, type PageInfo, type ReadingPosition,
} from '../../src/lib/native/protocol';
import { openProgressStore, type Bookmark, type ProgressStore, type SavedListening, type SavedReading } from './src/storage';
import { resolveReadingAppLink } from './src/app-links';
import { usePlayback } from './src/usePlayback';
import { audioCollectionFor, cachedAudioPlaylist, currentAudioPlaylist, currentAudioTrack } from './src/current-audio';
import { NativeReaderScreen, type NativeReaderHandle } from './src/NativeReaderScreen';
import { useOfflineTextDatabase } from './src/offline-text-database';
import { ListeningSaveNotice, MiniPlayer, PlayerSheet } from './src/PlayerSheet';
import { NavigationRequests } from './src/navigation-requests';
import { Button, clock, dateLabel, EmptyState, Icon, IconButton, InfoRow, ProgressBar, Section, ui, type IconName } from './src/ui';
import { colors } from './src/theme';
import identity from './app-identity.json';

const configuredSite = process.env.EXPO_PUBLIC_SITE_URL ?? WEBSITE_URL;
const SITE_URL = configuredSite.endsWith('/') ? configuredSite : `${configuredSite}/`;
const APP_SCHEME = process.env.EXPO_PUBLIC_APP_VARIANT === 'preview' ? 'kinhtangpali-preview' : 'kinhtangpali';
type Tab = 'home' | 'reader' | 'saved';
type Records = { readings: SavedReading[]; listenings: SavedListening[]; bookmarks: Bookmark[] };
type StorageIssue = { kind: 'history' | 'reading' | 'reader' | 'bookmark'; message: string; pageUrl?: string };
const emptyRecords: Records = { readings: [], listenings: [], bookmarks: [] };
const cleanTitle = (title: string) => title.replace(/\s*·\s*(?:Kinh Tạng Pāli Việt|Nghe Kinh Phật - Kinh Nikaya)\s*$/, '');

export default function App() {
  const [attempt, setAttempt] = useState(0);
  const opened = useMemo(() => {
    try {
      const url = new URL(SITE_URL);
      if (!['https:', 'http:'].includes(url.protocol) || (!__DEV__ && url.protocol !== 'https:')
        || url.username || url.password || url.hash || url.search) throw new Error('Địa chỉ thư viện không hợp lệ.');
      return { store: openProgressStore(), error: null };
    } catch (error) {
      return { store: null, error: error instanceof Error ? error.message : 'Không mở được dữ liệu đã lưu.' };
    }
  }, [attempt]);
  return <SafeAreaProvider><StatusBar style="dark" />
    {opened.store ? <Companion store={opened.store} /> : <SafeAreaView style={ui.page}><View style={ui.content}>
      <Icon name="folder-open-outline" size={40} /><Text style={ui.title}>Chưa mở được dữ liệu</Text>
      <Text style={ui.body}>{opened.error}</Text><Text style={ui.small}>Ứng dụng giữ nguyên tiến độ hiện có.</Text>
      <Button onPress={() => setAttempt(value => value + 1)}>Thử lại</Button>
      <Button secondary onPress={() => void Linking.openURL(WEBSITE_URL)}>Đọc trên website</Button>
    </View></SafeAreaView>}
  </SafeAreaProvider>;
}

function Companion({ store }: { store: ProgressStore }) {
  const [tab, setTab] = useState<Tab>('home');
  const [history, setHistory] = useState(false);
  const [records, setRecords] = useState<Records>(emptyRecords);
  const [storageError, setStorageError] = useState<StorageIssue | null>(null);
  const [page, setPage] = useState<PageInfo>({ url: SITE_URL, title: 'Thư viện', uid: null });
  const [incomingLink, setIncomingLink] = useState<string | null>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [playerVisible, setPlayerVisible] = useState(false);
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [resolvingAudio, setResolvingAudio] = useState(false);
  const [audioQueueNotice, setAudioQueueNotice] = useState<string | null>(null);
  const reader = useRef<NativeReaderHandle>(null);
  const audioRequest = useRef(0);
  const audioAbort = useRef<AbortController | null>(null);
  const navigation = useRef(new NavigationRequests()).current;
  const backupOperation = useRef(false);
  const sequence = useRef(0);
  const playback = usePlayback(store);
  const offlineDatabase = useOfflineTextDatabase();
  const refresh = useCallback((retry = false) => {
    try {
      setRecords({
        readings: store.listReadings().filter(item => isTrustedPageUrl(item.pageUrl, SITE_URL)),
        listenings: store.listListenings().filter(item => isTrustedPageUrl(item.track.pageUrl, SITE_URL)),
        bookmarks: store.getBookmarks().filter(item => isTrustedPageUrl(item.pageUrl, SITE_URL)),
      });
      setStorageError(previous => retry || previous?.kind === 'history' ? null : previous);
      return true;
    } catch (error) {
      setStorageError({ kind: 'history', message: error instanceof Error ? error.message : 'Không đọc được tiến độ đã lưu.' });
      return false;
    }
  }, [store]);
  useEffect(() => { refresh(); }, [refresh, tab, playback.track, playback.status.playing, playback.persistence.pendingCount]);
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
      Alert.alert('Không mở được bài', 'Liên kết này không thuộc thư viện đã chọn.'); return;
    }
    void navigation.afterCapture(() => reader.current?.capture(), () => {
      setTab('reader');
      void (async () => {
        const opened = await reader.current?.navigate(url, position);
        if (opened === false) Alert.alert('Bài chưa có trong thư viện', 'Chọn một bài trong năm bộ Nikāya đã lưu trên thiết bị.');
      })();
    });
  }, [navigation]);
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
    setPage(previous => ({ ...incoming, title: cleanTitle(incoming.title),
      uid: incoming.uid ?? (normalizePageUrl(previous.url) === normalizePageUrl(incoming.url) ? previous.uid : null) }));
    setStorageError(previous => previous?.kind === 'reader' ? null : previous);
  }, []);
  const saveReading = useCallback((position: ReadingPosition) => {
    try {
      const saved = store.saveReading(position);
      setRecords(previous => ({ ...previous, readings: [saved, ...previous.readings.filter(item => item.pageUrl !== saved.pageUrl)]
        .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 100) }));
      setStorageError(previous => previous?.kind === 'reading' && previous.pageUrl === saved.pageUrl ? null : previous);
      return true;
    } catch (error) {
      setStorageError({ kind: 'reading', pageUrl: normalizePageUrl(position.pageUrl),
        message: error instanceof Error ? error.message : 'Chưa lưu được vị trí đọc trên thiết bị.' });
      return false;
    }
  }, [store]);
  const bookmarked = Boolean(page.uid && records.bookmarks.some(item => normalizePageUrl(item.pageUrl) === normalizePageUrl(page.url)));
  const bookmark = () => {
    try {
      store.toggleBookmark(page); refresh();
      setStorageError(previous => previous?.kind === 'bookmark' ? null : previous);
    }
    catch (error) { setStorageError({ kind: 'bookmark', message: error instanceof Error ? error.message : 'Không lưu được dấu trang.' }); }
  };
  const playCurrentAudio = async (savedTrack: NativeTrack) => {
    if (backupOperation.current) return;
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
          ? 'Danh sách trực tuyến chưa tải được. Tự chuyển bài dùng metadata trong ứng dụng; cần mạng để phát MP3.'
          : 'Danh sách trực tuyến chưa tải được. Không có bài kế tiếp trong danh sách kèm ứng dụng.';
      }
      if (backupOperation.current || request !== audioRequest.current || controller.signal.aborted) return;
      playback.playTrack(resolved.track, undefined, resolved.next, resolved.previous);
      setAudioQueueNotice(queueNotice);
      setPlayerVisible(true); refresh();
      if (trackKey(resolved.track) !== trackKey(savedTrack)) {
        Alert.alert('Bản audio đã cập nhật', 'Ứng dụng mở bản mới từ website. Tiến độ của bản thu cũ vẫn nằm trong lịch sử nghe và bản sao lưu.');
      }
    } catch (error) {
      if (request === audioRequest.current) Alert.alert('Chưa mở được audio', error instanceof Error && error.name !== 'AbortError'
        ? error.message : 'Không kết nối được thư viện. Hãy kiểm tra mạng rồi thử lại.');
    } finally {
      if (request === audioRequest.current) { audioAbort.current = null; setResolvingAudio(false); }
    }
  };
  const resumeAudio = (saved: SavedListening) => { void playCurrentAudio(saved.track); };
  // A late network response must not undo an explicit action on the current
  // player. Keep native controller/lifecycle saves independent of these controls.
  const playerControls = {
    ...playback,
    queueNotice: audioQueueNotice,
    toggle: () => { cancelPendingAudio(); playback.toggle(); },
    retry: () => { cancelPendingAudio(); playback.retry(); },
    retrySaves: () => { cancelPendingAudio(); const saved = playback.retrySaves(); refresh(); return saved; },
    pause: () => { cancelPendingAudio(); playback.pause(); },
    stop: () => { cancelPendingAudio(); setAudioQueueNotice(null); const saved = playback.stop(); refresh(); return saved; },
    stopAfterCurrent: () => { cancelPendingAudio(); playback.stopAfterCurrent(); },
    seek: (seconds: number) => { cancelPendingAudio(); playback.seek(seconds); },
    skip: (seconds: number) => { cancelPendingAudio(); playback.skip(seconds); },
    nextTrack: () => { cancelPendingAudio(); return playback.nextTrack(); },
    previousTrack: () => { cancelPendingAudio(); return playback.previousTrack(); },
    setRate: (rate: number) => { cancelPendingAudio(); playback.setRate(rate); },
    setAutoNext: (enabled: boolean) => playback.setAutoNext(enabled),
    flush: () => { cancelPendingAudio(); return playback.flush(); },
  };
  const exportProgress = async () => {
    if (backupOperation.current) return;
    backupOperation.current = true;
    cancelPendingAudio();
    setBackupBusy(true);
    try {
      if (!playback.flush()) throw new Error('Vẫn còn vị trí nghe chưa lưu. Hãy thử lưu lại trước khi xuất bản sao.');
      await reader.current?.capture();
      if (!await Sharing.isAvailableAsync()) throw new Error('Thiết bị chưa hỗ trợ chia sẻ tệp.');
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const file = new File(Paths.cache, `kinh-tang-pali-progress-${timestamp}-${++sequence.current}.json`);
      file.create();
      if (!playback.flush()) throw new Error('Vẫn còn vị trí nghe chưa lưu. Hãy thử lưu lại trước khi xuất bản sao.');
      await file.write(JSON.stringify(store.exportSnapshot(), null, 2));
      await Sharing.shareAsync(file.uri, { mimeType: 'application/json', UTI: 'public.json', dialogTitle: 'Lưu bản sao tiến độ' });
    } catch (error) { Alert.alert('Chưa tạo được bản sao', error instanceof Error ? error.message : 'Vui lòng thử lại.'); }
    finally {
      // A share chooser returning does not prove the receiving app has read the
      // content URI. Leave this unique export in private cache for OS cleanup.
      backupOperation.current = false; setBackupBusy(false);
    }
  };
  const importProgress = async () => {
    if (backupOperation.current) return;
    backupOperation.current = true;
    navigation.invalidate();
    cancelPendingAudio();
    setBackupBusy(true);
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'text/plain'], copyToCacheDirectory: true, multiple: false });
      if (picked.canceled) return;
      const file = new File(picked.assets[0].uri);
      if (file.size > 20 * 1024 * 1024) throw new Error('Tệp sao lưu quá lớn (tối đa 20 MB).');
      const snapshot: unknown = JSON.parse(await file.text());
      if (!playback.stop()) throw new Error('Đã dừng audio nhưng vẫn còn vị trí nghe chưa lưu. Hãy thử lưu lại rồi nhập bản sao; dữ liệu hiện tại chưa bị thay đổi.');
      await reader.current?.capture();
      // Invalidate immediately, not merely on React's next render, so queued
      // callbacks cannot write old positions over the imported records.
      reader.current?.suspend();
      navigation.invalidate();
      setCanGoBack(false); setPlayerVisible(false); setTab('home');
      setPage({ url: SITE_URL, title: 'Thư viện', uid: null });
      const imported = store.importSnapshot(snapshot, SITE_URL);
      refresh(true);
      Alert.alert('Đã khôi phục tiến độ', `${imported.readings} vị trí đọc, ${imported.listenings} vị trí nghe và ${imported.bookmarks} dấu trang được thêm hoặc cập nhật. Dữ liệu mới hơn trên thiết bị được giữ nguyên.`);
    } catch (error) { Alert.alert('Không nhập được bản sao', error instanceof Error ? error.message : 'Tệp không hợp lệ. Dữ liệu hiện tại được giữ nguyên.'); }
    finally { backupOperation.current = false; setBackupBusy(false); }
  };
  // Show the most recent recording for each variant, while backups retain all
  // source-specific positions for recoverability after editorial updates.
  const listenings = records.listenings.filter((item, index, all) => all.findIndex(other => other.track.uid === item.track.uid && other.track.version.id === item.track.version.id) === index);
  return <SafeAreaView style={ui.page} edges={['top', 'left', 'right', 'bottom']}>
    <View style={styles.header}>
      {tab === 'reader' ? <>
        <IconButton icon="arrow-back-outline" label="Quay lại" onPress={back} />
        <Text accessibilityRole="header" numberOfLines={1} style={styles.headerTitle}>{page.title}</Text>
        {page.uid && <IconButton icon={bookmarked ? 'bookmark' : 'bookmark-outline'} label={bookmarked ? 'Bỏ dấu trang' : 'Đánh dấu bài'} selected={bookmarked} onPress={bookmark} />}
        {page.uid && <IconButton icon="open-outline" label="Mở trang này trong trình duyệt" onPress={() => void Linking.openURL(page.url)} />}
      </> : <>
        <Image source={require('./assets/icon.png')} style={styles.brand} accessibilityIgnoresInvertColors />
        <Text style={styles.headerTitle}>Kinh Tạng Pāli</Text>
        <IconButton icon="settings-outline" label="Cài đặt và sao lưu" onPress={() => { navigation.invalidate(); cancelPendingAudio(); playback.flush(); refresh(); setSettingsVisible(true); }} />
      </>}
    </View>
    {storageError && <View style={ui.warning}><Text accessibilityRole="alert" style={ui.warningText}>{storageError.message}</Text>
      <Button secondary onPress={() => {
        const issue = storageError;
        refresh(true);
        if (issue.kind === 'reader') reader.current?.reload();
        else if (issue.kind === 'reading') void reader.current?.capture();
      }}>Thử lại</Button>
    </View>}
    <ListeningSaveNotice playback={playerControls} />
    {resolvingAudio && <View style={styles.resolving}><ActivityIndicator color={colors.accent} /><Text style={[ui.small, ui.grow]}>Đang kiểm tra bản audio mới nhất…</Text>
      <IconButton icon="close-outline" label="Hủy mở audio" onPress={cancelPendingAudio} />
    </View>}
    <View style={styles.body}>
      <View style={[StyleSheet.absoluteFill, tab !== 'reader' && styles.hidden]} pointerEvents={tab === 'reader' ? 'auto' : 'none'} accessibilityElementsHidden={tab !== 'reader'} importantForAccessibility={tab === 'reader' ? 'auto' : 'no-hide-descendants'}>
        <NativeReaderScreen ref={reader} active={tab === 'reader' && !playerVisible && !settingsVisible && !backupBusy}
          database={offlineDatabase} siteUrl={SITE_URL} getReading={url => store.getReading(url)} onPage={onPage}
          onReading={saveReading} onNavigation={setCanGoBack}
          onError={message => setStorageError({ kind: 'reader', message })} onAudio={track => {
            if (backupOperation.current) return;
            void playCurrentAudio(track);
          }} />
      </View>
      {tab === 'home' && <ScrollView style={ui.page} contentContainerStyle={ui.content}>
        <Text accessibilityRole="header" style={ui.title}>Tiếp tục</Text>
        <View style={styles.availability}>
          <InfoRow icon="cloud-offline-outline">{offlineDatabase.database.manifest.documentCount.toLocaleString('vi-VN')} bài · ngoại tuyến</InfoRow>
          <InfoRow icon="headset-outline">Audio · cần mạng</InfoRow>
        </View>
        <Button icon="book-outline" accessibilityLabel="Mở thư viện" onPress={() => selectTab('reader')}>Chọn bài</Button>
        {records.readings.length > 0 && <Section title="Đang đọc">{records.readings.slice(0, 4).map(item => <ReadingCard key={item.pageUrl} item={item} onPress={() => openPage(item.pageUrl)} />)}</Section>}
        {listenings.length > 0 && <Section title="Đang nghe">{listenings.slice(0, 3).map(item => <ListeningCard key={trackKey(item.track)} item={item} onPress={() => void resumeAudio(item)} />)}</Section>}
        {!records.readings.length && !listenings.length && <EmptyState icon="bookmark-outline" title="Chưa có tiến độ">Chọn bài để bắt đầu.</EmptyState>}
        {(records.readings.length > 4 || listenings.length > 3) && <Button secondary icon="time-outline" accessibilityLabel="Xem lịch sử gần đây" onPress={() => { setHistory(true); selectTab('saved'); }}>Lịch sử</Button>}
        <View style={styles.note}><Icon name="phone-portrait-outline" size={19} /><Text style={[ui.small, ui.grow]}>Tiến độ lưu trên máy · Sao lưu trong Cài đặt</Text></View>
      </ScrollView>}
      {tab === 'saved' && <ScrollView style={ui.page} contentContainerStyle={ui.content}>
        <Text accessibilityRole="header" style={ui.title}>Đã lưu</Text>
        <View style={styles.switcher}>{[{ value: false, title: 'Dấu trang', icon: 'bookmark-outline' as const }, { value: true, title: 'Gần đây', icon: 'time-outline' as const }].map(item => <Pressable key={item.title} accessibilityRole="tab" accessibilityLabel={item.title} accessibilityState={{ selected: history === item.value }}
          onPress={() => setHistory(item.value)} style={[styles.switch, history === item.value && styles.selectedSwitch]}><Icon name={item.icon} size={18} color={history === item.value ? colors.accent : colors.muted} /><Text style={[ui.body, history === item.value && { color: colors.accent, fontWeight: '600' }]}>{item.title}</Text></Pressable>)}</View>
        {!history && (records.bookmarks.length ? records.bookmarks.map(item => <View key={item.pageUrl} style={[ui.card, ui.row]}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Mở ${item.title}`} onPress={() => openPage(item.pageUrl, item.position)} style={[ui.grow, { gap: 6 }]}>
            {item.uid && <Text style={ui.eyebrow}>{item.uid.toUpperCase()}</Text>}<Text style={ui.cardTitle}>{item.title}</Text>
          </Pressable>
          <IconButton icon="bookmark" label={`Bỏ dấu trang ${item.title}`} onPress={() => { try {
            store.toggleBookmark({ url: item.pageUrl, title: item.title, uid: item.uid }); refresh();
            setStorageError(previous => previous?.kind === 'bookmark' ? null : previous);
          } catch { setStorageError({ kind: 'bookmark', message: 'Không thay đổi được dấu trang.' }); } }} />
        </View>) : <EmptyState icon="bookmark-outline" title="Chưa có dấu trang">Chạm dấu trang khi đọc một bài.</EmptyState>)}
        {history && <>
          <Section title="Bài đọc gần đây">{records.readings.length ? records.readings.map(item => <ReadingCard key={item.pageUrl} item={item} onPress={() => openPage(item.pageUrl)} />) : <EmptyState icon="book-outline" title="Chưa có bài đọc">Bài gần đây sẽ hiện ở đây.</EmptyState>}</Section>
          <Section title="Audio gần đây">{listenings.length ? listenings.map(item => <ListeningCard key={trackKey(item.track)} item={item} onPress={() => void resumeAudio(item)} />) : <EmptyState icon="headset-outline" title="Chưa có audio">Bài nghe gần đây sẽ hiện ở đây.</EmptyState>}</Section>
        </>}
      </ScrollView>}
    </View>
    <MiniPlayer playback={playerControls} onOpen={() => { cancelPendingAudio(); setPlayerVisible(true); }} />
    {!page.uid && <View style={styles.tabs} accessibilityRole="tablist">
      {([{ id: 'home', label: 'Tiếp tục', icon: 'time-outline' }, { id: 'reader', label: 'Thư viện', icon: 'book-outline' }, { id: 'saved', label: 'Đã lưu', icon: 'bookmark-outline' }] as { id: Tab; label: string; icon: IconName }[]).map(item => <Pressable key={item.id}
        accessibilityRole="tab" accessibilityState={{ selected: tab === item.id }} onPress={() => selectTab(item.id)} style={styles.tab}>
        <Icon name={item.icon} color={tab === item.id ? colors.accent : colors.muted} /><Text style={[styles.tabLabel, tab === item.id && styles.selectedLabel]}>{item.label}</Text>
      </Pressable>)}
    </View>}
    <PlayerSheet visible={playerVisible} onClose={() => { cancelPendingAudio(); setPlayerVisible(false); }} playback={playerControls} onRead={openPage} onInteraction={cancelPendingAudio} />
    <Modal visible={settingsVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setSettingsVisible(false)}>
      <SafeAreaView style={ui.page}><View style={styles.header}><Text style={styles.headerTitle}>Cài đặt &amp; sao lưu</Text><IconButton icon="close-outline" label="Đóng cài đặt" onPress={() => setSettingsVisible(false)} /></View>
        <ScrollView contentContainerStyle={ui.content}>
          <ListeningSaveNotice playback={playerControls} />
          <Section title="Sao lưu">
            <InfoRow icon="documents-outline">Vị trí đọc, nghe và dấu trang</InfoRow>
            <View style={styles.backupActions}>
              <Button icon="share-outline" accessibilityLabel="Xuất bản sao lưu" onPress={() => void exportProgress()} disabled={backupBusy}>Xuất</Button>
              <Button secondary icon="document-outline" accessibilityLabel="Nhập bản sao lưu" onPress={() => void importProgress()} disabled={backupBusy}>Nhập</Button>
            </View>
            {backupBusy && <ActivityIndicator color={colors.accent} />}
            <InfoRow icon="git-merge-outline">Nhập gộp, giữ tiến độ mới hơn.</InfoRow>
            <InfoRow icon="alert-circle-outline">Nhập sẽ dừng audio và đóng bài đang mở.</InfoRow>
          </Section>
          <Section title="Ngoại tuyến">
            <InfoRow icon="cloud-offline-outline">{offlineDatabase.database.manifest.documentCount.toLocaleString('vi-VN')} bài · {offlineDatabase.database.manifest.segmentCount.toLocaleString('vi-VN')} đoạn</InfoRow>
            <InfoRow icon="search-outline">Tìm kiếm toàn văn trên máy.</InfoRow>
            <InfoRow icon="headset-outline">Audio cần Internet.</InfoRow>
          </Section>
          <Section title="Nội dung &amp; riêng tư">
            <InfoRow icon="book-outline">Pāli, English và Việt 2026 có sẵn trên máy.</InfoRow>
            <InfoRow icon="globe-outline">Việt hiện hành chỉ đọc trên website. Quyền đóng gói chưa xác nhận.</InfoRow>
            <InfoRow icon="phone-portrait-outline">Tiến độ lưu trên máy; không đồng bộ.</InfoRow>
            <Button secondary icon="open-outline" accessibilityLabel="Mở nguồn và giấy phép trên website" onPress={() => { setSettingsVisible(false); void Linking.openURL(new URL('credits/', SITE_URL).href); }}>Nguồn</Button>
          </Section>
          <Text style={ui.small}>Kinh Tạng Pāli · {identity.version}</Text>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  </SafeAreaView>;
}

function ReadingCard({ item, onPress }: { item: SavedReading; onPress(): void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`Đọc tiếp ${item.title}`} onPress={onPress} style={({ pressed }) => [ui.card, pressed && ui.pressed]}>
    <View style={ui.row}><Text style={[ui.eyebrow, ui.grow]}>{item.uid?.toUpperCase() ?? 'ĐỌC LIÊN TỤC'}</Text><Text style={ui.small}>{dateLabel(item.updatedAt)}</Text></View>
    <Text style={ui.cardTitle}>{cleanTitle(item.title)}</Text><ProgressBar value={item.scrollRatio} />
    <View style={ui.row}><Text style={[ui.small, ui.grow]}>{item.segmentId ? `Đoạn ${item.segmentId}` : `Vị trí ${Math.round(item.scrollRatio * 100)}%`}</Text><Icon name="arrow-forward-outline" size={18} /></View>
  </Pressable>;
}
function ListeningCard({ item, onPress }: { item: SavedListening; onPress(): void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`Nghe tiếp ${item.track.title}, ${item.track.version.label}`} onPress={onPress} style={({ pressed }) => [ui.card, pressed && ui.pressed]}>
    <View style={ui.row}><Icon name="headset-outline" size={18} /><Text style={[ui.eyebrow, ui.grow]}>{item.track.uid.toUpperCase()}</Text><Text style={ui.small}>{dateLabel(item.updatedAt)}</Text></View>
    <Text style={ui.cardTitle}>{item.track.title}</Text><Text style={ui.small}>{item.track.version.label}</Text>
    <ProgressBar value={item.position / item.duration} /><Text style={ui.small}>{item.completed ? 'Đã nghe hết · Nghe lại' : `${clock(item.position)} / ${clock(item.duration)}`}</Text>
  </Pressable>;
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
  backupActions: { flexDirection: 'row', gap: 8 },
  switcher: { flexDirection: 'row', backgroundColor: colors.soft, borderRadius: 4, padding: 3 },
  switch: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' }, selectedSwitch: { backgroundColor: colors.surface, borderRadius: 3 },
});
