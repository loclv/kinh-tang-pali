"""Exercise the APK verifier's signer identity check without an Android SDK."""

from pathlib import Path
import runpy
import tempfile
import unittest
import xml.etree.ElementTree as ET


verify_signer = runpy.run_path(str(Path(__file__).with_name("verify-android-preview.py")))["verify_signer"]
Smoke = runpy.run_path(str(Path(__file__).with_name("android-smoke.py")))["Smoke"]
language_from_locales = runpy.run_path(str(Path(__file__).with_name("android-smoke.py")))["language_from_locales"]
find_play_button_with_visible_info = runpy.run_path(str(Path(__file__).with_name("android-smoke.py")))["find_play_button_with_visible_info"]
play_screenshot_files = runpy.run_path(str(Path(__file__).with_name("store_media.py")))["screenshot_files"]
asc_locale_screenshots = runpy.run_path(str(Path(__file__).with_name("store_asc.py")))["locale_screenshots"]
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
