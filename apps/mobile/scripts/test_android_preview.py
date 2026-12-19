"""Exercise the APK verifier's signer identity check without an Android SDK."""

from pathlib import Path
import runpy
import tempfile
import time
import unittest
import xml.etree.ElementTree as ET
from types import SimpleNamespace
from unittest.mock import patch


verify_signer = runpy.run_path(str(Path(__file__).with_name("verify-android-preview.py")))["verify_signer"]
verify_local_notification_manifest = runpy.run_path(str(Path(__file__).with_name("verify-android-preview.py")))["verify_local_notification_manifest"]
smoke_module = runpy.run_path(str(Path(__file__).with_name("android-smoke.py")))
Smoke = smoke_module["Smoke"]
SmokeFailure = smoke_module["SmokeFailure"]
language_from_locales = smoke_module["language_from_locales"]
find_play_button_with_visible_info = smoke_module["find_play_button_with_visible_info"]
play_screenshot_files = runpy.run_path(str(Path(__file__).with_name("store_media.py")))["screenshot_files"]
asc_module = runpy.run_path(str(Path(__file__).with_name("store_asc.py")))
asc_locale_screenshots = asc_module["locale_screenshots"]
APP_STORE_VERSION = asc_module["VERSION"]
play_listing_screenshots = runpy.run_path(str(Path(__file__).with_name("store_play.py")))["listing_screenshots"]
EXPECTED = "fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c"
OTHER = "0123456789abcdef" * 4


class LauncherRecoveryTests(unittest.TestCase):
    def test_only_waits_on_the_pixel_launcher_system_anr(self):
        smoke = Smoke.__new__(Smoke)
        smoke.report = {"emulator_recoveries": []}
        commands = []
        smoke.command = lambda *args, **kwargs: commands.append(args)
        root = ET.fromstring(
            '<hierarchy><node package="android" text="">'
            '<node package="android" text="Pixel Launcher isn&apos;t responding" '
            'class="android.widget.TextView" bounds="[133,1068][947,1131]" />'
            '<node package="android" text="Close app" class="android.widget.Button" '
            'bounds="[70,1170][1010,1296]" />'
            '<node package="android" text="Wait" class="android.widget.Button" '
            'bounds="[70,1296][1010,1422]" />'
            '</node></hierarchy>'
        )
        self.assertTrue(smoke.recover_launcher_anr(root))
        self.assertEqual(commands, [("shell", "input", "tap", "540", "1359")])
        self.assertEqual(len(smoke.report["emulator_recoveries"]), 1)

    def test_does_not_tap_when_no_pixel_launcher_anr_is_present(self):
        smoke = Smoke.__new__(Smoke)
        smoke.report = {"emulator_recoveries": []}
        commands = []
        smoke.command = lambda *args, **kwargs: commands.append(args)
        root = ET.fromstring(
            '<hierarchy><node package="android" text="">'
            '<node package="android" text="Wait" class="android.widget.Button" '
            'bounds="[70,1296][1010,1422]" />'
            '</node></hierarchy>'
        )
        self.assertFalse(smoke.recover_launcher_anr(root))
        self.assertEqual(commands, [])


class TapReliabilityTests(unittest.TestCase):
    def make_smoke(self, roots):
        smoke = Smoke.__new__(Smoke)
        smoke.args = SimpleNamespace(package="app")
        smoke.deadline = time.monotonic() + 5
        smoke.report = {"emulator_recoveries": []}
        pending = iter(roots)
        smoke.dump = lambda cleanup=False: next(pending)
        commands = []
        smoke.command = lambda *args, **kwargs: commands.append(args)
        return smoke, commands

    def test_tap_retries_a_fresh_tree_until_target_bounds_are_available(self):
        no_bounds = ET.fromstring(
            '<hierarchy><node package="app" text="">'
            '<node package="app" text="Settings and backup" class="android.widget.Button" />'
            '</node></hierarchy>'
        )
        visible = ET.fromstring(
            '<hierarchy><node package="app" text="">'
            '<node package="app" text="Settings and backup" class="android.widget.Button" '
            'bounds="[10,20][110,70]" />'
            '</node></hierarchy>'
        )
        smoke, commands = self.make_smoke([(no_bounds, b""), (visible, b"")])
        with patch("time.sleep"):
            smoke.tap(no_bounds, "Settings and backup")
        self.assertEqual(commands, [("shell", "input", "tap", "60", "45")])


    def test_tap_recovers_a_launcher_anr_then_uses_fresh_app_bounds(self):
        launcher = ET.fromstring(
            '<hierarchy><node package="android" text="">'
            '<node package="android" text="Pixel Launcher isn&apos;t responding" '
            'class="android.widget.TextView" bounds="[133,1068][947,1131]" />'
            '<node package="android" text="Wait" class="android.widget.Button" '
            'bounds="[70,1296][1010,1422]" />'
            '</node></hierarchy>'
        )
        app = ET.fromstring(
            '<hierarchy><node package="app" text="">'
            '<node package="app" text="Settings and backup" class="android.widget.Button" '
            'bounds="[10,20][110,70]" />'
            '</node></hierarchy>'
        )
        smoke, commands = self.make_smoke([(launcher, b""), (app, b"")])
        with patch("time.sleep"):
            smoke.tap(launcher, "Settings and backup")
        self.assertEqual(commands, [
            ("shell", "input", "tap", "540", "1359"),
            ("shell", "input", "tap", "60", "45"),
        ])
        self.assertEqual(len(smoke.report["emulator_recoveries"]), 1)

    def test_wait_for_tappable_rejects_a_clipped_control_until_it_is_revealed(self):
        clipped = ET.fromstring(
            '<hierarchy><node package="app" text="">'
            '<node package="app" text="Show audio details" class="android.widget.Button" '
            'bounds="[10,2330][500,2337]" />'
            '</node></hierarchy>'
        )
        visible = ET.fromstring(
            '<hierarchy><node package="app" text="">'
            '<node package="app" text="Show audio details" class="android.widget.Button" '
            'bounds="[10,200][500,300]" />'
            '</node></hierarchy>'
        )
        smoke, _ = self.make_smoke([(clipped, b""), (visible, b"")])
        smoke.assert_alive = lambda: None
        smoke.report["checks"] = []
        snapshots = []
        smoke.snapshot = lambda name, xml, cleanup=False: snapshots.append((name, xml))
        with patch("time.sleep"):
            root = smoke.wait_for_tappable("audio-details", "Show audio details")
        self.assertIs(root, visible)
        self.assertEqual([entry[0] for entry in snapshots], ["audio-details"])
        self.assertEqual(smoke.report["checks"][0]["bounds"], [10, 200, 500, 300])

    def test_tap_observed_uses_recent_verified_bounds_without_another_dump(self):
        visible = ET.fromstring(
            '<hierarchy><node package="app" text="">'
            '<node package="app" text="" content-desc="Play" class="android.widget.Button" '
            'bounds="[10,20][110,70]" />'
            '</node></hierarchy>'
        )
        smoke, commands = self.make_smoke([])
        smoke.tap_observed(visible, "Play")
        self.assertEqual(commands, [("shell", "input", "tap", "60", "45")])


class ProcessCheckTests(unittest.TestCase):
    def make_smoke(self, responses):
        smoke = Smoke.__new__(Smoke)
        smoke.args = SimpleNamespace(package="app")
        pending = iter(responses)

        def command(*args, **kwargs):
            response = next(pending)
            if isinstance(response, SmokeFailure):
                raise response
            return response

        smoke.command = command
        return smoke

    def test_retries_a_transient_adb_pidof_timeout(self):
        smoke = self.make_smoke([SmokeFailure("ADB command timed out after 10.0s"), b"1234"])
        with patch("time.sleep"):
            smoke.assert_alive()

    def test_retries_pidof_exit_one_until_app_process_starts(self):
        smoke = self.make_smoke([
            SmokeFailure("ADB command failed (1): shell pidof -s app"), b"1234",
        ])
        with patch("time.sleep"):
            smoke.assert_alive()

    def test_persistent_adb_timeouts_are_not_reported_as_a_confirmed_app_exit(self):
        smoke = self.make_smoke([
            SmokeFailure("ADB command timed out after 10.0s"),
            SmokeFailure("ADB command timed out after 10.0s"),
        ])
        with patch("time.sleep"), self.assertRaisesRegex(SmokeFailure, "Could not confirm app process app through ADB"):
            smoke.assert_alive()

    def test_repeated_empty_pidof_responses_fail_closed(self):
        smoke = self.make_smoke([b""] * 12)
        with patch("time.sleep"), self.assertRaisesRegex(SmokeFailure, "pidof returned no process ID"):
            smoke.assert_alive()


class ExternalSurfaceTests(unittest.TestCase):
    @staticmethod
    def root(package, labels):
        label_nodes = "".join(
            f'<node package="{package}" text="{label}" bounds="[10,20][210,70]" />'
            for label in labels
        )
        return ET.fromstring(
            f'<hierarchy><node package="{package}" text="" bounds="[0,0][500,800]">'
            f'{label_nodes}</node></hierarchy>'
        )

    def make_smoke(self, roots, activities):
        smoke = Smoke.__new__(Smoke)
        smoke.args = SimpleNamespace(package="app", timeout=5)
        smoke.deadline = time.monotonic() + 5
        smoke.report = {"checks": [], "emulator_recoveries": []}
        pending_roots, pending_activities = iter(roots), iter(activities)
        commands, screenshots, snapshots = [], [], []

        def command(*args, **kwargs):
            if args[:3] == ("shell", "dumpsys", "activity"):
                return next(pending_activities).encode()
            commands.append(args)
            return b""

        smoke.command = command
        smoke.dump = lambda cleanup=False: (next(pending_roots), b"<hierarchy />")
        smoke.assert_alive = lambda: None
        smoke.recover_launcher_anr = lambda root: False
        smoke.screenshot = lambda name, cleanup=False: screenshots.append(name)
        smoke.snapshot = lambda name, xml, cleanup=False: snapshots.append(name)
        return smoke, commands, screenshots, snapshots

    def test_waits_for_external_activity_before_dismissing_and_returns_to_app(self):
        app = self.root("app", ["Settings &amp; backup", "Backup"])
        external = self.root("com.google.android.documentsui", ["Recent"])
        smoke, commands, screenshots, snapshots = self.make_smoke(
            [external, app],
            [
                "topResumedActivity=com.google.android.documentsui/.files.FilesActivity",
                "topResumedActivity=app/.MainActivity",
            ],
        )
        with patch("time.sleep"):
            result = smoke.dismiss_external_surface(
                "settings-restored", "Settings & backup", "Backup", external_name="document-picker", timeout=2,
            )
        self.assertIs(result, app)
        self.assertEqual(commands, [("shell", "input", "keyevent", "KEYCODE_BACK")])
        self.assertEqual(screenshots, ["document-picker"])
        self.assertEqual(snapshots, ["settings-restored"])

    def test_waits_while_app_is_foreground_and_does_not_back_out_before_picker_opens(self):
        app_without_labels = self.root("app", ["Loading"])
        app = self.root("app", ["Settings &amp; backup", "Backup"])
        external = self.root("com.google.android.intentresolver", ["Share with"])
        smoke, commands, screenshots, snapshots = self.make_smoke(
            [app_without_labels, external, app],
            [
                "topResumedActivity=app/.MainActivity",
                "topResumedActivity=com.google.android.intentresolver/.ChooserActivity",
                "topResumedActivity=app/.MainActivity",
            ],
        )
        with patch("time.sleep"):
            result = smoke.dismiss_external_surface(
                "settings-restored", "Settings & backup", "Backup", external_name="share-sheet", timeout=2,
            )
        self.assertIs(result, app)
        self.assertEqual(commands, [("shell", "input", "keyevent", "KEYCODE_BACK")])
        self.assertEqual(screenshots, ["share-sheet"])
        self.assertEqual(snapshots, ["settings-restored"])

    def test_external_screenshot_timeout_does_not_prevent_back_or_restore(self):
        external = self.root("com.google.android.documentsui", ["Recent"])
        app = self.root("app", ["Settings &amp; backup", "Backup"])
        smoke, commands, _, snapshots = self.make_smoke(
            [external, app],
            [
                "topResumedActivity=com.google.android.documentsui/.files.FilesActivity",
                "topResumedActivity=app/.MainActivity",
            ],
        )

        def failed_screenshot(*args, **kwargs):
            raise SmokeFailure("ADB command timed out after 30.0s: exec-out screencap -p")

        smoke.screenshot = failed_screenshot
        with patch("time.sleep"):
            result = smoke.dismiss_external_surface(
                "settings-restored", "Settings & backup", "Backup", external_name="document-picker", timeout=2,
            )
        self.assertIs(result, app)
        self.assertEqual(commands, [("shell", "input", "keyevent", "KEYCODE_BACK")])
        self.assertEqual(snapshots, ["settings-restored"])
        self.assertEqual(smoke.report["screenshot_failures"][0]["name"], "document-picker")


class AppStoreReviewReplacementTests(unittest.TestCase):
    def test_cancels_only_the_expected_one_item_waiting_submission(self):
        item = {"id": "old-item", "relationships": {
            "appStoreVersion": {"data": {"type": "appStoreVersions", "id": "version-id"}},
        }}
        version = {
            "id": "version-id", "type": "appStoreVersions",
            "attributes": {"versionString": APP_STORE_VERSION, "appStoreState": "WAITING_FOR_REVIEW"},
        }
        replacement = {"data": [{
            "id": "build-9", "attributes": {"version": "9", "processingState": "VALID"},
            "relationships": {"preReleaseVersion": {"data": {"type": "preReleaseVersions", "id": "pre-release"}}},
        }], "included": [{
            "id": "pre-release", "type": "preReleaseVersions", "attributes": {"version": APP_STORE_VERSION},
        }]}
        pending = {"data": [{"id": "submission", "attributes": {"state": "WAITING_FOR_REVIEW"}}]}
        calls = []
        reads = []
        def get(path):
            reads.append(path)
            if path.startswith("/v1/builds?filter[app]=app&filter[version]=9"):
                return replacement
            if path.startswith("/v1/apps/app/reviewSubmissions?"):
                return pending
            if path.endswith("items?include=appStoreVersion&limit=200"):
                return {"data": [item], "included": [version]}
            if path == "/v1/appStoreVersions/version-id/build":
                return {"data": {"type": "builds", "id": "build-8"}}
            if path == "/v1/builds/build-8":
                return {"data": {"attributes": {"version": "8"}}}
            if path.endswith("items?limit=200"):
                return {"data": [item]}
            if path == "/v1/reviewSubmissions/submission":
                return {"data": {"attributes": {"state": "COMPLETE"}}}
            if path == "/v1/appStoreVersions/version-id":
                return {"data": {"attributes": {"appStoreState": "DEVELOPER_REJECTED"}}}
            raise AssertionError(f"unexpected API read {path}")

        def request(method, path, body=None, ok=(200, 201, 204)):
            calls.append((method, path, body))
            if method == "PATCH" and path == "/v1/reviewSubmissions/submission":
                self.assertEqual(body, {"data": {
                    "type": "reviewSubmissions", "id": "submission", "attributes": {"canceled": True},
                }})
                return {"data": {"attributes": {"state": "COMPLETE"}}}
            raise AssertionError(f"unexpected API mutation {method} {path}")

        module_globals = asc_module["replace_pending_review_build"].__globals__
        old_get, old_request = module_globals["get"], module_globals["request"]
        try:
            module_globals["get"], module_globals["request"] = get, request
            asc_module["replace_pending_review_build"]("app", "8", "9")
        finally:
            module_globals["get"], module_globals["request"] = old_get, old_request
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][:2], ("PATCH", "/v1/reviewSubmissions/submission"))
        self.assertIn("/v1/appStoreVersions/version-id/build", reads)

    def test_requires_a_valid_higher_replacement_build_before_any_deletion(self):
        module_globals = asc_module["replace_pending_review_build"].__globals__
        old_get, old_request = module_globals["get"], module_globals["request"]
        calls = []
        try:
            module_globals["get"] = lambda path: {"data": []}
            module_globals["request"] = lambda *args, **kwargs: calls.append(args)
            with self.assertRaisesRegex(RuntimeError, "replacement build 9 is not processed"):
                asc_module["replace_pending_review_build"]("app", "8", "9")
        finally:
            module_globals["get"], module_globals["request"] = old_get, old_request
        self.assertEqual(calls, [])

    def test_refuses_to_cancel_a_review_submission_with_other_items(self):
        item = {"id": "old-item", "relationships": {
            "appStoreVersion": {"data": {"type": "appStoreVersions", "id": "version-id"}},
        }}
        other = {"id": "other-item"}
        version = {"id": "version-id", "type": "appStoreVersions", "attributes": {"versionString": APP_STORE_VERSION}}
        replacement = {"data": [{
            "id": "build-9", "attributes": {"version": "9", "processingState": "VALID"},
            "relationships": {"preReleaseVersion": {"data": {"type": "preReleaseVersions", "id": "pre-release"}}},
        }], "included": [{
            "id": "pre-release", "type": "preReleaseVersions", "attributes": {"version": APP_STORE_VERSION},
        }]}
        mutations = []

        def get(path):
            if path.startswith("/v1/builds?filter[app]=app&filter[version]=9"):
                return replacement
            if path.startswith("/v1/apps/app/reviewSubmissions?"):
                return {"data": [{"id": "submission", "attributes": {"state": "WAITING_FOR_REVIEW"}}]}
            if path.endswith("items?include=appStoreVersion&limit=200"):
                return {"data": [item, other], "included": [version]}
            if path == "/v1/appStoreVersions/version-id/build":
                return {"data": {"id": "build-8"}}
            if path == "/v1/builds/build-8":
                return {"data": {"attributes": {"version": "8"}}}
            if path.endswith("items?limit=200"):
                return {"data": [item, other]}
            raise AssertionError(f"unexpected API read {path}")

        module_globals = asc_module["replace_pending_review_build"].__globals__
        old_get, old_request = module_globals["get"], module_globals["request"]
        try:
            module_globals["get"] = get
            module_globals["request"] = lambda *args, **kwargs: mutations.append(args)
            with self.assertRaisesRegex(RuntimeError, "contains other items"):
                asc_module["replace_pending_review_build"]("app", "8", "9")
        finally:
            module_globals["get"], module_globals["request"] = old_get, old_request
        self.assertEqual(mutations, [])

    def test_keeps_review_item_when_current_version_has_no_build(self):
        item = {"id": "old-item", "relationships": {
            "appStoreVersion": {"data": {"type": "appStoreVersions", "id": "version-id"}},
        }}
        version = {"id": "version-id", "type": "appStoreVersions", "attributes": {"versionString": APP_STORE_VERSION}}
        replacement = {"data": [{
            "id": "build-9", "attributes": {"version": "9", "processingState": "VALID"},
            "relationships": {"preReleaseVersion": {"data": {"type": "preReleaseVersions", "id": "pre-release"}}},
        }], "included": [{
            "id": "pre-release", "type": "preReleaseVersions", "attributes": {"version": APP_STORE_VERSION},
        }]}
        reads = []
        mutations = []

        def get(path):
            reads.append(path)
            if path.startswith("/v1/builds?filter[app]=app&filter[version]=9"):
                return replacement
            if path.startswith("/v1/apps/app/reviewSubmissions?"):
                return {"data": [{"id": "submission", "attributes": {"state": "WAITING_FOR_REVIEW"}}]}
            if path.endswith("items?include=appStoreVersion&limit=200"):
                return {"data": [item], "included": [version]}
            if path == "/v1/appStoreVersions/version-id/build":
                return {"data": None}
            raise AssertionError(f"unexpected API read {path}")

        module_globals = asc_module["replace_pending_review_build"].__globals__
        old_get, old_request = module_globals["get"], module_globals["request"]
        try:
            module_globals["get"] = get
            module_globals["request"] = lambda *args, **kwargs: mutations.append(args)
            with self.assertRaisesRegex(RuntimeError, "has no attached build"):
                asc_module["replace_pending_review_build"]("app", "8", "9")
        finally:
            module_globals["get"], module_globals["request"] = old_get, old_request
        self.assertIn("/v1/appStoreVersions/version-id/build", reads)
        self.assertEqual(mutations, [])


class LanguageSmokeTests(unittest.TestCase):
    def test_first_supported_device_language_is_selected(self):
        self.assertEqual(language_from_locales("vi-VN,en-US"), "vi")
        self.assertEqual(language_from_locales("fr-FR,en-US"), "en")
        self.assertEqual(language_from_locales("fr-FR"), "en")
        self.assertEqual(language_from_locales(""), "en")

    def test_audio_version_controls_are_found_in_both_ui_languages(self):
        for play, details in (("Play", "Show details for"), ("Phát", "Xem thông tin")):
            with self.subTest(language=play):
                root = ET.fromstring(
                    '<hierarchy><node package="app" text="">'
                    f'<node package="app" text="" content-desc="{play} Vietnamese 2026" '
                    'class="android.widget.Button" bounds="[10,20][500,90]" />'
                    f'<node package="app" text="" content-desc="{details} Vietnamese 2026" '
                    'class="android.view.View" bounds="[10,100][500,150]" />'
                    '</node></hierarchy>'
                )
                button = find_play_button_with_visible_info(root, "app", play, details)
                self.assertIsNotNone(button)

    def test_play_screenshots_use_locale_specific_sets_with_legacy_fallback(self):
        with tempfile.TemporaryDirectory() as temporary:
            media = Path(temporary)
            root = media / "android-phone"
            root.mkdir()
            (root / "01-legacy.png").touch()
            (root / "02-legacy.png").touch()
            vi = root / "vi"
            en = root / "en-US"
            vi.mkdir()
            en.mkdir()
            (vi / "01-home.png").touch()
            (vi / "02-reader.png").touch()
            (en / "01-home.png").touch()
            (en / "02-reader.png").touch()
            self.assertEqual([p.name for p in play_screenshot_files(media, "android-phone", "vi")], ["01-home.png", "02-reader.png"])
            self.assertEqual([p.name for p in play_screenshot_files(media, "android-phone", "en-US")], ["01-home.png", "02-reader.png"])
            self.assertEqual([p.name for p in play_screenshot_files(media, "android-phone", "fr")], ["01-legacy.png", "02-legacy.png"])

    def test_play_uploader_maps_english_listing_to_en_us_screenshots(self):
        with tempfile.TemporaryDirectory() as temporary:
            media = Path(temporary)
            for locale in ("vi", "en-US"):
                folder = media / "android-phone" / locale
                folder.mkdir(parents=True)
                (folder / f"01-{locale}.png").touch()
                (folder / f"02-{locale}.png").touch()
            self.assertEqual([p.name for p in play_listing_screenshots(media, "android-phone", "vi")],
                             ["01-vi.png", "02-vi.png"])
            self.assertEqual([p.name for p in play_listing_screenshots(media, "android-phone", "en")],
                             ["01-en-US.png", "02-en-US.png"])

    def test_app_store_screenshots_use_each_locale_and_keep_ten_images(self):
        with tempfile.TemporaryDirectory() as temporary:
            media = Path(temporary)
            for locale, prefix in (("vi", "vi"), ("en", "en")):
                folder = media / "ios-iphone-6.9" / locale
                folder.mkdir(parents=True)
                for index in range(1, 12):
                    (folder / f"{index:02}-{prefix}.png").touch()
            self.assertEqual(len(asc_locale_screenshots(media, "ios-iphone-6.9", "vi")), 10)
            self.assertTrue(all(path.name.endswith("-vi.png") for path in asc_locale_screenshots(media, "ios-iphone-6.9", "vi")))
            self.assertTrue(all(path.name.endswith("-en.png") for path in asc_locale_screenshots(media, "ios-iphone-6.9", "en-US")))
            with self.assertRaises(RuntimeError):
                asc_locale_screenshots(media, "ios-iphone-6.9", "fr-FR")


class SignerVerificationTests(unittest.TestCase):
    def test_local_notifications_keep_scheduled_delivery_without_firebase_push(self):
        badging = "uses-permission: name='android.permission.RECEIVE_BOOT_COMPLETED'"
        manifest = "receiver expo.modules.notifications.service.NotificationsService"
        verify_local_notification_manifest(badging, manifest)

    def test_local_notification_manifest_rejects_remote_firebase_wiring(self):
        with self.assertRaisesRegex(RuntimeError, "Firebase Cloud Messaging"):
            verify_local_notification_manifest(
                "uses-permission: name='com.google.android.c2dm.permission.RECEIVE'",
                "expo.modules.notifications.service.NotificationsService",
            )
        with self.assertRaisesRegex(RuntimeError, "Firebase notification components"):
            verify_local_notification_manifest(
                "uses-permission: name='android.permission.RECEIVE_BOOT_COMPLETED'",
                "expo.modules.notifications.service.NotificationsService "
                "com.google.firebase.messaging.FirebaseMessagingService",
            )

    def test_scheme_label_from_the_actual_android_build_matches(self):
        verify_signer(
            "Verifies\nVerified using v2 scheme (APK Signature Scheme v2): true\n"
            "Number of signers: 1\n"
            "V2 Signer: certificate DN: CN=Android Debug, OU=Android, O=Unknown\n"
            f"V2 Signer: certificate SHA-256 digest: {EXPECTED}\n"
            f"V2 Signer: public key SHA-256 digest: {OTHER}\n",
            EXPECTED,
        )

    def test_scheme_labels_still_reject_a_different_key(self):
        with self.assertRaises(RuntimeError):
            verify_signer(
                "Number of signers: 1\n"
                f"V2 Signer: certificate SHA-256 digest: {OTHER}\n",
                EXPECTED,
            )

    def test_numbered_signer_matches_the_expected_certificate(self):
        verify_signer(
            "Verifies\nNumber of signers: 1\n"
            f"Signer #1 certificate SHA-256 digest: {EXPECTED.upper()}\n"
            f"Signer #1 public key SHA-256 digest: {OTHER}\n",
            EXPECTED,
        )

    def test_sdk_ranges_may_repeat_the_same_certificate(self):
        verify_signer(
            "Verifies\nNumber of signers: 1\n"
            f"Signer (minSdkVersion=24, maxSdkVersion=32) certificate SHA-256 digest: {EXPECTED}\n"
            f"Signer (minSdkVersion=33, maxSdkVersion=2147483647) certificate SHA-256 digest: {EXPECTED}\n",
            EXPECTED,
        )

    def test_a_different_certificate_in_any_sdk_range_is_rejected(self):
        with self.assertRaises(RuntimeError):
            verify_signer(
                "Number of signers: 1\n"
                f"Signer (minSdkVersion=24, maxSdkVersion=32) certificate SHA-256 digest: {EXPECTED}\n"
                f"Signer (minSdkVersion=33, maxSdkVersion=2147483647) certificate SHA-256 digest: {OTHER}\n",
                EXPECTED,
            )

    def test_missing_or_non_certificate_digests_are_rejected(self):
        for detail in [
            "",
            f"Signer #1 public key SHA-256 digest: {EXPECTED}\n",
            f"Source Stamp Signer certificate SHA-256 digest: {EXPECTED}\n",
            f"Signer #1 certificate SHA-256 digest: {EXPECTED[:-1]}\n",
            f"Signer #1 certificate SHA-256 digest: {EXPECTED}0\n",
        ]:
            with self.subTest(detail=detail), self.assertRaises(RuntimeError):
                verify_signer("Number of signers: 1\n" + detail, EXPECTED)

    def test_multiple_signers_are_rejected_even_with_identical_certificates(self):
        with self.assertRaises(RuntimeError):
            verify_signer(
                "Number of signers: 2\n"
                f"Signer #1 certificate SHA-256 digest: {EXPECTED}\n"
                f"Signer #2 certificate SHA-256 digest: {EXPECTED}\n",
                EXPECTED,
            )


if __name__ == "__main__":
    unittest.main()
