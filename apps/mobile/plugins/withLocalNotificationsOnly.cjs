const { withAndroidManifest } = require('@expo/config-plugins');
const { stripRemoteNotificationWiring } = require('./localNotificationsManifest.cjs');

function withLocalNotificationsOnly(config) {
  return withAndroidManifest(config, config => {
    stripRemoteNotificationWiring(config.modResults);
    return config;
  });
}

module.exports = withLocalNotificationsOnly;
module.exports.withLocalNotificationsOnly = withLocalNotificationsOnly;
