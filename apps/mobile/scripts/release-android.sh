#!/usr/bin/env bash
# Build a signed Google Play bundle (.aab) on this machine.
#
#   source the existing store.env for Play API credentials
#   source the private signing.env from the upload-key backup
#   set APP_BUILD_NUMBER to the next unused versionCode, then run this script
#
# signing.env supplies ANDROID_UPLOAD_KEYSTORE and ANDROID_UPLOAD_KEYSTORE_PASSWORD.
# Keep both files and the keystore outside the repository with mode 0600/0700.
# Google re-signs with the app signing key it holds (Play App Signing); losing the upload key
# means asking Play support to reset it, so keep a backup of both.
set -euo pipefail
cd "$(dirname "$0")/.."

: "${APP_BUILD_NUMBER:?Set APP_BUILD_NUMBER higher than the last versionCode uploaded to Play}"
: "${ANDROID_UPLOAD_KEYSTORE_PASSWORD:?Source the private Android signing.env after store.env}"
export EXPO_PUBLIC_APP_VARIANT=production
keystore="${ANDROID_UPLOAD_KEYSTORE:-$HOME/.config/kinh-tang-pali/upload-keystore.jks}"
[[ -f "$keystore" ]] || { echo "Upload keystore not found: $keystore" >&2; exit 1; }
keystore_password="$ANDROID_UPLOAD_KEYSTORE_PASSWORD"
export ANDROID_UPLOAD_KEYSTORE="$keystore"
export JAVA_HOME="${JAVA_HOME_21:-$(/usr/libexec/java_home -v 21)}"

npm --prefix ../.. run source:sync:manifest
npm --prefix ../.. run mobile:database
./node_modules/.bin/expo prebuild --platform android --clean --no-install

# Keep signing values in the child process environment, never in command arguments.
(cd android && python3 ../scripts/run-signed-gradle.py ./gradlew --no-daemon :app:bundleRelease)

out="build/release"
mkdir -p "$out"
aab="$out/kinh-tang-pali-android-$APP_BUILD_NUMBER.aab"
cp android/app/build/outputs/bundle/release/app-release.aab "$aab"

# Refuse to hand over a bundle that is not signed by the upload key.
expected="$(KS_PW="$keystore_password" "$JAVA_HOME/bin/keytool" -list -v -keystore "$keystore" -storepass:env KS_PW | awk '/SHA256:/ && !n++ {print $2}')"
actual="$("$JAVA_HOME/bin/keytool" -printcert -jarfile "$aab" | awk '/SHA256:/ && !n++ {print $2}')"
if [[ -z "$expected" || "$actual" != "$expected" ]]; then
  echo "Bundle signer $actual does not match the upload key $expected" >&2
  exit 1
fi
shasum -a 256 "$aab"
echo "Signed by upload key $actual"
