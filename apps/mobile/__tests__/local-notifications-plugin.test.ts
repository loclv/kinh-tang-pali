import { expect, test } from '@jest/globals';

const withLocalNotificationsOnly = require('../plugins/withLocalNotificationsOnly.cjs') as (
  config: unknown,
) => { mods: { android: { manifest: (config: never) => Promise<{ modResults: { manifest: Record<string, any> } }> } } };

test('Expo Android config mod removes Firebase push components and keeps local reminder delivery', async () => {
  const pluginConfig = withLocalNotificationsOnly({ name: 'test', slug: 'test' });
  const input = {
    manifest: {
      $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
      'uses-permission': [{ $: { 'android:name': 'com.google.android.c2dm.permission.RECEIVE' } }],
      application: [{
        $: { 'android:name': '.MainApplication' },
        service: [{ $: { 'android:name': 'com.google.firebase.messaging.FirebaseMessagingService' } }],
        receiver: [{ $: { 'android:name': 'expo.modules.notifications.service.NotificationsService' } }],
      }],
    },
  };
  const result = await pluginConfig.mods.android.manifest({
    modResults: input,
    modRequest: { projectRoot: '/tmp', platformProjectRoot: '/tmp/android', platform: 'android', modName: 'manifest' },
  } as never);

  expect(result.modResults.manifest['uses-permission']).toEqual([{
    $: { 'android:name': 'com.google.android.c2dm.permission.RECEIVE', 'tools:node': 'remove' },
  }]);
  expect(result.modResults.manifest.application[0].service).toEqual(expect.arrayContaining([
    { $: { 'android:name': 'com.google.firebase.messaging.FirebaseMessagingService', 'tools:node': 'remove' } },
  ]));
  expect(result.modResults.manifest.application[0].receiver).toEqual(expect.arrayContaining([
    { $: { 'android:name': 'expo.modules.notifications.service.NotificationsService' } },
  ]));
});
