import { AppState, Dimensions, Platform } from 'react-native';
import { NO_TELEMETRY, startTelemetry, type TelemetryHandle } from '../../../src/lib/telemetry/controller';
import identity from '../app-identity.json';
import type { AppLanguage } from './localization';
import type { ProgressStore } from './storage-core';
import { createNativeCrypto } from './telemetry-crypto';
import { NATIVE_TELEMETRY_APP, nativeTelemetryConfig, nativeTelemetryEnvironment } from './telemetry-config';
import { nativeLifecycle, type AppStateName } from './telemetry-lifecycle';

// Each EXPO_PUBLIC_* variable must be a literal access so Metro can inline it at build time.
const config = nativeTelemetryConfig({
  endpoint: process.env.EXPO_PUBLIC_TELEMETRY_ENDPOINT,
  key: process.env.EXPO_PUBLIC_TELEMETRY_KEY,
  kid: process.env.EXPO_PUBLIC_TELEMETRY_KID,
});
const environment = nativeTelemetryEnvironment({
  dev: __DEV__, variant: process.env.EXPO_PUBLIC_APP_VARIANT, override: process.env.EXPO_PUBLIC_TELEMETRY_ENVIRONMENT,
});

const handles = new WeakMap<ProgressStore, TelemetryHandle>();

/** `expo-crypto` is a native module. A JS bundle running on an older binary without it must degrade to no telemetry,
 * never crash the app at import time, so it is loaded lazily and guarded. */
function secureRandomBytes(): ((count: number) => Uint8Array) | null {
  try {
    const { getRandomBytes } = require('expo-crypto') as typeof import('expo-crypto');
    return typeof getRandomBytes === 'function' ? getRandomBytes : null;
  } catch { return null; }
}

/** One handle per opened store. On from the first launch in a configured build, off once the reader turns it off in
 * Settings; inert without build configuration. Nothing in here may throw into the app. */
export function nativeTelemetry(store: ProgressStore, language: AppLanguage): TelemetryHandle {
  let handle = handles.get(store);
  if (handle) return handle;
  try {
    const getRandomBytes = config ? secureRandomBytes() : null;
    if (!config || !getRandomBytes) handle = NO_TELEMETRY;
    else {
      const { width, height } = Dimensions.get('window');
      handle = startTelemetry({
        config, environment, app: NATIVE_TELEMETRY_APP,
        platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'other',
        storage: {
          get: key => store.getPreferenceText(key),
          set: (key, value) => store.setPreferenceText(key, value),
          remove: key => store.removePreferenceText(key),
        },
        crypto: createNativeCrypto({ getRandomBytes }),
        metadata: {
          version: identity.version, os: String(Platform.Version), locale: language,
          device: (Platform.OS === 'ios' && Platform.isPad) || Math.min(width, height) >= 600 ? 'tablet' : 'phone',
        },
        lifecycle: client => nativeLifecycle(client, {
          current: () => AppState.currentState as AppStateName,
          subscribe: listener => {
            const subscription = AppState.addEventListener('change', state => listener(state as AppStateName));
            return () => subscription.remove();
          },
        }, { setTimeout, clearTimeout }),
      });
    }
  } catch { handle = NO_TELEMETRY; }
  handles.set(store, handle);
  return handle;
}
