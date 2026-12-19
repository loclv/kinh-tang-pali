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

test('non-Error saved-position failures use the localized fallback', async () => {
  const database = new OfflineTextDatabase();
  const onError = jest.fn();
  const baseUrl = 'https://streamentry.github.io/kinh-tang-pali/';
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl={baseUrl}
        getReading={() => { throw 'storage unavailable'; }} onPage={jest.fn()} onReading={() => true}
        onNavigation={jest.fn()} onAudio={jest.fn()} onError={onError} />
    </LanguageProvider>,
  );
  await fireEvent.press(view.getByRole('button', { name: /MN1 The Root of All Things/i }));
  await waitFor(() => expect(onError).toHaveBeenCalledWith('Không đọc được vị trí đã lưu.'));
  expect(view.getByText(/So I have heard/i)).toBeTruthy();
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

test('search and document loading show progress, then resolve to the selected local sutta', async () => {
  const database = new OfflineTextDatabase();
  const document = await database.getDocument('mn', 'mn1');
  let finishSearch!: (items: never[]) => void;
  let finishDocument!: (value: typeof document) => void;
  jest.spyOn(database, 'search').mockImplementation(() => new Promise(resolve => { finishSearch = resolve; }));
  jest.spyOn(database, 'getDocument').mockImplementation(() => new Promise(resolve => { finishDocument = resolve; }));
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/"
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await fireEvent.changeText(view.getByLabelText(translate('en', 'library.searchAccessibility')), 'samadhi');
  expect(await view.findByText(translate('en', 'library.searching'))).toBeTruthy();
  await act(async () => { finishSearch([]); });
  expect(await view.findByText(translate('en', 'library.noResults'))).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'library.clearSearch') }));
  await fireEvent.press(await view.findByRole('button', { name: /MN1 The Root of All Things/i }));
  expect(await view.findByText(translate('en', 'reader.openingSavedText'))).toBeTruthy();
  await act(async () => { finishDocument(document); });
  expect(await view.findByText(/So I have heard/i)).toBeTruthy();
  await view.unmount();
});

test('a slower old navigation cannot replace the page the reader opened most recently', async () => {
  const database = new OfflineTextDatabase();
  const first = await database.getDocument('mn', 'mn1');
  const second = await database.getDocument('mn', 'mn2');
  let finishFirst!: (value: typeof first) => void;
  const getDocument = jest.spyOn(database, 'getDocument')
    .mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve; }))
    .mockResolvedValueOnce(second);
  const reader = React.createRef<NativeReaderHandle>();
  const onPage = jest.fn();
  const baseUrl = 'https://streamentry.github.io/kinh-tang-pali/';
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen ref={reader} active database={{ status: 'ready', database }} siteUrl={baseUrl}
        getReading={() => null} onPage={onPage} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  let firstResult!: Promise<boolean>;
  await act(async () => {
    firstResult = reader.current!.navigate(`${baseUrl}sutta/mn/mn1/`);
    expect(await reader.current!.navigate(`${baseUrl}sutta/mn/mn2/`)).toBe(true);
  });
  await act(async () => { finishFirst(first); });
  expect(await firstResult).toBe(false);
  expect(getDocument).toHaveBeenCalledTimes(2);
  expect(onPage).toHaveBeenLastCalledWith(expect.objectContaining({ uid: 'mn2' }));
  expect(view.getAllByText(/All the Defilements/i).length).toBeGreaterThan(1);
  await view.unmount();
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
  const sizeUp = view.getByRole('button', { name: translate('en', 'reader.sizeUp') });
  const sizeDown = view.getByRole('button', { name: translate('en', 'reader.sizeDown') });
  await fireEvent.press(sizeDown);
  await fireEvent.press(sizeDown);
  for (let index = 0; index < 5; index++) await fireEvent.press(sizeUp);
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
    list.props.onScrollToIndexFailed({ index: 4, highestMeasuredFrameIndex: 0, averageItemLength: 72 });
    await new Promise(resolve => setTimeout(resolve, 130));
  });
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

  await act(async () => {
    expect(await reader.current!.navigate(`${baseUrl}about/`)).toBe(false);
  });
  expect(await view.findByText(translate('en', 'reader.couldNotOpen'))).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'common.close') }));
  await act(async () => { expect(await reader.current!.navigate('not a URL')).toBe(false); });
  expect(await view.findByText(translate('en', 'reader.couldNotOpen'))).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'common.close') }));

  await act(async () => { expect(await reader.current!.navigate(`${baseUrl}sutta/mn/mn1/`)).toBe(true); });
  await waitFor(() => expect(getDocument).toHaveBeenCalledTimes(1));
  await act(async () => { reader.current!.reload(); });
  await waitFor(() => expect(getDocument).toHaveBeenCalledTimes(2));
  expect(await view.findByText(/So I have heard/i)).toBeTruthy();
  await view.unmount();
});

test('reader supports a site hosted at the origin root and reports unavailable storage', async () => {
  const database = new OfflineTextDatabase();
  const reader = React.createRef<NativeReaderHandle>();
  const baseUrl = 'https://streamentry.github.io';
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen ref={reader} active database={{ status: 'loading' } as never} siteUrl={baseUrl}
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  expect(view.getByRole('tab', { name: translate('en', 'collection.mn') })).toBeTruthy();
  await act(async () => {
    expect(await reader.current!.navigate(`${baseUrl}/sutta/mn/mn1/`)).toBe(false);
  });
  await view.unmount();

  const readyReader = React.createRef<NativeReaderHandle>();
  const readyView = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen ref={readyReader} active database={{ status: 'ready', database }} siteUrl={baseUrl}
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await act(async () => {
    expect(await readyReader.current!.navigate(`${baseUrl}/sutta/mn/mn1/`)).toBe(true);
  });
  expect(await readyView.findByText(/So I have heard/i)).toBeTruthy();
  await readyView.unmount();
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
    name: translate('en', 'reader.hideAudioInfo', { version: audioVersion.label }),
  }));
  expect(view.queryByText(audioVersion.description)).toBeNull();
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'reader.closeAudioList') }));
  expect(view.queryByText(translate('en', 'reader.audioListTitle'))).toBeNull();
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'reader.openAudio') }));
  expect(await view.findByText(translate('en', 'reader.audioListTitle'))).toBeTruthy();
  await fireEvent.press(view.getByRole('button', {
    name: translate('en', 'reader.playVersion', { version: audioVersion.label }),
  }));
  expect(callbacks.onAudio).toHaveBeenCalledWith(expect.objectContaining({ uid: 'mn1', version }));
});

test('audio version details distinguish an approved recording from one awaiting review', async () => {
  const database = new OfflineTextDatabase();
  const playlist = await database.getAudioPlaylist('mn');
  const track = playlist.find(item => item.uid === 'mn1')!;
  const baseVersion = track.versions[0];
  const versions: typeof track.versions = [
    { ...baseVersion, id: 'original', label: 'New recording', review_status: 'pending' },
    { ...baseVersion, id: 'children', label: 'Reviewed recording', review_status: 'approved' },
  ];
  jest.spyOn(database, 'getAudioPlaylist').mockResolvedValueOnce([{ ...track, versions }]);
  const reader = React.createRef<NativeReaderHandle>();
  const baseUrl = 'https://streamentry.github.io/kinh-tang-pali/';
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen ref={reader} active database={{ status: 'ready', database }} siteUrl={baseUrl}
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await act(async () => { await reader.current!.navigate(`${baseUrl}sutta/mn/mn1/`); });
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'reader.openAudio') }));
  const pendingLabel = localizeAudioVersionMetadata('en', versions[0]).label;
  const reviewedLabel = localizeAudioVersionMetadata('en', versions[1]).label;
  const pendingButton = await view.findByRole('button', { name: translate('en', 'reader.playVersion', { version: pendingLabel }) });
  const reviewedButton = view.getByRole('button', { name: translate('en', 'reader.playVersion', { version: reviewedLabel }) });
  expect(pendingButton).toHaveTextContent(new RegExp(translate('en', 'reader.pendingReview')));
  expect(reviewedButton).toHaveTextContent(new RegExp(translate('en', 'reader.reviewed')));
  await view.unmount();
});

test('English marks a Pāli-only sutta as unavailable instead of showing Vietnamese as English', async () => {
  const database = new OfflineTextDatabase();
  const catalog = await database.getCatalog();
  const item = catalog.collections.flatMap(collection => collection.documents).find(candidate => !candidate.hasEnglishText)!;
  expect(item).toBeTruthy();
  const document = await database.getDocument(item.collection, item.uid);
  const localRow = { ...item, collection: 'mn' as const };
  jest.spyOn(database, 'getCatalog').mockResolvedValue({
    ...catalog,
    collections: catalog.collections.map(collection => ({
      ...collection, documents: collection.code === 'mn' ? [localRow] : [],
    })),
  });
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
  expect((await view.findAllByText(translate('en', 'library.paliOnly'))).length).toBeGreaterThan(0);
  await act(async () => {
    expect(await reader.current!.navigate(`https://streamentry.github.io/kinh-tang-pali/sutta/${item.collection}/${item.uid}/`)).toBe(true);
  });
  expect(await view.findByText(translate('en', 'library.paliOnly'))).toBeTruthy();
  expect(view.getAllByText(translate('en', absenceKey)).length).toBeGreaterThan(0);
});

test('offline rights notice and empty-text state stay clear without offering online audio', async () => {
  const database = new OfflineTextDatabase();
  const dhammapada = await database.getDocument('kn', 'dhp129-145');
  expect(dhammapada.offlineExcludedLayers?.viCurrent).toBe('rights-not-asserted');
  jest.spyOn(database, 'getDocument').mockResolvedValue({ ...dhammapada, segments: [] });
  const reader = React.createRef<NativeReaderHandle>();
  const baseUrl = 'https://streamentry.github.io/kinh-tang-pali/';
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen ref={reader} active database={{ status: 'ready', database }} siteUrl={baseUrl}
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await act(async () => {
    expect(await reader.current!.navigate(`${baseUrl}sutta/kn/dhp129-145/`)).toBe(true);
  });
  expect(await view.findByText(translate('en', 'reader.excludedLayerNotice'))).toBeTruthy();
  expect(view.getByText(translate('en', 'reader.noSegments'))).toBeTruthy();
  expect(view.queryByRole('button', { name: translate('en', 'reader.openAudio') })).toBeNull();
  await view.unmount();
});

test('withheld current Vietnamese text is announced and its layer stays disabled', async () => {
  const database = new OfflineTextDatabase();
  const dhammapada = await database.getDocument('kn', 'dhp129-145');
  const layers = dhammapada.layers.map(item => item.id === 'viCurrent' ? { ...item, withText: 1 } : item);
  jest.spyOn(database, 'getDocument').mockResolvedValue({
    ...dhammapada, layers, offlineExcludedLayers: { viCurrent: 'rights-not-asserted' },
  });
  const reader = React.createRef<NativeReaderHandle>();
  const baseUrl = 'https://streamentry.github.io/kinh-tang-pali/';
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen ref={reader} active database={{ status: 'ready', database }} siteUrl={baseUrl}
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await act(async () => { expect(await reader.current!.navigate(`${baseUrl}sutta/kn/dhp129-145/`)).toBe(true); });
  const layer = translate('en', 'layer.currentVietnamese');
  const accessibilityLabel = translate('en', 'reader.excludedLayerAccessibility', { layer });
  expect(view.getByRole('tab', { name: accessibilityLabel }).props.accessibilityState.disabled).toBe(true);
  expect(view.getByText(translate('en', 'reader.excludedLayerNotice'))).toBeTruthy();
  await view.unmount();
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

test('non-Error audio metadata failure shows a concise recovery message', async () => {
  const database = new OfflineTextDatabase();
  jest.spyOn(database, 'getAudioPlaylist').mockRejectedValue('audio metadata unavailable');
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/"
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await fireEvent.press(view.getByRole('button', { name: /MN1 The Root of All Things/i }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'reader.openAudio') }));
  expect(await view.findByRole('alert')).toHaveTextContent(translate('en', 'reader.audioListFailed'));
  await view.unmount();
});

test('a disappeared audio version reports the issue without closing the audio choices', async () => {
  const database = new OfflineTextDatabase();
  const playlist = await database.getAudioPlaylist('mn');
  jest.spyOn(database, 'getAudioPlaylist').mockResolvedValueOnce(playlist).mockResolvedValueOnce([]);
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/"
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await fireEvent.press(view.getByRole('button', { name: /MN1 The Root of All Things/i }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'reader.openAudio') }));
  const version = playlist.find(item => item.uid === 'mn1')!.versions[0];
  const label = localizeAudioVersionMetadata('en', version).label;
  await fireEvent.press(await view.findByRole('button', { name: translate('en', 'reader.playVersion', { version: label }) }));
  expect(await view.findByRole('alert')).toHaveTextContent(translate('en', 'reader.audioVersionMissing'));
  expect(view.getByText(translate('en', 'reader.audioListTitle'))).toBeTruthy();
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
  const search = jest.spyOn(database, 'search').mockRejectedValue(new Error('Search index damaged.'));
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/"
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await fireEvent.changeText(view.getByLabelText(translate('en', 'library.searchAccessibility')), 'dukkha');
  expect(await view.findByText('Search index damaged.')).toBeTruthy();
  expect(view.getByText(translate('en', 'reader.couldNotOpen'))).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'common.close') }));
  search.mockRejectedValueOnce('search storage unavailable');
  await fireEvent.changeText(view.getByLabelText(translate('en', 'library.searchAccessibility')), 'dhamma');
  expect(await view.findByText(translate('en', 'reader.searchFailed'))).toBeTruthy();
});

test('audio choices show a loading state while bundled metadata opens', async () => {
  const database = new OfflineTextDatabase();
  const playlist = await database.getAudioPlaylist('mn');
  let finishPlaylist!: (value: typeof playlist) => void;
  jest.spyOn(database, 'getAudioPlaylist').mockImplementation(() => new Promise(resolve => { finishPlaylist = resolve; }));
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/"
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await fireEvent.press(view.getByRole('button', { name: /MN1 The Root of All Things/i }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'reader.openAudio') }));
  expect(view.getByRole('button', { name: translate('en', 'reader.openingAudio') }).props.accessibilityState.disabled).toBe(true);
  await act(async () => { finishPlaylist(playlist); });
  expect(await view.findByText(translate('en', 'reader.audioListTitle'))).toBeTruthy();
  await view.unmount();
});

test('throwing audio callback leaves the selected sutta open with a localized error', async () => {
  const database = new OfflineTextDatabase();
  const playlist = await database.getAudioPlaylist('mn');
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/"
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()}
        onAudio={() => { throw 'audio queue unavailable'; }} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await fireEvent.press(view.getByRole('button', { name: /MN1 The Root of All Things/i }));
  await fireEvent.press(view.getByRole('button', { name: translate('en', 'reader.openAudio') }));
  const version = playlist.find(item => item.uid === 'mn1')!.versions[0];
  const label = localizeAudioVersionMetadata('en', version).label;
  await fireEvent.press(await view.findByRole('button', { name: translate('en', 'reader.playVersion', { version: label }) }));
  expect(await view.findByRole('alert')).toHaveTextContent(translate('en', 'reader.audioPlaybackFailed'));
  expect(view.getByText(/So I have heard/i)).toBeTruthy();
  await view.unmount();
});

test('a rejected offline document uses a readable fallback when storage throws a non-Error', async () => {
  const database = new OfflineTextDatabase();
  jest.spyOn(database, 'getDocument').mockRejectedValue('encrypted record unavailable');
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen active database={{ status: 'ready', database }} siteUrl="https://streamentry.github.io/kinh-tang-pali/"
        getReading={() => null} onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await fireEvent.press(view.getByRole('button', { name: /MN1 The Root of All Things/i }));
  expect(await view.findByText(translate('en', 'reader.savedSuttaOpenError'))).toBeTruthy();
  await view.unmount();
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

test('reader catches a throwing progress store and keeps the position available to retry', async () => {
  const database = new OfflineTextDatabase();
  const reader = React.createRef<NativeReaderHandle>();
  const onReading = jest.fn().mockImplementationOnce(() => { throw new Error('SQLite busy'); }).mockReturnValue(true);
  const baseUrl = 'https://streamentry.github.io/kinh-tang-pali/';
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen ref={reader} active database={{ status: 'ready', database }} siteUrl={baseUrl}
        getReading={() => null} onPage={jest.fn()} onReading={onReading} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await act(async () => { expect(await reader.current!.navigate(`${baseUrl}sutta/mn/mn1/`)).toBe(true); });
  await act(async () => { expect(await reader.current!.capture()).toBe(false); });
  await act(async () => { expect(await reader.current!.capture()).toBe(true); });
  expect(onReading).toHaveBeenCalledTimes(2);
  await view.unmount();
});

test('a failed position from a previous sutta is retried when the next page saves', async () => {
  const database = new OfflineTextDatabase();
  const reader = React.createRef<NativeReaderHandle>();
  const onReading = jest.fn().mockReturnValueOnce(false)
    .mockImplementationOnce(() => { throw new Error('SQLite busy'); })
    .mockReturnValue(true);
  const baseUrl = 'https://streamentry.github.io/kinh-tang-pali/';
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen ref={reader} active database={{ status: 'ready', database }} siteUrl={baseUrl}
        getReading={() => null} onPage={jest.fn()} onReading={onReading} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await act(async () => { await reader.current!.navigate(`${baseUrl}sutta/mn/mn1/`); });
  await act(async () => { expect(await reader.current!.capture()).toBe(false); });
  await act(async () => { await reader.current!.navigate(`${baseUrl}sutta/mn/mn2/`); });
  await act(async () => { expect(await reader.current!.capture()).toBe(false); });
  await act(async () => { expect(await reader.current!.capture()).toBe(true); });
  expect(onReading).toHaveBeenCalledTimes(4);
  await view.unmount();
});

test('capture and leaving a sutta clear delayed reading saves', async () => {
  const database = new OfflineTextDatabase();
  const reader = React.createRef<NativeReaderHandle>();
  const baseUrl = 'https://streamentry.github.io/kinh-tang-pali/';
  const onReading = jest.fn(() => true);
  const props = { ref: reader, database: { status: 'ready', database } as const, siteUrl: baseUrl,
    getReading: () => null, onPage: jest.fn(), onReading, onNavigation: jest.fn(), onAudio: jest.fn(), onError: jest.fn() };
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen {...props} active />
    </LanguageProvider>,
  );
  await act(async () => { await reader.current!.navigate(`${baseUrl}sutta/mn/mn1/`); });
  const list = view.getByTestId('native-reader-segments');
  const scroll = () => list.props.onScroll({ nativeEvent: {
    contentOffset: { y: 80 }, contentSize: { height: 1_200 }, layoutMeasurement: { height: 600 },
  } });
  await act(async () => { scroll(); await reader.current!.capture(); });
  await act(async () => { scroll(); reader.current!.goBack(); });
  await act(async () => {
    scroll();
    view.rerender(
      <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
        <NativeReaderScreen {...props} active={false} />
      </LanguageProvider>,
    );
  });
  expect(onReading).toHaveBeenCalled();
  await view.unmount();
});

test('restoring a saved reading position requests its segment after the text loads', async () => {
  const database = new OfflineTextDatabase();
  const document = await database.getDocument('mn', 'mn1');
  const segment = document.segments[4];
  const reader = React.createRef<NativeReaderHandle>();
  const baseUrl = 'https://streamentry.github.io/kinh-tang-pali/';
  const view = await render(
    <LanguageProvider store={{ getAppLanguage: () => 'en', setAppLanguage: () => {} } as never}>
      <NativeReaderScreen ref={reader} active database={{ status: 'ready', database }} siteUrl={baseUrl}
        getReading={() => ({ pageUrl: `${baseUrl}sutta/mn/mn1/`, title: 'MN 1', uid: 'mn1', segmentId: segment.id,
          segmentOffset: 2, scrollRatio: 0.4, mode: 'compare', column: 'english', textSize: 2, updatedAt: 1 })}
        onPage={jest.fn()} onReading={() => true} onNavigation={jest.fn()} onAudio={jest.fn()} onError={jest.fn()} />
    </LanguageProvider>,
  );
  await act(async () => { expect(await reader.current!.navigate(`${baseUrl}sutta/mn/mn1/`)).toBe(true); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 140)); });
  expect(view.getByText(/So I have heard/i)).toBeTruthy();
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
  const statusItems = [
    { ...item, id: 2, uid: 'mn2', title: 'Bản nháp', status: 'draft' },
    { ...item, id: 3, uid: 'mn3', title: 'Đang soát', status: 'review' },
    { ...item, id: 4, uid: 'mn4', title: 'Đã đăng', status: 'published' },
  ];
  const catalog = { schemaVersion: 1, sourceCommit: 'test', documentCount: 1, segmentCount: 2,
    collections: [{ code: 'mn', titleVi: 'Kinh Trung Bộ', titlePali: 'Majjhima', documents: [item, ...statusItems] },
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
      { id: 'mn1:1.3', absence: { pali: 'not-started', en: 'not-synced', vi: 'not-started', viCurrent: 'not-synced' } },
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
  expect(view.getAllByText(translate('vi', 'library.statusDraft')).length).toBeGreaterThan(1);
  expect(view.getAllByText(translate('vi', 'library.statusReview')).length).toBeGreaterThan(1);
  expect(view.getByText(translate('vi', 'library.statusPublished'))).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: /MN1 Bài Việt/i }));
  expect(await view.findByText(translate('vi', 'library.statusUnknown'))).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('vi', 'layer.showSummary') }));
  expect(view.getByText('Tóm tắt kinh.')).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('vi', 'layer.showSource', { title: 'Việt 2026' }) }));
  expect(view.getByText('Project note')).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: translate('vi', 'layer.hideSource', { title: 'Việt 2026' }) }));
  expect(view.queryByText('Project note')).toBeNull();

  await fireEvent.press(view.getByRole('tab', { name: translate('vi', 'layer.pali') }));
  expect(view.getAllByText(translate('vi', 'reader.noPali')).length).toBe(2);
  await fireEvent.press(view.getByRole('tab', { name: translate('vi', 'layer.english') }));
  expect(view.getByText(translate('vi', 'reader.noEnglishEdition'))).toBeTruthy();
  expect(view.getByText(translate('vi', 'reader.noEnglishPassage'))).toBeTruthy();
  expect(view.getByText('English line')).toBeTruthy();
  expect(view.getByText(translate('vi', 'reader.projectFill'))).toBeTruthy();
  await fireEvent.press(view.getByRole('tab', { name: translate('vi', 'layer.currentVietnamese') }));
  expect(view.getByText(translate('vi', 'reader.noCurrentVietnameseEdition'))).toBeTruthy();
  expect(view.getByText(translate('vi', 'reader.noCurrentVietnamesePassage'))).toBeTruthy();
  await fireEvent.press(view.getByRole('tab', { name: translate('vi', 'layer.vietnamese2026') }));
  expect(view.getAllByText(translate('vi', 'reader.notTranslated')).length).toBe(2);
  await fireEvent.press(view.getByRole('button', { name: translate('vi', 'reader.openNote') }));
  expect(view.getByText('A short note.')).toBeTruthy();
});
