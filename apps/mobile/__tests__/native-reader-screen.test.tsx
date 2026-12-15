import React from 'react';
import { Pressable, Text } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { LanguageProvider, useLanguage } from '../src/LanguageProvider';
import { NativeReaderScreen, type NativeReaderHandle } from '../src/NativeReaderScreen';
import { OfflineTextDatabase } from '../src/offline-text-database';
import { localizeAudioVersionMetadata, translate } from '../src/localization';

function LanguageSwitch({ language }: { language: 'en' | 'vi' }) {
  const { changeLanguage } = useLanguage();
  return <Pressable accessibilityRole="button" accessibilityLabel={`Switch to ${language}`} onPress={() => changeLanguage(language)}>
    <Text>{language}</Text>
  </Pressable>;
}

test('English library rows and offline reading show the bundled English title and passage', async () => {
  const database = new OfflineTextDatabase();
  const callbacks = {
    getReading: jest.fn(() => null),
    onPage: jest.fn(),
    onReading: jest.fn(() => true),
    onNavigation: jest.fn(),
    onAudio: jest.fn(),
    onShare: jest.fn(),
    onError: jest.fn(),
  };
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/" {...callbacks} />
    </LanguageProvider>,
  );

  const englishSutta = await view.findByText('The Root of All Things');
  expect(englishSutta).toBeTruthy();
  expect(view.getAllByText('English').length).toBeGreaterThan(0);
  expect(view.getByRole('tab', { name: 'Middle Discourses' }).props.accessibilityState.selected).toBe(true);

  const share = view.getByRole('button', { name: translate('en', 'share.suttaFor', { title: 'The Root of All Things' }) });
  await fireEvent.press(share);
  expect(callbacks.onShare).toHaveBeenCalledWith(
    'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/', 'The Root of All Things',
  );

  const open = view.getByRole('button', { name: /MN1 The Root of All Things/i });
  await fireEvent.press(open);
  expect(await view.findByText(/So I have heard/i)).toBeTruthy();
  expect(view.getByRole('tab', { name: 'English' }).props.accessibilityState.selected).toBe(true);
  expect(callbacks.onPage).toHaveBeenCalledWith(expect.objectContaining({
    uid: 'mn1',
    title: 'The Root of All Things',
  }));
});

test('switching the library to English replaces Vietnamese sutta titles with English titles', async () => {
  const database = new OfflineTextDatabase();
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'vi', setAppLanguage: () => {} } as never}>
      <>
        <LanguageSwitch language="en" />
        <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/"
          getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={() => {}} onAudio={() => {}} onError={() => {}} />
      </>
    </LanguageProvider>,
  );

  expect(await view.findByText('Kinh Pháp Môn Căn Bản')).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: 'Switch to en' }));
  expect(await view.findByText('The Root of All Things')).toBeTruthy();
  expect(view.queryByText('Kinh Pháp Môn Căn Bản')).toBeNull();
  await view.unmount();
});

test('saved-position read errors are reported after the page change callback', async () => {
  const database = new OfflineTextDatabase();
  const events: string[] = [];
  const baseUrl = 'https://streamentry.github.io/kinh-tang-pali/';
  const getReading = jest.fn(() => { throw new Error('Saved progress read failed.'); });
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl={baseUrl}
        getReading={getReading} onPage={page => events.push(`page:${page.uid ?? 'library'}`)}
        onReading={() => true} onNavigation={() => {}} onAudio={() => {}}
        onError={message => events.push(`error:${message}`)} />
    </LanguageProvider>,
  );
  await fireEvent.press(view.getByRole('button', { name: /MN1 The Root of All Things/i }));
  await waitFor(() => expect(events).toContain('error:Saved progress read failed.'));
  expect(events.indexOf('page:mn1')).toBeGreaterThanOrEqual(0);
  expect(events.indexOf('page:mn1')).toBeLessThan(events.indexOf('error:Saved progress read failed.'));
  expect(getReading).toHaveBeenCalledWith(`${baseUrl}sutta/mn/mn1/`);
  await view.unmount();
});

test('library search spans the bundled canon, clear restores collection tabs, and collection selection filters rows', async () => {
  const database = new OfflineTextDatabase();
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/"
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  const search = view.getByLabelText(translate('en', 'library.searchAccessibility'));
  await fireEvent.changeText(search, 'zzzz-no-matching-sutta');
  expect(await view.findByText(translate('en', 'library.noResults'))).toBeTruthy();

  await fireEvent.press(view.getByRole('button', { name: translate('en', 'library.clearSearch') }));
  expect(await view.findByText('The Root of All Things')).toBeTruthy();
  await fireEvent.press(view.getByRole('tab', { name: 'Long Discourses' }));
  const catalog = await database.getCatalog();
  const firstLong = catalog.collections.find(item => item.code === 'dn')!.documents[0];
  const title = firstLong.titleEnglish ?? firstLong.titlePali ?? firstLong.uid.toUpperCase();
  expect(await view.findByText(title)).toBeTruthy();
  expect(view.getByRole('tab', { name: 'Long Discourses' }).props.accessibilityState.selected).toBe(true);
});

test('reader switches between English, Pāli, and Vietnamese passages while the UI remains English', async () => {
  const database = new OfflineTextDatabase();
  const document = await database.getDocument('mn', 'mn1');
  const segment = document.segments.find(item => item.en?.trim() && item.pali?.trim() && item.vi?.trim())!;
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/"
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await fireEvent.press(view.getByRole('button', { name: /MN1 The Root of All Things/i }));
  expect(await view.findByText(segment.en!.trim())).toBeTruthy();

  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'layer.pali') }));
  expect(view.getByText(segment.pali!.trim())).toBeTruthy();
  expect(view.getByRole('tab', { name: translate('en', 'layer.pali') }).props.accessibilityState.selected).toBe(true);

  await fireEvent.press(view.getByRole('tab', { name: translate('en', 'layer.vietnamese2026') }));
  expect(view.getByText(segment.vi!.trim())).toBeTruthy();
  expect(view.getByRole('button', { name: translate('en', 'reader.sizeUp') })).toBeTruthy();
  expect(view.getByText(translate('en', 'reader.openAudio'))).toBeTruthy();
});

test('switching language inside an open sutta changes the default layer and saves the visible position', async () => {
  const database = new OfflineTextDatabase();
  const document = await database.getDocument('mn', 'mn1');
  const segment = document.segments.find(item => item.id === 'mn1:1.2')!;
  const reader = React.createRef<NativeReaderHandle>();
  const onReading = jest.fn(() => true);
  const onPage = jest.fn();
  const baseUrl = 'https://streamentry.github.io/kinh-tang-pali/';
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'vi', setAppLanguage: () => {} } as never}>
      <>
        <LanguageSwitch language="en" />
        <NativeReaderScreen ref={reader} active database={{ status: 'ready', database }} siteUrl={baseUrl}
          getReading={() => null} onPage={onPage} onReading={onReading} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
      </>
    </LanguageProvider>,
  );
  await fireEvent.press(view.getByRole('button', { name: /MN1 Kinh Pháp Môn Căn Bản/i }));
  expect(view.getByRole('tab', { name: translate('vi', 'layer.vietnamese2026') }).props.accessibilityState.selected).toBe(true);

  await fireEvent.press(view.getByRole('button', { name: 'Switch to en' }));
  await waitFor(() => expect(view.getByRole('tab', { name: translate('en', 'layer.english') }).props.accessibilityState.selected).toBe(true));
  expect(await view.findByText(segment.en!.trim())).toBeTruthy();
  expect(onPage).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'The Root of All Things' }));

  const list = view.getByTestId('native-reader-segments');
  await act(async () => {
    list.props.onScroll({ nativeEvent: {
      contentOffset: { y: 100 }, contentSize: { height: 1_100 }, layoutMeasurement: { height: 600 },
    } });
    list.props.onViewableItemsChanged({ viewableItems: [{ item: segment, isViewable: true }] });
  });
  await waitFor(() => expect(onReading).toHaveBeenLastCalledWith(expect.objectContaining({
    title: 'The Root of All Things', column: 'english', segmentId: segment.id, scrollRatio: 0.2,
  })), { timeout: 1_500 });
  await view.unmount();
});

test('invalid sutta links are recoverable and reload retries the current offline document', async () => {
  const database = new OfflineTextDatabase();
  const getDocument = jest.spyOn(database, 'getDocument');
  const reader = React.createRef<NativeReaderHandle>();
  const baseUrl = 'https://streamentry.github.io/kinh-tang-pali/';
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen ref={reader} active database={{ status: 'ready', database }} siteUrl={baseUrl}
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await act(async () => {
    expect(await reader.current!.navigate('https://example.org/sutta/mn/mn1/')).toBe(false);
  });
  expect(await view.findByText(translate('en', 'reader.couldNotOpen'))).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'common.close') }));

  await act(async () => { expect(await reader.current!.navigate(`${baseUrl}sutta/mn/mn1/`)).toBe(true); });
  await waitFor(() => expect(getDocument).toHaveBeenCalledTimes(1));
  await act(async () => { reader.current!.reload(); });
  await waitFor(() => expect(getDocument).toHaveBeenCalledTimes(2));
  expect(await view.findByText(/So I have heard/i)).toBeTruthy();
  await view.unmount();
});

test('audio sheet uses bundled track metadata, expands version details, and starts the selected version', async () => {
  const database = new OfflineTextDatabase();
  const audio = await database.getAudioPlaylist('mn');
  const track = audio.find(item => item.uid === 'mn1');
  expect(track?.versions.length).toBeGreaterThan(0);
  const callbacks = { onAudio: jest.fn(), onShare: jest.fn(), onPage: jest.fn(), onError: jest.fn(), onNavigation: jest.fn() };
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/"
        getReading={() => null} onReading={() => true} {...callbacks} />
    </LanguageProvider>,
  );
  await fireEvent.press(view.getByRole('button', { name: /MN1 The Root of All Things/i }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'reader.openAudio') }));
  expect(await view.findByText(translate('en', 'reader.audioListTitle'))).toBeTruthy();
  const version = track!.versions[0];
  const audioVersion = localizeAudioVersionMetadata('en', version);
  expect(view.getByRole('button', { name: translate('en', 'reader.playVersion', { version: audioVersion.label }) })).toBeTruthy();
  expect(view.queryByText('Kinh văn Việt 2026')).toBeNull();
  await fireEvent.press(view.getByRole('button', {
    name: translate('en', 'share.audioFor', { title: `The Root of All Things · ${audioVersion.label}` }),
  }));
  expect(callbacks.onShare).toHaveBeenCalledWith(
    'https://streamentry.github.io/kinh-tang-pali/sutta/mn/mn1/', 'The Root of All Things', audioVersion.label,
  );
  await fireEvent.press(view.getByRole('button', {
    name: translate('en', 'reader.showAudioInfo', { version: audioVersion.label }),
  }));
  expect(view.getByText(audioVersion.description)).toBeTruthy();
  await fireEvent.press(view.getByRole('button', {
    name: translate('en', 'reader.playVersion', { version: audioVersion.label }),
  }));
  expect(callbacks.onAudio).toHaveBeenCalledWith(expect.objectContaining({ uid: 'mn1', version }));
});

test('English marks a Pāli-only sutta as unavailable instead of showing Vietnamese as English', async () => {
  const database = new OfflineTextDatabase();
  const catalog = await database.getCatalog();
  const item = catalog.collections.flatMap(collection => collection.documents).find(candidate => !candidate.hasEnglishText)!;
  expect(item).toBeTruthy();
  const document = await database.getDocument(item.collection, item.uid);
  const missingEnglish = document.segments.find(segment => !segment.en?.trim());
  expect(missingEnglish).toBeTruthy();
  const absenceKey = missingEnglish!.absence.en === 'not-published-upstream' ? 'reader.noEnglishEdition' : 'reader.noEnglishPassage';
  const reader = React.createRef<NativeReaderHandle>();
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen ref={reader} active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/"
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await act(async () => {
    expect(await reader.current!.navigate(`https://streamentry.github.io/kinh-tang-pali/sutta/${item.collection}/${item.uid}/`)).toBe(true);
  });
  expect(await view.findByText(translate('en', 'library.paliOnly'))).toBeTruthy();
  expect(view.getAllByText(translate('en', absenceKey)).length).toBeGreaterThan(0);
});

test('failed offline document load shows a recoverable error and disables reader navigation', async () => {
  const database = new OfflineTextDatabase();
  jest.spyOn(database, 'getDocument').mockRejectedValue(new Error('Offline document is corrupt.'));
  const callbacks = { onPage: jest.fn(), onNavigation: jest.fn(), onError: jest.fn(), onAudio: jest.fn() };
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/"
        getReading={() => null} onReading={() => true} {...callbacks} />
    </LanguageProvider>,
  );
  await fireEvent.press(view.getByRole('button', { name: /MN1 The Root of All Things/i }));
  expect(await view.findByText('Offline document is corrupt.')).toBeTruthy();
  expect(view.getByText(translate('en', 'reader.couldNotOpen'))).toBeTruthy();
  expect(callbacks.onNavigation).toHaveBeenLastCalledWith(false);
});

test('missing website audio reports the online-only state without breaking the reader', async () => {
  const database = new OfflineTextDatabase();
  jest.spyOn(database, 'getAudioPlaylist').mockResolvedValue([]);
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/"
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await fireEvent.press(view.getByRole('button', { name: /MN1 The Root of All Things/i }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'reader.openAudio') }));
  expect(await view.findByText(translate('en', 'reader.audioNotOnWebsite'))).toBeTruthy();
  expect(view.getByText(/So I have heard/)).toBeTruthy();
});

test('audio metadata failures remain visible and can be dismissed from the reader', async () => {
  const database = new OfflineTextDatabase();
  jest.spyOn(database, 'getAudioPlaylist').mockRejectedValue(new Error('Audio metadata unavailable'));
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/"
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await fireEvent.press(view.getByRole('button', { name: /MN1 The Root of All Things/i }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'reader.openAudio') }));
  expect(await view.findByRole('alert')).toHaveTextContent('Audio metadata unavailable');
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'common.close') }));
  expect(view.queryByRole('alert')).toBeNull();
  expect(view.getByText(/So I have heard/i)).toBeTruthy();
  await view.unmount();
});

test('audio load failure after opening choices can be dismissed without leaving the sutta', async () => {
  const database = new OfflineTextDatabase();
  const playlist = await database.getAudioPlaylist('mn');
  jest.spyOn(database, 'getAudioPlaylist')
    .mockResolvedValueOnce(playlist)
    .mockRejectedValueOnce(new Error('Audio metadata changed'));
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/"
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await fireEvent.press(view.getByRole('button', { name: /MN1 The Root of All Things/i }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'reader.openAudio') }));
  const version = playlist.find(item => item.uid === 'mn1')!.versions[0];
  const audioVersion = localizeAudioVersionMetadata('en', version);
  await fireEvent.press(await view.findByRole('button', {
    name: translate('en', 'reader.playVersion', { version: audioVersion.label }),
  }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'reader.closeAudioList') }));
  expect(await view.findByRole('alert')).toHaveTextContent('Audio metadata changed');
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'common.close') }));
  expect(view.getByText(/So I have heard/i)).toBeTruthy();
  await view.unmount();
});

test('search database failure gives a readable error instead of an empty result list', async () => {
  const database = new OfflineTextDatabase();
  jest.spyOn(database, 'search').mockRejectedValue(new Error('Search index damaged.'));
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/"
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await fireEvent.changeText(view.getByLabelText(translate('en', 'library.searchAccessibility')), 'dhamma');
  expect(await view.findByText('Search index damaged.')).toBeTruthy();
  expect(view.getByText(translate('en', 'reader.couldNotOpen'))).toBeTruthy();
});

test('failed reading-position writes are retried by the next capture', async () => {
  const database = new OfflineTextDatabase();
  const reader = React.createRef<NativeReaderHandle>();
  const onReading = jest.fn().mockReturnValueOnce(false).mockReturnValue(true);
  const baseUrl = 'https://streamentry.github.io/kinh-tang-pali/';
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen ref={reader} active database={{ status: 'ready', database }} siteUrl={baseUrl}
        getReading={() => null} onPage={jest.fn()} onReading={onReading} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await act(async () => { expect(await reader.current!.navigate(`${baseUrl}sutta/mn/mn1/`)).toBe(true); });
  let first = true;
  let second = false;
  await act(async () => { first = await reader.current!.capture(); });
  await act(async () => { second = await reader.current!.capture(); });
  expect(first).toBe(false);
  expect(second).toBe(true);
  expect(onReading).toHaveBeenCalledTimes(2);
  await view.unmount();
});

test('failed reading positions survive leaving the document and can be retried from another tab', async () => {
  const database = new OfflineTextDatabase();
  const reader = React.createRef<NativeReaderHandle>();
  const onReading = jest.fn().mockReturnValueOnce(false).mockReturnValueOnce(false).mockReturnValueOnce(true);
  const baseUrl = 'https://streamentry.github.io/kinh-tang-pali/';
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen ref={reader} active database={{ status: 'ready', database }} siteUrl={baseUrl}
        getReading={() => null} onPage={jest.fn()} onReading={onReading} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await act(async () => { await reader.current!.navigate(`${baseUrl}sutta/mn/mn1/`); });
  await act(async () => { expect(await reader.current!.capture()).toBe(false); });
  await act(async () => { reader.current!.goBack(); });
  expect(onReading).toHaveBeenCalledTimes(2);
  await act(async () => { expect(await reader.current!.capture()).toBe(true); });
  expect(onReading).toHaveBeenCalledTimes(3);
  await view.unmount();
});

test('Vietnamese reader handles unknown status, source details, summary, notes, and each missing-text label', async () => {
  const item = {
    id: 1, collection: 'mn', uid: 'mn1', order: 1, title: 'Bài Việt', titlePali: 'Pāli title',
    status: 'future-status', segmentCount: 2, hasProjectData: true, hasEnglishText: true, audioAvailable: false,
  };
  const catalog = { schemaVersion: 1, sourceCommit: 'test', documentCount: 1, segmentCount: 2,
    collections: [{ code: 'mn', titleVi: 'Kinh Trung Bộ', titlePali: 'Majjhima', documents: [item] },
      { code: 'dn', titleVi: 'DN', titlePali: 'Dīgha', documents: [] },
      { code: 'sn', titleVi: 'SN', titlePali: 'Saṁyutta', documents: [] },
      { code: 'an', titleVi: 'AN', titlePali: 'Aṅguttara', documents: [] },
      { code: 'kn', titleVi: 'KN', titlePali: 'Khuddaka', documents: [] }] };
  const document = {
    uid: 'mn1', collection: 'mn', viTitle: 'Bài Việt', paliTitle: 'Pāli title',
    status: 'future-status', summary: 'Tóm tắt kinh.', offlineExcludedLayers: undefined,
    layers: [
      { id: 'pali', title: 'Pāli', standing: 'authority', language: 'pi', role: 'authority', reason: 'root', withText: 1, total: 2, sourceLayers: ['pali'], credit: 'Pāli source', note: 'Pāli authority' },
      { id: 'english', title: 'English', standing: 'reference', language: 'en', role: 'reference', reason: 'reference', withText: 1, total: 2, sourceLayers: ['english-sujato'], credit: 'Sujato source', note: 'Sujato note' },
      { id: 'vi', title: 'Việt 2026', standing: 'project', language: 'vi', role: 'project', reason: 'project', withText: 1, total: 2, sourceLayers: ['vietnamese-project'], credit: 'Project source', note: 'Project note' },
      { id: 'viCurrent', title: 'Việt hiện hành', standing: 'reference', language: 'vi', role: 'reference', reason: 'reference', withText: 1, total: 2, sourceLayers: ['vietnamese-current'], credit: 'Current source', note: 'Current note' },
    ],
    segments: [
      { id: 'mn1:1.1', absence: { pali: 'not-started', en: 'not-published-upstream', vi: 'not-started', viCurrent: 'not-published-upstream' } },
      { id: 'mn1:1.2', pali: 'Pāli line', en: 'English line', enFrom: 'english-project', vi: 'Việt line', viCurrent: 'Current line', commentVi: 'A short note.', absence: { pali: 'none', en: 'none', vi: 'none', viCurrent: 'none' } },
    ],
  };
  const database = {
    getCatalog: jest.fn(async () => catalog),
    getDocument: jest.fn(async () => document),
    getAudioPlaylist: jest.fn(async () => []),
    search: jest.fn(async () => []),
  } as never;
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'vi', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/"
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  expect(await view.findByText(translate('vi', 'library.statusUnknown'))).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: /MN1 Bài Việt/i }));
  expect(await view.findByText(translate('vi', 'library.statusUnknown'))).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('vi', 'layer.showSummary') }));
  expect(view.getByText('Tóm tắt kinh.')).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('vi', 'layer.showSource', { title: 'Việt 2026' }) }));
  expect(view.getByText('Project note')).toBeTruthy();

  await fireEvent.press(view.getByRole('tab', { name: translate('vi', 'layer.pali') }));
  expect(view.getByText(translate('vi', 'reader.noPali'))).toBeTruthy();
  await fireEvent.press(view.getByRole('tab', { name: translate('vi', 'layer.english') }));
  expect(view.getByText(translate('vi', 'reader.noEnglishEdition'))).toBeTruthy();
  expect(view.getByText('English line')).toBeTruthy();
  expect(view.getByText(translate('vi', 'reader.projectFill'))).toBeTruthy();
  await fireEvent.press(view.getByRole('tab', { name: translate('vi', 'layer.currentVietnamese') }));
  expect(view.getByText(translate('vi', 'reader.noCurrentVietnameseEdition'))).toBeTruthy();
  await fireEvent.press(view.getByRole('tab', { name: translate('vi', 'layer.vietnamese2026') }));
  expect(view.getByText(translate('vi', 'reader.notTranslated'))).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('vi', 'reader.openNote') }));
  expect(view.getByText('A short note.')).toBeTruthy();
});
