import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
type Manifest = {
  manifest: {
    $: Record<string, string>;
    'uses-permission'?: Array<{ $: Record<string, string> }>;
    'uses-permission-sdk-23'?: Array<{ $: Record<string, string> }>;
    application?: Array<{
      $: Record<string, string>;
      service?: Array<{ $: Record<string, string> }>;
      receiver?: Array<{ $: Record<string, string> }>;
      provider?: Array<{ $: Record<string, string> }>;
      activity?: Array<{ $: Record<string, string> }>;
    }>;
  };
};
const require = createRequire(import.meta.url);
const localNotificationsPlugin = require('../../apps/mobile/plugins/withLocalNotificationsOnly.cjs') as {
  (config: unknown): { mods: { android: { manifest: (config: never) => Promise<{ modResults: Manifest }> } } };
  stripRemoteNotificationWiring: (manifest: Manifest) => Manifest;
  withLocalNotificationsOnly?: (config: unknown) => { mods: { android: { manifest: (config: never) => Promise<{ modResults: Manifest }> } } };
};
const stripRemoteNotificationWiring = localNotificationsPlugin.stripRemoteNotificationWiring;
const withLocalNotificationsOnly = localNotificationsPlugin.withLocalNotificationsOnly ?? localNotificationsPlugin;

const name = (value: string) => ({ $: { 'android:name': value } });

test('Android local notification manifest keeps scheduling and boot recovery but strips Firebase push wiring', () => {
  const manifest = {
    manifest: {
      $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
      'uses-permission': [
        name('android.permission.POST_NOTIFICATIONS'),
        name('com.google.android.c2dm.permission.RECEIVE'),
      ],
      'uses-permission-sdk-23': [name('com.google.android.c2dm.permission.RECEIVE')],
      application: [{
        $: { 'android:name': '.MainApplication' },
        service: [
          name('expo.modules.notifications.service.ExpoFirebaseMessagingService'),
          name('com.google.firebase.messaging.FirebaseMessagingService'),
          name('com.google.firebase.components.ComponentDiscoveryService'),
          name('expo.modules.notifications.service.NotificationsService'),
        ],
        receiver: [
          name('com.google.firebase.iid.FirebaseInstanceIdReceiver'),
          name('expo.modules.notifications.service.NotificationsService'),
        ],
        provider: [
          name('com.google.firebase.provider.FirebaseInitProvider'),
          name('expo.modules.filesystem.FileSystemFileProvider'),
        ],
        activity: [name('expo.modules.notifications.service.NotificationForwarderActivity')],
      }],
    },
  } as unknown as Manifest;

  const result = stripRemoteNotificationWiring(manifest).manifest;
  const remove = (component: string) => ({ $: { 'android:name': component, 'tools:node': 'remove' } });
  assert.deepEqual(result['uses-permission'], [name('android.permission.POST_NOTIFICATIONS'), remove('com.google.android.c2dm.permission.RECEIVE')]);
  assert.deepEqual(result['uses-permission-sdk-23'], [remove('com.google.android.c2dm.permission.RECEIVE')]);
  assert.deepEqual(result.application?.[0].service, [
    name('expo.modules.notifications.service.NotificationsService'),
    remove('expo.modules.notifications.service.ExpoFirebaseMessagingService'),
    remove('com.google.firebase.messaging.FirebaseMessagingService'),
    remove('com.google.firebase.components.ComponentDiscoveryService'),
  ]);
  assert.deepEqual(result.application?.[0].receiver, [
    name('expo.modules.notifications.service.NotificationsService'),
    remove('com.google.firebase.iid.FirebaseInstanceIdReceiver'),
  ]);
  assert.deepEqual((result.application?.[0] as unknown as { provider: unknown[] }).provider, [
    name('expo.modules.filesystem.FileSystemFileProvider'),
    remove('com.google.firebase.provider.FirebaseInitProvider'),
  ]);
  assert.equal(result.application?.[0].activity?.[0].$['android:name'], 'expo.modules.notifications.service.NotificationForwarderActivity');
  assert.deepEqual(stripRemoteNotificationWiring({ manifest: result } as never).manifest, result);
});

test('manifest cleanup is safe when Android has no application element', () => {
  const manifest = {
    manifest: {
      $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
      'uses-permission': [name('com.google.android.c2dm.permission.RECEIVE')],
    },
  } as unknown as Manifest;
  assert.deepEqual(stripRemoteNotificationWiring(manifest).manifest['uses-permission'], [
    { $: { 'android:name': 'com.google.android.c2dm.permission.RECEIVE', 'tools:node': 'remove' } },
  ]);
  const withoutPermissionLists = { manifest: { $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' }, application: [] } } as unknown as Manifest;
  const cleaned = stripRemoteNotificationWiring(withoutPermissionLists).manifest;
  assert.deepEqual(cleaned['uses-permission'], [
    { $: { 'android:name': 'com.google.android.c2dm.permission.RECEIVE', 'tools:node': 'remove' } },
  ]);
});

test('Expo Android manifest mod applies the same local-only filter during prebuild', async () => {
  const input = {
    manifest: {
      $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
      'uses-permission': [name('com.google.android.c2dm.permission.RECEIVE')],
      application: [{
        $: { 'android:name': '.MainApplication' },
        service: [name('com.google.firebase.messaging.FirebaseMessagingService')],
        receiver: [name('expo.modules.notifications.service.NotificationsService')],
      }],
    },
  };
  const pluginConfig = withLocalNotificationsOnly({ name: 'test', slug: 'test' });
  const output = await pluginConfig.mods.android.manifest({
    modResults: input,
    modRequest: { projectRoot: '/tmp', platformProjectRoot: '/tmp/android', platform: 'android', modName: 'manifest' },
  } as never);
  assert.deepEqual(output.modResults.manifest['uses-permission'], [
    { $: { 'android:name': 'com.google.android.c2dm.permission.RECEIVE', 'tools:node': 'remove' } },
  ]);
  assert.deepEqual(output.modResults.manifest.application?.[0].service, [
    { $: { 'android:name': 'expo.modules.notifications.service.ExpoFirebaseMessagingService', 'tools:node': 'remove' } },
    { $: { 'android:name': 'com.google.firebase.messaging.FirebaseMessagingService', 'tools:node': 'remove' } },
    { $: { 'android:name': 'com.google.firebase.components.ComponentDiscoveryService', 'tools:node': 'remove' } },
  ]);
  assert.deepEqual(output.modResults.manifest.application?.[0].receiver, [
    name('expo.modules.notifications.service.NotificationsService'),
    { $: { 'android:name': 'com.google.firebase.iid.FirebaseInstanceIdReceiver', 'tools:node': 'remove' } },
  ]);
});
