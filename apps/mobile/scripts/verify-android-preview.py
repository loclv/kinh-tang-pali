#!/usr/bin/env python3
"""Verify the actual APK before exposing a standalone Android preview artifact."""

import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import zipfile


ROOT = Path(__file__).resolve().parents[1]
PACKAGE = "io.github.streamentry.kinhtangpali.preview"
REMOTE_NOTIFICATION_COMPONENTS = (
    "expo.modules.notifications.service.ExpoFirebaseMessagingService",
    "com.google.firebase.iid.FirebaseInstanceIdReceiver",
    "com.google.firebase.messaging.FirebaseMessagingService",
    "com.google.firebase.components.ComponentDiscoveryService",
    "com.google.firebase.provider.FirebaseInitProvider",
)


def command(*args: str) -> str:
    result = subprocess.run(args, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    if result.returncode:
        raise RuntimeError(f"{Path(args[0]).name} failed ({result.returncode}):\n{result.stdout}")
    return result.stdout


def configured_website() -> str:
    override = os.environ.get("EXPO_PUBLIC_SITE_URL")
    if override:
        return override
    protocol = (ROOT.parents[1] / "src/lib/native/protocol.ts").read_text(encoding="utf-8")
    match = re.search(r"export const WEBSITE_URL = ['\"]([^'\"]+)['\"]", protocol)
    if not match:
        raise RuntimeError("The native protocol does not declare a website URL fallback.")
    return match.group(1)


def verify_signer(signature: str, fingerprint: str) -> None:
    # apksigner prints numbered signers, SDK ranges or scheme labels (V2 Signer:).
    # One certificate may appear in more than one range; every range must use
    # the exact expected key, including the certificate for older Androids.
    # Legacy numbered/range labels follow AOSP's check_target_files_signatures.py.
    counts = re.findall(r"^Number of signers: (\d+)\s*$", signature, re.MULTILINE)
    digests = re.findall(
        r"^(?:Signer (?:#\d+|\(minSdkVersion=[^\r\n]+\))|V\d+(?:\.\d+)? Signer:) certificate SHA-256 digest: ([0-9a-fA-F]{64})\s*$",
        signature, re.MULTILINE,
    )
    if counts != ["1"] or {digest.lower() for digest in digests} != {fingerprint.lower()}:
        raise RuntimeError(
            f"APK must use exactly the generated Expo template's public debug key. "
            f"Expected {fingerprint}; observed {digests}; signer counts {counts}."
        )


def verify_local_notification_manifest(badging: str, manifest: str) -> None:
    if "com.google.android.c2dm.permission.RECEIVE" in badging:
        raise RuntimeError("A local-reminder app must not request Firebase Cloud Messaging permission.")
    present = [name for name in REMOTE_NOTIFICATION_COMPONENTS if name in manifest]
    if present:
        raise RuntimeError(f"Remote Firebase notification components must be absent: {present}")
    if "expo.modules.notifications.service.NotificationsService" not in manifest:
        raise RuntimeError("Expo's local schedule/boot receiver is missing.")
    if "android.permission.RECEIVE_BOOT_COMPLETED" not in badging:
        raise RuntimeError("Android cannot restore local reminder schedules after reboot.")


def main() -> None:
    apk = ROOT / "android/app/build/outputs/apk/release/app-release.apk"
    sdk = Path(os.environ.get("ANDROID_HOME") or os.environ["ANDROID_SDK_ROOT"])
    candidates = [p for p in (sdk / "build-tools").iterdir() if (p / "apksigner").is_file()]
    if not candidates:
        raise RuntimeError("No Android build tools available to verify the APK")
    build_tools = max(candidates, key=lambda p: tuple(int(v) for v in re.findall(r"\d+", p.name)))
    signature = command(str(build_tools / "apksigner"), "verify", "--verbose", "--print-certs", str(apk))
    template_certificate = subprocess.check_output([
        "keytool", "-exportcert", "-keystore", str(ROOT / "android/app/debug.keystore"),
        "-alias", "androiddebugkey", "-storepass", "android",
    ])
    fingerprint = hashlib.sha256(template_certificate).hexdigest()
    print(signature, flush=True)
    print(f"Expected template certificate SHA-256: {fingerprint}", flush=True)
    verify_signer(signature, fingerprint)
    badging = command(str(build_tools / "aapt"), "dump", "badging", str(apk))
    print(badging, flush=True)
    manifest = command(str(build_tools / "aapt"), "dump", "xmltree", str(apk), "AndroidManifest.xml")
    verify_local_notification_manifest(badging, manifest)
    if f"package: name='{PACKAGE}'" not in badging:
        raise RuntimeError("Refusing to distribute a preview with a production package ID")
    if "application-debuggable" in badging:
        raise RuntimeError("Preview must use a release build with embedded JavaScript")
    if "android.permission.RECORD_AUDIO" in badging:
        raise RuntimeError("A listening-only app must not request microphone permission")
    if "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK" not in badging:
        raise RuntimeError("Background audio service capability is missing")
    with zipfile.ZipFile(apk) as archive:
        bundle = archive.getinfo("assets/index.android.bundle")
        if bundle.file_size < 100_000:
            raise RuntimeError("Embedded JavaScript bundle is missing or unexpectedly small")
        if any("text-database.zip" in name for name in archive.namelist()):
            raise RuntimeError("The runtime APK must not include an archive that needs first-launch extraction.")
        identity = json.loads((ROOT / "app-identity.json").read_text())
        database_root = ROOT / "src/offline-data"
        offline_manifest = json.loads((database_root / "manifest.json").read_text())
        offline_catalog = json.loads((database_root / "catalog.json").read_text())
        if offline_manifest.get("appVersion") != identity["version"]:
            raise RuntimeError("The static offline text modules do not match the app version.")
        catalog_count = sum(len(collection.get("documents", [])) for collection in offline_catalog.get("collections", []))
        if offline_manifest.get("collectionCount") != 5 or catalog_count != offline_manifest.get("documentCount"):
            raise RuntimeError("The offline JSON database does not cover all five Nikāyas.")
        text_files = list((database_root / "texts").rglob("*.json"))
        database_files = [path for path in database_root.rglob("*") if path.is_file()]
        if len(text_files) != offline_manifest["documentCount"]:
            raise RuntimeError("The static JSON modules do not contain every catalog text.")
        if any(path.suffix.lower() != ".json" for path in database_files):
            raise RuntimeError("The offline reader database must contain JSON files only.")
        registry = (ROOT / "src/offline-database.generated.ts").read_text()
        if 'require("./offline-data/texts/mn/mn1.json")' not in registry:
            raise RuntimeError("The Metro registry does not statically bundle the offline sutta modules.")
        abis = {name.split("/")[1] for name in archive.namelist() if name.startswith("lib/") and name.endswith(".so")}
        if abis != {"arm64-v8a", "x86_64"}:
            raise RuntimeError(f"Unexpected preview ABIs: {sorted(abis)}")
    output = ROOT / "build/preview"
    output.mkdir(parents=True, exist_ok=True)
    target = output / "kinh-tang-pali-preview.apk"
    shutil.copyfile(apk, target)
    checksum = hashlib.sha256(target.read_bytes()).hexdigest()
    (output / "SHA256SUMS").write_text(f"{checksum}  {target.name}\n", encoding="utf-8")
    metadata = {
        "commit": os.environ.get("GITHUB_SHA", command("git", "rev-parse", "HEAD").strip()),
        "package": PACKAGE,
        "website": configured_website(),
        "signing": "Expo template public debug key; preview only",
        "signingCertificateSha256": fingerprint,
        "architectures": sorted(abis),
        "embeddedJavaScriptBytes": bundle.file_size,
        "offlineTextDocuments": offline_manifest["documentCount"],
        "offlineTextSegments": offline_manifest["segmentCount"],
        "offlineDatabaseJsonFiles": len(database_files),
        "sha256": checksum,
    }
    (output / "build.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (output / "signature.txt").write_text(signature, encoding="utf-8")
    (output / "package.txt").write_text(badging, encoding="utf-8")
    (output / "README.txt").write_text(
        "Kinh Tạng Pāli — Android preview\n\n"
        "Standalone APK: no Expo login or Metro server required.\n"
        "Built from the commit in build.json; verify SHA256SUMS before installing.\n"
        "Uses the Expo template's public debug signing key. This is a test build,\n"
        "not a production or Play Store release. Install only from this repository.\n"
        "The .preview package keeps its data separate from a future production app.\n"
        "Export a JSON backup in the app before uninstalling or moving to another\n"
        "package/signing key. Pali, licensed English and project Vietnamese texts are compiled into the app as lazy JSON modules.\n"
        "No first-launch database download or extraction is needed.\n"
        "Audio is streamed and requires a network.\n"
        "Emulator checks cover launch and native navigation; physical-device audio,\n"
        "Bluetooth, interruptions and accessibility still need device validation.\n",
        encoding="utf-8",
    )
    print(json.dumps(metadata, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
