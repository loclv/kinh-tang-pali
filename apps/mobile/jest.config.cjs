module.exports = {
  preset: '@react-native/jest-preset',
  rootDir: __dirname,
  modulePaths: ['<rootDir>/node_modules'],
  testMatch: ['<rootDir>/__tests__/**/*.test.[jt]s?(x)'],
  setupFilesAfterEnv: ['<rootDir>/jest.setup.cjs'],
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|expo|@expo|react-native-safe-area-context|react-native-webview|@noble)/)',
  ],
  clearMocks: true,
  restoreMocks: true,
  coverageProvider: 'v8',
  collectCoverageFrom: [
    '<rootDir>/App.tsx',
    '<rootDir>/index.ts',
    '<rootDir>/src/**/*.{ts,tsx}',
    '<rootDir>/plugins/**/*.cjs',
    '!<rootDir>/src/offline-database.generated.ts',
    '!<rootDir>/src/offline-data/**',
  ],
  coverageDirectory: '<rootDir>/coverage',
  coverageReporters: ['text', 'lcov', 'json'],
};
