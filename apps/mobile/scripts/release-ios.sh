#!/usr/bin/env bash
# Build a distribution-signed App Store .ipa on this Mac.
#
#   source ~/.config/kinh-tang-pali/store.env   # ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH
#   set APP_BUILD_NUMBER to the next unused build number, then run this script
#   set IOS_SIGNING_CERTIFICATE to the profile certificate's SHA-1 if same-name identities exist
#
# The archive is signed by Xcode's automatic development signing (team from app.config.ts),
# authenticated with the App Store Connect API key; the export re-signs it with the
# "Kinh Tang Pali App Store" distribution profile. Upload is a separate, deliberate step:
#   API_PRIVATE_KEYS_DIR="$(dirname "$ASC_KEY_PATH")" xcrun altool --upload-app -f <ipa> \
#     --api-key "$ASC_KEY_ID" --api-issuer "$ASC_ISSUER_ID"
set -euo pipefail
cd "$(dirname "$0")/.."

: "${APP_BUILD_NUMBER:?Set APP_BUILD_NUMBER higher than the last build uploaded to App Store Connect}"
: "${ASC_KEY_ID:?Source ~/.config/kinh-tang-pali/store.env first}"
: "${ASC_ISSUER_ID:?Source ~/.config/kinh-tang-pali/store.env first}"
: "${ASC_KEY_PATH:?Source ~/.config/kinh-tang-pali/store.env first}"
export LANG=en_US.UTF-8 EXPO_PUBLIC_APP_VARIANT=production
team="${IOS_TEAM_ID:-7MBXZKYSY4}"
profile="${IOS_PROFILE_NAME:-Kinh Tang Pali App Store}"
signing_certificate="${IOS_SIGNING_CERTIFICATE:-iPhone Distribution}"
bundle="io.github.streamentry.kinhtangpali"
if [[ "$signing_certificate" != "iPhone Distribution" && ! "$signing_certificate" =~ ^[0-9A-Fa-f]{40}$ ]]; then
  echo "IOS_SIGNING_CERTIFICATE must be 'iPhone Distribution' or a certificate SHA-1 fingerprint" >&2
  exit 1
fi

npm --prefix ../.. run source:sync:manifest
npm --prefix ../.. run mobile:database
./node_modules/.bin/expo prebuild --platform ios --clean

# Xcode does not inherit the interactive shell's PATH. Expo's generated
# .xcode.env may point at an older system Node, so pin the Node used by this
# release build through the supported local override and remove it afterward.
node_bin="${APP_NODE_BINARY:-$(command -v node)}"
[[ -x "$node_bin" ]] || { echo "Node executable not found: $node_bin" >&2; exit 1; }
"$node_bin" -e 'const [major, minor] = process.versions.node.split(".").map(Number); if (major < 24 || (major === 24 && minor < 3)) process.exit(1)'
node_env_file="ios/.xcode.env.local"
printf 'export NODE_BINARY=%q\n' "$node_bin" > "$node_env_file"
work=""
cleanup() {
  rm -f "$node_env_file"
  [[ -z "$work" ]] || rm -rf "$work"
}
trap cleanup EXIT

workspace="$(echo ios/*.xcworkspace)"
scheme="$(basename "$workspace" .xcworkspace)"
out="build/release"
archive="$out/kinh-tang-pali-ios-$APP_BUILD_NUMBER.xcarchive"
export_dir="$out/ios-$APP_BUILD_NUMBER"
mkdir -p "$out"
rm -rf "$archive" "$export_dir"

auth=(-allowProvisioningUpdates
  -authenticationKeyPath "$ASC_KEY_PATH"
  -authenticationKeyID "$ASC_KEY_ID"
  -authenticationKeyIssuerID "$ASC_ISSUER_ID")

xcodebuild -workspace "$workspace" -scheme "$scheme" -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$archive" "${auth[@]}" archive

options="$out/ExportOptions-ios.plist"
cat > "$options" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>export</string>
  <key>teamID</key><string>$team</string>
  <key>signingStyle</key><string>manual</string>
  <key>signingCertificate</key><string>$signing_certificate</string>
  <key>provisioningProfiles</key>
  <dict><key>$bundle</key><string>$profile</string></dict>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
PLIST

xcodebuild -exportArchive -archivePath "$archive" -exportPath "$export_dir" \
  -exportOptionsPlist "$options" "${auth[@]}"

ipa="$(ls "$export_dir"/*.ipa)"
final="$out/kinh-tang-pali-ios-$APP_BUILD_NUMBER.ipa"
cp "$ipa" "$final"

# Refuse to hand over an .ipa that is not distribution-signed for this bundle and build.
work="$(mktemp -d)"
unzip -q "$final" -d "$work"
app="$(ls -d "$work"/Payload/*.app)"
authority="$(codesign -dvv "$app" 2>&1 | awk -F= '/^Authority=/ && !n++ {print $2}')"
plist() { /usr/libexec/PlistBuddy -c "Print :$1" "$app/Info.plist"; }
[[ "$authority" == "iPhone Distribution: CLOUDJET SOLUTIONS PTE. LTD. ($team)" ]] || { echo "Unexpected signer: $authority" >&2; exit 1; }
[[ "$(plist CFBundleIdentifier)" == "$bundle" ]] || { echo "Wrong bundle id" >&2; exit 1; }
[[ "$(plist CFBundleVersion)" == "$APP_BUILD_NUMBER" ]] || { echo "Wrong build number" >&2; exit 1; }
echo "Signed by: $authority"
echo "Version $(plist CFBundleShortVersionString) ($(plist CFBundleVersion)), $(plist CFBundleDisplayName)"
shasum -a 256 "$final"
