jest.mock('@expo/vector-icons/Ionicons', () => {
  const React = require('react');
  const { View } = require('react-native');
  return function MockIonicons({ name }) {
    return React.createElement(View, { testID: `icon-${name}` });
  };
});

jest.mock('expo-localization', () => ({
  getLocales: jest.fn(() => [{ languageCode: 'en', languageTag: 'en-US' }]),
}));

jest.mock('@react-native-community/slider', () => {
  const React = require('react');
  const { View } = require('react-native');
  return function MockSlider(props) {
    return React.createElement(View, { ...props, testID: 'mock-slider' });
  };
});

jest.mock('./src/daily-reminder-notifications', () => ({
  scheduleDailyReminderNotification: jest.fn(async () => ({ status: 'scheduled', identifier: 'mock-reminder' })),
  cancelDailyReminderNotifications: jest.fn(async () => {}),
  getLastDailyReminderResponse: jest.fn(async () => null),
  addDailyReminderResponseListener: jest.fn(() => ({ remove() {} })),
}));

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-sharing', () => ({
  isAvailableAsync: jest.fn(async () => true),
  shareAsync: jest.fn(async () => {}),
}));
jest.mock('expo-document-picker', () => ({
  getDocumentAsync: jest.fn(async () => ({ canceled: true, assets: [] })),
}));
jest.mock('expo-file-system', () => ({
  File: class MockFile {
    static nextText = '';
    static nextSize = 0;
    uri;
    size;
    constructor(path, name) {
      this.uri = name ? `${path.replace(/\/$/, '')}/${name}` : path;
      this.size = MockFile.nextSize;
    }
    create() {}
    async write() {}
    async text() { return MockFile.nextText; }
  },
  Paths: { cache: '/cache' },
}));

jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    SafeAreaProvider: ({ children }) => React.createElement(React.Fragment, null, children),
    SafeAreaView: ({ children, ...props }) => React.createElement(View, props, children),
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  };
});
