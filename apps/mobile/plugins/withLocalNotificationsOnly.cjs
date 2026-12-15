const { withAndroidManifest } = require('@expo/config-plugins');

const REMOTE_NOTIFICATION_SERVICES = new Set([
  'expo.modules.notifications.service.ExpoFirebaseMessagingService',
  'com.google.firebase.messaging.FirebaseMessagingService',
  'com.google.firebase.components.ComponentDiscoveryService',
]);
const REMOTE_NOTIFICATION_RECEIVERS = new Set([
  'com.google.firebase.iid.FirebaseInstanceIdReceiver',
]);
const REMOTE_NOTIFICATION_PROVIDERS = new Set([
  'com.google.firebase.provider.FirebaseInitProvider',
]);
const REMOTE_NOTIFICATION_PERMISSION = 'com.google.android.c2dm.permission.RECEIVE';

function markRemoteComponentsRemoved(items, remote) {
  const current = items ?? [];
  const existingMarkers = new Set(current
    .filter(item => remote.has(item.$['android:name']) && item.$['tools:node'] === 'remove')
    .map(item => item.$['android:name']));
  const retained = current.filter(item => !remote.has(item.$['android:name']) || item.$['tools:node'] === 'remove');
  return [
    ...retained,
    ...[...remote].filter(component => !existingMarkers.has(component)).map(component => ({
      $: { 'android:name': component, 'tools:node': 'remove' },
    })),
  ];
}

/** Keep Expo's local schedule/boot receiver and mark Firebase push wiring for manifest removal. */
function stripRemoteNotificationWiring(manifest) {
  const root = manifest.manifest;
  root.$['xmlns:tools'] ??= 'http://schemas.android.com/tools';
  const permissionRemoval = { $: {
    'android:name': REMOTE_NOTIFICATION_PERMISSION,
    'tools:node': 'remove',
  } };
  root['uses-permission'] = [
    ...(root['uses-permission'] ?? []).filter(permission => permission.$['android:name'] !== REMOTE_NOTIFICATION_PERMISSION),
    permissionRemoval,
  ];
  root['uses-permission-sdk-23'] = [
    ...(root['uses-permission-sdk-23'] ?? []).filter(permission => permission.$['android:name'] !== REMOTE_NOTIFICATION_PERMISSION),
    permissionRemoval,
  ];

  const application = root.application?.[0];
  if (!application) return manifest;
  application.service = markRemoteComponentsRemoved(application.service, REMOTE_NOTIFICATION_SERVICES);
  application.receiver = markRemoteComponentsRemoved(application.receiver, REMOTE_NOTIFICATION_RECEIVERS);
  application.provider = markRemoteComponentsRemoved(application.provider, REMOTE_NOTIFICATION_PROVIDERS);
  return manifest;
}

function withLocalNotificationsOnly(config) {
  return withAndroidManifest(config, config => {
    stripRemoteNotificationWiring(config.modResults);
    return config;
  });
}

module.exports = withLocalNotificationsOnly;
module.exports.withLocalNotificationsOnly = withLocalNotificationsOnly;
module.exports.stripRemoteNotificationWiring = stripRemoteNotificationWiring;
