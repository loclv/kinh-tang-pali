#!/usr/bin/env python3
"""Exercise an installed Android preview through its real native UI.

Run from apps/mobile after adb install:
    python3 scripts/android-smoke.py --output build/smoke

No Metro server, account, or test hooks are required. The offline text checks use
the bundle-backed JSON database; the background auto-next check streams audio and
requires network access. Existing app data is preserved unless --clear-app-data is
passed for the isolated preview package. Every command and UI wait has a timeout.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import traceback
import unicodedata
import xml.etree.ElementTree as ET
from datetime import datetime, timezone


class SmokeFailure(RuntimeError):
    pass


def normalized(value: str) -> str:
    return " ".join(unicodedata.normalize("NFC", value).split()).casefold()


def clock_seconds(value: str) -> int | None:
    parts = value.strip().split(":")
    if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit() and len(parts[1]) == 2:
        return int(parts[0]) * 60 + int(parts[1])
    if len(parts) == 3 and all(part.isdigit() for part in parts) and len(parts[1]) == 2 and len(parts[2]) == 2:
        return int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])
    return None


def player_times(root: ET.Element, package: str) -> tuple[int, int] | None:
    values = []
    for node in native_nodes(root, package):
        value = node.get("text", "").strip()
        seconds = clock_seconds(value)
        rectangle = bounds(node)
        if seconds is not None and rectangle:
            values.append((rectangle[1], rectangle[0], seconds))
    values.sort()
    # The player renders elapsed time and duration side by side beneath its
    # seek slider. They are the last pair on that row in the native tree.
    for left, right in zip(values, values[1:]):
        if abs(left[0] - right[0]) <= 20 and right[1] > left[1]:
            return left[2], right[2]
    return None


def find_accessibility_prefix(root: ET.Element, package: str, prefix: str) -> ET.Element | None:
    wanted = normalized(prefix)
    matches = []
    for node in native_nodes(root, package):
        rectangle = bounds(node)
        label = normalized(node.get("content-desc", ""))
        if not rectangle or not label.startswith(wanted + " "):
            continue
        left, top, right, bottom = rectangle
        matches.append(((right - left) * (bottom - top), node))
    return min(matches, key=lambda item: item[0])[1] if matches else None


def find_play_button_with_visible_info(root: ET.Element, package: str, play_label: str, info_label: str) -> ET.Element | None:
    for node in native_nodes(root, package):
        label = node.get("content-desc", "")
        if not normalized(label).startswith(normalized(play_label) + " "):
            continue
        version = label[len(play_label) + 1:]
        details = f"{info_label} {version}"
        if find_label(root, package, details) is not None:
            return node
    return None


LANGUAGE_COPY = {
    "en": {
        "home_title": "Read", "home_tab": "Home", "settings": "Settings and backup", "open_library": "Open library",
        "saved": "Saved", "offline": "offline", "audio_online": "Audio · internet required",
        "no_progress": "No progress yet", "choose_sutta": "Choose a sutta", "settings_title": "Settings & backup",
        "daily_title": "Today's reading", "daily_subtitle": "Short sutta · offline",
        "language": "Language", "backup": "Backup", "offline_heading": "Offline", "export": "Export",
        "reminder": "Daily reminder", "reminder_toggle": "Enable daily reminder",
        "reminder_choose_title": "Choose a quiet time", "reminder_evening": "Evening", "reminder_time": "8:30 PM", "reminder_at": "Every day · 8:30 PM",
        "import": "Import", "current_vi_online": "Other Vietnamese text: web only; rights unconfirmed.",
        "english": "English", "vietnamese": "Tiếng Việt", "english_selected": "English interface selected",
        "vietnamese_selected": "Vietnamese interface selected", "close_settings": "Close settings",
        "library_title": "Five Nikāyas", "library_search": "Search all sutta text",
        "search_placeholder": "Search Pāli, English, or Vietnamese", "clear_search": "Clear search",
        "middle_discourses": "Middle Discourses", "sutta_text": "Sutta text",
        "sutta_title": "The Root of All Things", "reader_layer": "English", "english_content": "So I have heard.", "listen": "Listen", "share_sutta": "Share this sutta",
        "next_track_title": "Heirs in the Teaching",
        "bookmarks": "Bookmarks", "recent": "Recent", "audio_header": "AUDIO", "play": "Play",
        "audio_mn2_title": "All the Defilements",
        "show_details_prefix": "Show details for", "hide_details_prefix": "Hide details for",
        "listening": "Now playing", "playback_position": "Playback position", "auto_next": "Auto-next",
        "auto_next_toggle": "Automatically play the next audio track", "pause": "Pause",
        "queue_marker": "Next:", "playback_rate": "Playback speed 1.15×",
        "continue_reading_prefix": "Continue reading",
        "note_local": "On this device · in backups.", "note_placeholder": "Write a note…",
        "share_note_page": "Share sutta page",
    },
    "vi": {
        "home_title": "Đọc", "home_tab": "Trang chủ", "settings": "Cài đặt và sao lưu", "open_library": "Mở thư viện",
        "saved": "Đã lưu", "offline": "ngoại tuyến", "audio_online": "Audio · cần mạng",
        "no_progress": "Chưa có tiến độ", "choose_sutta": "Chọn bài", "settings_title": "Cài đặt & sao lưu",
        "daily_title": "Bài đọc hôm nay", "daily_subtitle": "Bài kinh ngắn · ngoại tuyến",
        "language": "Ngôn ngữ", "backup": "Sao lưu", "offline_heading": "Ngoại tuyến", "export": "Xuất",
        "reminder": "Nhắc hằng ngày", "reminder_toggle": "Bật nhắc hằng ngày",
        "reminder_choose_title": "Chọn giờ nhắc nhẹ nhàng", "reminder_evening": "Buổi tối", "reminder_time": "20:30", "reminder_at": "Mỗi ngày · 20:30",
        "import": "Nhập", "current_vi_online": "Việt hiện hành: chỉ trên web (chưa rõ quyền phân phối).",
        "english": "English", "vietnamese": "Tiếng Việt", "english_selected": "Đã chọn giao diện tiếng Anh",
        "vietnamese_selected": "Đã chọn giao diện tiếng Việt", "close_settings": "Đóng cài đặt",
        "library_title": "Năm bộ Nikāya", "library_search": "Tìm trong toàn bộ kinh văn",
        "search_placeholder": "Tìm Pāli, English, Việt", "clear_search": "Xóa từ khóa", "middle_discourses": "Trung Bộ",
        "sutta_text": "Kinh văn",
        "sutta_title": "Kinh Pháp Môn Căn Bản", "reader_layer": "Việt 2026", "listen": "Nghe", "share_sutta": "Chia sẻ bài kinh",
        "next_track_title": "Kinh Thừa Tự Pháp",
        "bookmarks": "Dấu trang", "recent": "Gần đây", "audio_header": "BẢN NGHE", "play": "Phát",
        "audio_mn2_title": "Kinh Tất Cả Các Lậu Hoặc",
        "show_details_prefix": "Xem thông tin", "hide_details_prefix": "Ẩn thông tin",
        "listening": "Đang nghe", "playback_position": "Vị trí phát", "auto_next": "Tự chuyển",
        "auto_next_toggle": "Tự chuyển sang bài nghe kế tiếp", "pause": "Tạm dừng",
        "queue_marker": "Tiếp theo:", "playback_rate": "Tốc độ 1.15×",
        "continue_reading_prefix": "Đọc tiếp",
        "note_local": "Lưu trên máy · trong bản sao lưu.", "note_placeholder": "Ghi chú…",
        "share_note_page": "Chia sẻ trang kinh",
    },
}


def language_from_locales(value: str) -> str:
    for tag in re.split(r"[,;:]", value):
        code = tag.strip().replace("_", "-").split("-", 1)[0].lower()
        if code in ("en", "vi"):
            return code
    return "en"


def bounds(node: ET.Element) -> tuple[int, int, int, int] | None:
    match = re.fullmatch(r"\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]", node.get("bounds", ""))
    if not match:
        return None
    left, top, right, bottom = map(int, match.groups())
    return (left, top, right, bottom) if right > left and bottom > top else None


def native_nodes(root: ET.Element, package: str):
    # Assertions and taps must stay inside this app's native accessibility tree.
    if root.tag == "node" and root.get("package") == package and root.get("visible-to-user") != "false":
        yield root
    for child in root:
        yield from native_nodes(child, package)


def find_label(root: ET.Element, package: str, label: str) -> ET.Element | None:
    wanted = normalized(label)
    matches = []
    for node in native_nodes(root, package):
        rectangle = bounds(node)
        if not rectangle or node.get("enabled") == "false":
            continue
        labels = [normalized(node.get(key, "")) for key in ("text", "content-desc")]
        if not any(wanted in value for value in labels):
            continue
        left, top, right, bottom = rectangle
        # Prefer an exact text/accessibility label, then the smallest matching
        # element. A Text child is tappable at the same point as its Pressable.
        matches.append((wanted not in labels, (right - left) * (bottom - top), node))
    return min(matches, key=lambda item: item[:2])[2] if matches else None


EXTERNAL_SURFACE_PACKAGES = (
    "com.android.documentsui", "com.google.android.documentsui",
    "com.android.intentresolver", "com.google.android.intentresolver",
    "com.android.chooser", "com.android.permissioncontroller",
    "com.google.android.permissioncontroller",
)


def crash_marker(log: str, package: str) -> str | None:
    escaped = re.escape(package)
    patterns = [
        rf"AndroidRuntime.*\bProcess:\s*{escaped}(?=[:,\s]|$)",
        rf">>>\s*{escaped}(?=[:\s]).*<<<",
        rf"\bANR in {escaped}(?=[:\s(]|$)",
    ]
    for line in log.splitlines():
        if any(re.search(pattern, line) for pattern in patterns):
            return line
    return None


class Smoke:
    def __init__(self, args: argparse.Namespace):
        self.args = args
        self.output = Path(args.output).resolve()
        self.output.mkdir(parents=True, exist_ok=True)
        self.deadline = time.monotonic() + args.timeout
        self.serial = args.serial or os.environ.get("ANDROID_SERIAL")
        self.language = "en"
        self.device_locale = ""
        self.connected = False
        self.airplane_enabled = False
        self.logcat = None
        self.logfile = None
        self.report = {
            "package": args.package,
            "started_at": datetime.now(timezone.utc).isoformat(),
            "status": "running",
            "checks": [],
            "emulator_recoveries": [],
            "scope": "Offline read/search/bookmark/share checks" + (" only." if args.offline_only else ", then online background audio auto-next from MN2 to MN3."),
            "fresh_app_data_cleared": False,
        }

    def command(self, *arguments: str, timeout: float = 15, cleanup: bool = False, binary: bool = False) -> bytes:
        remaining = self.deadline - time.monotonic()
        if not cleanup and remaining <= 0:
            raise SmokeFailure(f"Smoke exceeded its {self.args.timeout}-second interaction limit.")
        command = [self.args.adb]
        if self.serial:
            command.extend(["-s", self.serial])
        command.extend(arguments)
        limit = timeout if cleanup else max(0.1, min(timeout, remaining))
        try:
            result = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=limit)
        except subprocess.TimeoutExpired as error:
            raise SmokeFailure(f"ADB command timed out after {limit:.1f}s: {' '.join(arguments)}") from error
        with (self.output / "commands.log").open("a", encoding="utf-8") as trace:
            trace.write(f"$ {' '.join(command)}\nexit={result.returncode}\n")
            trace.write(f"<{len(result.stdout)} bytes>\n" if binary else result.stdout.decode("utf-8", errors="replace")[:2000] + "\n")
            trace.write(result.stderr.decode("utf-8", errors="replace")[:2000] + "\n")
        if result.returncode:
            detail = (result.stderr + result.stdout).decode("utf-8", errors="replace")[:1000].strip()
            raise SmokeFailure(f"ADB command failed ({result.returncode}): {' '.join(arguments)}\n{detail}")
        return result.stdout

    def connect(self):
        if not self.serial:
            listing = self.command("devices", timeout=20).decode("utf-8", errors="replace")
            devices = [line.split()[0] for line in listing.splitlines() if len(line.split()) == 2 and line.split()[1] == "device"]
            if len(devices) != 1:
                raise SmokeFailure(f"Expected one ready Android device; found {len(devices)}. Pass --serial to select one.\n{listing}")
            self.serial = devices[0]
        if self.command("get-state").strip() != b"device":
            raise SmokeFailure("Selected Android device is not ready.")
        self.connected = True
        self.report["serial"] = self.serial
        try:
            app_locales = self.command("shell", "cmd", "locale", "get-app-locales", self.args.package).decode(
                "utf-8", errors="replace"
            )
            match = re.search(r"\bare\s*(.*)$", app_locales.strip())
            self.device_locale = match.group(1).strip().strip("[]") if match else ""
        except SmokeFailure:
            self.device_locale = ""
        if not self.device_locale:
            self.device_locale = self.command("shell", "settings", "get", "system", "system_locales").decode(
                "utf-8", errors="replace"
            ).strip()
        if not self.device_locale or self.device_locale.lower() in ("null", "unknown"):
            self.device_locale = self.command("shell", "getprop", "persist.sys.locale").decode(
                "utf-8", errors="replace"
            ).strip()
        if not self.device_locale:
            self.device_locale = self.command("shell", "getprop", "ro.product.locale").decode(
                "utf-8", errors="replace"
            ).strip()
        self.language = language_from_locales(self.device_locale)
        self.report["language_detection"] = {
            "device_locale": self.device_locale or "und",
            "expected_first_launch_language": self.language,
        }
        if not self.command("shell", "pm", "path", self.args.package).strip().startswith(b"package:"):
            raise SmokeFailure(f"Package {self.args.package} is not installed; run adb install first.")

    def copy(self, key: str) -> str:
        return LANGUAGE_COPY[self.language][key]

    def start_logs(self):
        self.logfile = (self.output / "logcat.txt").open("wb")
        # Start before launching so an early native/JS startup crash is retained.
        # Do not clear the device's existing log buffers.
        self.logcat = subprocess.Popen(
            [self.args.adb, "-s", self.serial, "logcat", "-b", "all", "-v", "threadtime", "-T", "1"],
            stdout=self.logfile, stderr=subprocess.STDOUT,
        )

    def stop_logs(self):
        if self.logcat and self.logcat.poll() is None:
            self.logcat.terminate()
            try:
                self.logcat.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.logcat.kill()
                self.logcat.wait(timeout=3)
        if self.logfile:
            self.logfile.close()

    def assert_alive(self):
        last_problem = "pidof returned no process ID."
        consecutive_timeouts = 0
        for attempt in range(12):
            try:
                pid = self.command("shell", "pidof", "-s", self.args.package, timeout=3).strip()
                if pid:
                    return
                last_problem = "pidof returned no process ID."
                consecutive_timeouts = 0
            except SmokeFailure as error:
                last_problem = str(error)
                if "timed out" in last_problem:
                    consecutive_timeouts += 1
                    if consecutive_timeouts >= 2:
                        raise SmokeFailure(
                            f"Could not confirm app process {self.args.package} through ADB. Inspect logcat.txt. {last_problem}"
                        ) from error
                elif (
                    ("pidof" in last_problem and "failed (" in last_problem)
                    or "device offline" in last_problem
                ):
                    consecutive_timeouts = 0
                else:
                    raise SmokeFailure(f"Could not confirm app process {self.args.package}. Inspect logcat.txt. {last_problem}") from error
            if attempt < 11:
                time.sleep(0.5)
        raise SmokeFailure(f"Could not confirm app process {self.args.package}. Inspect logcat.txt. {last_problem}")

    def dump(self, cleanup: bool = False) -> tuple[ET.Element, bytes]:
        remote = "/data/local/tmp/kinh-tang-pali-smoke.xml"
        self.command("shell", "uiautomator", "dump", "--compressed", remote, timeout=30, cleanup=cleanup)
        xml = self.command("exec-out", "cat", remote, timeout=30, cleanup=cleanup)
        root = ET.fromstring(xml)
        (self.output / "last-ui.xml").write_bytes(xml)
        return root, xml

    def snapshot(self, name: str, xml: bytes, cleanup: bool = False):
        (self.output / f"{name}.xml").write_bytes(xml)
        self.screenshot(name, cleanup=cleanup)

    def screenshot(self, name: str, cleanup: bool = False):
        png = self.command("exec-out", "screencap", "-p", timeout=30, cleanup=cleanup, binary=True)
        if not png.startswith(b"\x89PNG\r\n\x1a\n"):
            raise SmokeFailure("Android screenshot did not return a PNG.")
        (self.output / f"{name}.png").write_bytes(png)

    def recover_launcher_anr(self, root: ET.Element) -> bool:
        title = find_label(root, "android", "Pixel Launcher isn't responding")
        if title is None:
            return False
        wait_button = find_label(root, "android", "Wait")
        rectangle = bounds(wait_button) if wait_button is not None else None
        if not rectangle:
            raise SmokeFailure("Pixel Launcher is not responding and its Wait action is unavailable.")
        left, top, right, bottom = rectangle
        self.command("shell", "input", "tap", str((left + right) // 2), str((top + bottom) // 2))
        self.report["emulator_recoveries"].append("Tapped Wait on Pixel Launcher after confirming the app process remained alive.")
        print("RECOVERED Pixel Launcher ANR; app process is still alive.", flush=True)
        return True

    def wait_for(self, name: str, *labels: str, timeout: float = 35,
                 interrupted_home_tap: int | None = None) -> ET.Element:
        until = min(self.deadline, time.monotonic() + timeout)
        last_problem = "No UI hierarchy returned."
        while time.monotonic() < until:
            self.assert_alive()
            try:
                root, xml = self.dump()
                if self.recover_launcher_anr(root):
                    last_problem = "Recovered a Pixel Launcher ANR while the app process remained alive."
                    time.sleep(0.5)
                    continue
                missing = [label for label in labels if find_label(root, self.args.package, label) is None]
                if not missing:
                    self.snapshot(name, xml)
                    self.report["checks"].append({"name": name, "labels": list(labels)})
                    print(f"PASS {name}: {' | '.join(labels)}", flush=True)
                    return root
                last_problem = "Missing native labels: " + ", ".join(missing)
                # The system launcher dialog can consume a tap after the UI dump.
                # Only replay navigation if Home is still visible after recovery.
                if (interrupted_home_tap is not None
                        and len(self.report["emulator_recoveries"]) > interrupted_home_tap
                        and find_label(root, self.args.package, self.copy("open_library")) is not None
                        and find_label(root, self.args.package, self.copy("choose_sutta")) is not None):
                    interrupted_home_tap = None
                    self.tap_observed(root, self.copy("open_library"))
            except (SmokeFailure, ET.ParseError) as error:
                last_problem = str(error)
            time.sleep(0.5)
        raise SmokeFailure(f"Timed out waiting for {name}. {last_problem}")

    def wait_for_tappable(self, name: str, label: str, timeout: float = 15, minimum_pixels: int = 40) -> ET.Element:
        until = min(self.deadline, time.monotonic() + timeout)
        last_problem = f"Control {label!r} has no visible bounds."
        while time.monotonic() < until:
            self.assert_alive()
            try:
                root, xml = self.dump()
                if self.recover_launcher_anr(root):
                    time.sleep(0.5)
                    continue
                node = find_label(root, self.args.package, label)
                rectangle = bounds(node) if node is not None else None
                if rectangle:
                    left, top, right, bottom = rectangle
                    if min(right - left, bottom - top) >= minimum_pixels:
                        self.snapshot(name, xml)
                        self.report["checks"].append({"name": name, "label": label, "bounds": list(rectangle)})
                        print(f"PASS {name}: tappable {label}", flush=True)
                        return root
                    last_problem = f"Control {label!r} is clipped to {right - left}x{bottom - top} pixels."
            except (SmokeFailure, ET.ParseError) as error:
                last_problem = str(error)
            time.sleep(0.5)
        raise SmokeFailure(f"Timed out waiting for a tappable {label!r}. {last_problem}")

    def wait_for_selected(self, name: str, label: str, timeout: float = 15) -> ET.Element:
        until = min(self.deadline, time.monotonic() + timeout)
        while time.monotonic() < until:
            self.assert_alive()
            try:
                root, xml = self.dump()
                if self.recover_launcher_anr(root):
                    time.sleep(0.5)
                    continue
                selected = any(
                    node.get("selected") == "true"
                    and any(normalized(label) in normalized(node.get(key, "")) for key in ("text", "content-desc"))
                    for node in native_nodes(root, self.args.package)
                )
                if selected:
                    self.snapshot(name, xml)
                    self.report["checks"].append({"name": name, "selected": label})
                    print(f"PASS {name}: selected {label}", flush=True)
                    return root
            except (SmokeFailure, ET.ParseError):
                pass
            time.sleep(0.5)
        raise SmokeFailure(f"Timed out waiting for {label!r} to be selected.")

    def assert_no_first_run_download(self, root: ET.Element):
        text = normalized(" ".join(
            value for node in native_nodes(root, self.args.package)
            for value in (node.get("text", ""), node.get("content-desc", ""))
        ))
        unwanted = (
            "đang chuẩn bị thư viện ngoại tuyến", "đang lưu thư viện trên thiết bị",
            "preparing the offline library", "saving library to this device", "downloading scripture",
        )
        found = [label for label in unwanted if label in text]
        if found:
            raise SmokeFailure("The reader showed a first-run download/preparation state: " + ", ".join(found))

    def tap(self, root: ET.Element, label: str):
        # A fresh dump avoids stale coordinates after layout settles. UIAutomator
        # can briefly return a hierarchy with labels but no bounds after a
        # launcher recovery, so retry that transient state before failing.
        until = min(self.deadline, time.monotonic() + 4)
        last_problem = "No UI hierarchy returned."
        while time.monotonic() < until:
            try:
                current, _ = self.dump()
                if self.recover_launcher_anr(current):
                    last_problem = "Recovered a Pixel Launcher ANR while the app process remained alive."
                    time.sleep(0.5)
                    continue
                node = find_label(current, self.args.package, label)
                rectangle = bounds(node) if node is not None else None
                if rectangle:
                    left, top, right, bottom = rectangle
                    self.command("shell", "input", "tap", str((left + right) // 2), str((top + bottom) // 2))
                    return
                last_problem = f"Control {label!r} is not yet visible or has no accessibility bounds."
            except (SmokeFailure, ET.ParseError) as error:
                last_problem = str(error)
            time.sleep(0.25)
        raise SmokeFailure(f"Cannot tap native control {label!r} after waiting for accessibility bounds. {last_problem}")

    def tap_observed(self, root: ET.Element, label: str):
        """Tap a control from the just-verified tree when a fresh dump is unstable."""
        node = find_label(root, self.args.package, label)
        rectangle = bounds(node) if node is not None else None
        if not rectangle:
            raise SmokeFailure(f"Cannot tap observed control {label!r}: no visible bounds.")
        left, top, right, bottom = rectangle
        self.command("shell", "input", "tap", str((left + right) // 2), str((top + bottom) // 2))

    def dismiss_external_surface(
        self, name: str, *labels: str, external_name: str, timeout: float = 45,
    ) -> ET.Element:
        until = min(self.deadline, time.monotonic() + timeout)
        external_seen = False
        last_back = 0.0
        last_problem = f"Waiting for {external_name} to open."
        while time.monotonic() < until:
            self.assert_alive()
            try:
                root, xml = self.dump()
                if self.recover_launcher_anr(root):
                    time.sleep(0.5)
                    continue
                activity = self.command("shell", "dumpsys", "activity", "activities", timeout=8).decode("utf-8", errors="replace")
                top = re.search(r"topResumedActivity=([^\r\n]+)", activity)
            except (SmokeFailure, ET.ParseError):
                root = None
                xml = b""
                top = None

            activity_name = top.group(1) if top is not None else ""
            if root is not None and self.args.package in activity_name:
                missing = [label for label in labels if find_label(root, self.args.package, label) is None]
                if external_seen and not missing:
                    self.snapshot(name, xml)
                    self.report["checks"].append({"name": name, "labels": list(labels), "external_surface": external_name})
                    return root
                last_problem = (
                    f"App is foreground but has not restored: {', '.join(missing)}."
                    if missing else f"App is foreground; waiting for {external_name} to open."
                )
            elif any(package in activity_name for package in EXTERNAL_SURFACE_PACKAGES):
                if not external_seen:
                    try:
                        self.screenshot(external_name)
                    except SmokeFailure as error:
                        # OS chooser animation or graphics can make a system
                        # screenshot time out. Keep the functional dismissal
                        # test moving and record the missing visual evidence.
                        self.report.setdefault("screenshot_failures", []).append({
                            "name": external_name, "error": str(error),
                        })
                        print(f"WARN could not capture {external_name}: {error}", flush=True)
                    self.report["checks"].append({"name": external_name, "external_activity": activity_name})
                    external_seen = True
                if time.monotonic() - last_back >= 1.0:
                    self.command("shell", "input", "keyevent", "KEYCODE_BACK")
                    last_back = time.monotonic()
                last_problem = f"Dismissed {activity_name}; waiting for the app to return."
            elif activity_name:
                last_problem = f"Unexpected foreground activity {activity_name}; no Back key sent."
            else:
                last_problem = "Android did not report a resumed activity; no Back key sent."
            time.sleep(0.25)
        raise SmokeFailure(f"Timed out waiting for {name}. {last_problem}")

    def launch(self, name: str):
        self.command("shell", "am", "force-stop", self.args.package)
        resolved = self.command("shell", "cmd", "package", "resolve-activity", "--brief", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", self.args.package).decode("utf-8", errors="replace")
        activities = [line.strip() for line in resolved.splitlines() if re.fullmatch(r"[\w.$]+/[\w.$]+", line.strip())]
        if not activities:
            raise SmokeFailure(f"No launcher activity resolved for {self.args.package}: {resolved}")
        component = activities[-1]
        self.report["activity"] = component
        launched = self.command("shell", "am", "start", "-W", "-n", component, timeout=30)
        (self.output / f"{name}.txt").write_bytes(launched)
        if re.search(rb"(?:Error:|Exception|Status: timeout)", launched):
            raise SmokeFailure(f"Android could not launch the app; inspect {name}.txt.")

    def set_airplane_mode(self, enabled: bool, cleanup: bool = False):
        action = "enable" if enabled else "disable"
        self.airplane_enabled = enabled
        self.command("shell", "cmd", "connectivity", "airplane-mode", action, cleanup=cleanup)
        observed = self.command("shell", "settings", "get", "global", "airplane_mode_on", cleanup=cleanup).strip()
        if observed != (b"1" if enabled else b"0"):
            raise SmokeFailure(f"Android did not apply airplane mode {action}: {observed!r}")

    def wait_for_media_state(self, name: str, title: str, expected_state: str, timeout: float = 20) -> str:
        until = min(self.deadline, time.monotonic() + timeout)
        last_state = "no active app media session"
        while time.monotonic() < until:
            self.assert_alive()
            try:
                media = self.command("shell", "dumpsys", "media_session", timeout=10).decode("utf-8", errors="replace")
                start = media.find(f"package={self.args.package}")
                end = media.find("\nAudio playback", start) if start >= 0 else -1
                block = media[start:end if end >= 0 else None] if start >= 0 else ""
                match = re.search(r"state=PlaybackState \{state=([A-Z]+)", block)
                last_state = match.group(1) if match else "unknown state"
                if title in block and last_state == expected_state:
                    self.report["checks"].append({"name": name, "media_session_state": last_state})
                    (self.output / f"{name}.txt").write_text(block, encoding="utf-8")
                    print(f"PASS {name}: {title} · {last_state}", flush=True)
                    return block
            except SmokeFailure:
                pass
            time.sleep(0.5)
        raise SmokeFailure(f"MediaSession did not reach {expected_state} for {title} (last: {last_state}).")

    def wait_for_media_speed(self, name: str, expected: float, title: str, timeout: float = 15) -> None:
        until = min(self.deadline, time.monotonic() + timeout)
        last_observed = "no active app media session"
        while time.monotonic() < until:
            self.assert_alive()
            try:
                media = self.command("shell", "dumpsys", "media_session", timeout=10).decode("utf-8", errors="replace")
                start = media.find(f"package={self.args.package}")
                end = media.find("\nAudio playback", start) if start >= 0 else -1
                block = media[start:end if end >= 0 else None] if start >= 0 else ""
                match = re.search(r"speed=([0-9]+(?:\.[0-9]+)?)", block)
                if match:
                    actual = float(match.group(1))
                    last_observed = f"{actual:g}x"
                    if "state=PLAYING" in block and title in block and abs(actual - expected) < 0.001:
                        self.screenshot(name)
                        self.report["checks"].append({"name": name, "media_session_speed": actual})
                        self.report["playback_rate"] = actual
                        print(f"PASS {name}: native playback speed {actual:g}x", flush=True)
                        return
            except (SmokeFailure, ET.ParseError):
                pass
            time.sleep(0.5)
        raise SmokeFailure(f"Playback speed did not reach {expected:g}x in the active MediaSession (last: {last_observed}).")

    def exercise(self):
        self.set_airplane_mode(True)
        if self.args.clear_app_data:
            if self.args.package != "io.github.streamentry.kinhtangpali.preview":
                raise SmokeFailure("--clear-app-data is allowed only for the preview app package.")
            cleared = self.command("shell", "pm", "clear", self.args.package, timeout=60).strip()
            if cleared != b"Success":
                raise SmokeFailure(f"Could not reset app data for a fresh offline launch: {cleared!r}")
            self.report["fresh_app_data_cleared"] = True
        sdk = int(self.command("shell", "getprop", "ro.build.version.sdk").decode("utf-8", errors="replace").strip() or "0")
        if sdk >= 33:
            self.command("shell", "pm", "grant", self.args.package, "android.permission.POST_NOTIFICATIONS")
        first_launch = time.monotonic()
        self.launch("launch")
        home = self.wait_for(
            "01-home", self.copy("home_title"), self.copy("home_tab"), self.copy("settings"), self.copy("open_library"),
            self.copy("saved"), self.copy("offline"), self.copy("audio_online"), self.copy("no_progress"),
            self.copy("choose_sutta"),
        )
        self.assert_no_first_run_download(home)
        self.report["first_launch_seconds"] = round(time.monotonic() - first_launch, 2)
        self.report["language_detection"]["first_launch_ui"] = self.language
        if self.language == "en":
            recoveries = len(self.report["emulator_recoveries"])
            self.tap(home, self.copy("open_library"))
            library = self.wait_for("01a-library-english-first", "Library", "Five Nikāyas", "The Root of All Things",
                                    interrupted_home_tap=recoveries, timeout=60)
            if find_label(library, self.args.package, "Kinh Pháp Môn Căn Bản") is not None:
                raise SmokeFailure("The English first-launch library showed a Vietnamese sutta title.")
            self.tap(library, "The Root of All Things")
            reader = self.wait_for("01b-reader-english-first", "The Root of All Things", self.copy("english_content"))
            if find_label(reader, self.args.package, "Kinh Pháp Môn Căn Bản") is not None:
                raise SmokeFailure("The English first-launch reader showed a Vietnamese sutta title.")
            if find_label(reader, self.args.package, "Vietnamese 2026 · Published") is not None:
                raise SmokeFailure("The English reader showed the Vietnamese project status as its active edition.")
            if find_label(reader, self.args.package, "Current Vietnamese") is not None:
                raise SmokeFailure("The reader showed a current Vietnamese tab with no offline passages.")
            self.wait_for_selected("01c-english-layer-first-launch", "English")
            self.tap(reader, "Back")
            library = self.wait_for("01d-library-after-english-first", "Five Nikāyas")
            self.tap(library, "Home")
            home = self.wait_for("01e-home-after-english-first", "Read", "Home")
        self.tap(home, self.copy("settings"))
        settings = self.wait_for(
            "02-settings", self.copy("settings_title"), self.copy("language"), self.copy("backup"),
            self.copy("offline_heading"), self.copy("export"), self.copy("import"),
            self.copy("english"), self.copy("vietnamese"),
        )
        initial_selected = self.copy("english_selected" if self.language == "en" else "vietnamese_selected")
        settings = self.wait_for_selected("02-language-auto-selected", initial_selected)
        if self.language != "vi":
            self.tap(settings, LANGUAGE_COPY["en"]["vietnamese"])
            self.language = "vi"
            settings = self.wait_for(
                "02-language-manual-vietnamese", self.copy("settings_title"), self.copy("language"), self.copy("backup"),
            )
            self.wait_for_selected("02-language-vietnamese-selected", self.copy("vietnamese_selected"))
        else:
            self.report["checks"].append({"name": "02-language-auto-vietnamese", "selected": "vi"})
        self.report["language_detection"]["language_after_explicit_selection"] = self.language
        reminder_switch = self.copy("reminder_toggle")
        reminder = find_label(settings, self.args.package, reminder_switch)
        if reminder is None:
            raise SmokeFailure("The optional daily reminder switch is missing from Settings.")
        if reminder.get("checked") == "true":
            raise SmokeFailure("Daily reminders must be off until the user opts in.")
        self.tap(settings, reminder_switch)
        settings = self.wait_for("02c-reminder-time-choices", self.copy("reminder_choose_title"), self.copy("reminder_evening"))
        evening_label = f"{self.copy('reminder_evening')} {self.copy('reminder_time')}"
        self.tap(settings, evening_label)
        settings = self.wait_for("02d-reminder-enabled", self.copy("reminder_at"))
        reminder = find_label(settings, self.args.package, reminder_switch)
        if reminder is None or reminder.get("checked") != "true":
            raise SmokeFailure("Selecting a daily reminder time did not enable the local reminder.")
        self.report["daily_reminder"] = {"enabled": True, "time": self.copy("reminder_time"), "language": self.language}
        self.tap(settings, "Xuất bản sao lưu")
        settings = self.dismiss_external_surface(
            "02a-settings-after-export", "Cài đặt & sao lưu", "Sao lưu", external_name="02a-export-share",
        )
        settings = self.wait_for("02aa-settings-ready-after-export", "Sao lưu", "Xuất bản sao lưu", "Nhập bản sao lưu")
        self.tap(settings, "Nhập bản sao lưu")
        settings = self.dismiss_external_surface(
            "02b-settings-after-cancel-import", "Cài đặt & sao lưu", "Sao lưu", external_name="02b-import-picker",
        )
        settings = self.wait_for("02bb-settings-ready-after-cancel-import", "Sao lưu", "Xuất bản sao lưu", "Nhập bản sao lưu")
        self.tap(settings, "Đóng cài đặt")
        home = self.wait_for("03-home-after-settings", "Đọc", "Đã lưu")
        self.tap(home, "Đã lưu")
        saved = self.wait_for("04-saved", "Dấu trang", "Gần đây", "Trang chủ", "Chưa có dấu trang")
        if find_label(saved, self.args.package, "Chưa có dấu trang") is not None:
            self.report["checks"].append({"name": "04-saved-empty-bookmarks"})
            self.snapshot("04a-saved-empty-bookmarks", self.dump()[1])
        self.tap(saved, "Gần đây")
        saved = self.wait_for("04b-saved-recent", "Bài đọc gần đây", "Audio gần đây", "Chưa có audio")
        if self.report["language_detection"]["first_launch_ui"] == "en":
            self.wait_for("04b-saved-reading-title-vietnamese", "Kinh Pháp Môn Căn Bản")
        else:
            self.wait_for("04b-saved-no-recent-reading", "Chưa có bài đọc")
        self.tap(saved, "Dấu trang")
        saved = self.wait_for("04c-saved-bookmarks", "Dấu trang", "Gần đây")
        self.tap(saved, "Trang chủ")
        home = self.wait_for("05-home-after-saved", "Đọc", "Mở thư viện")
        daily = self.wait_for("05a-daily-reading", self.copy("daily_title"), self.copy("daily_subtitle"))
        self.tap(daily, self.copy("daily_title"))
        daily_reader = self.wait_for("05b-daily-reading-opened", "Đoạn")
        self.tap(daily_reader, "Quay lại")
        library = self.wait_for("05c-library-after-daily", "Năm bộ Nikāya")
        self.tap(library, "Trang chủ")
        home = self.wait_for("05d-home-after-daily", "Đọc", "Mở thư viện")
        self.tap(home, "Mở thư viện")
        library = self.wait_for("06-library-offline", "Năm bộ Nikāya", "Tìm trong toàn bộ kinh văn", "Kinh Pháp Môn Căn Bản")
        self.assert_no_first_run_download(library)
        for code, collection in (("mn", "Trung Bộ"), ("dn", "Trường Bộ"), ("sn", "Tương Ưng"), ("an", "Tăng Chi"), ("kn", "Tiểu Bộ")):
            library = self.dump()[0]
            self.tap(library, collection)
            library = self.wait_for_selected(f"06-library-{code}", collection)
            if find_label(library, self.args.package, "Mở ") is None:
                raise SmokeFailure(f"The {collection} catalog is empty or did not update.")
            self.report["checks"].append({"name": f"06-library-{code}-has-rows"})
        library = self.dump()[0]
        self.tap(library, "Trung Bộ")
        library = self.wait_for_selected("06-library-mn-return", "Trung Bộ")
        self.tap(library, "Tìm trong toàn bộ kinh văn")
        self.command("shell", "input", "text", "mn1")
        library = self.wait_for("07-search-matching-results", "Kinh Pháp Môn Căn Bản")
        self.command("shell", "input", "keyevent", "KEYCODE_DEL", "KEYCODE_DEL", "KEYCODE_DEL")
        library = self.wait_for("07-search-cleared-by-keyboard", "Kinh Pháp Môn Căn Bản")
        library = self.tap(library, "Tìm trong toàn bộ kinh văn")
        self.command("shell", "input", "text", "zzzxqv")
        # Dismiss the keyboard so the empty-state message is within the visible
        # viewport before checking it and its clear-search action.
        self.command("shell", "input", "keyevent", "KEYCODE_ENTER")
        library = self.wait_for("07-search-no-results", "Không có kết quả", "Xóa từ khóa")
        self.tap(library, "Xóa từ khóa")
        library = self.wait_for("07-search-offline", "Kinh Pháp Môn Căn Bản")
        self.tap(library, "Kinh Pháp Môn Căn Bản")
        # Saved progress may scroll the reader header and its layer tabs above
        # the viewport. Require a visible segment row so repeated runs exercise
        # reading without assuming this is a fresh install.
        reader = self.wait_for("08-reader-offline", "Kinh Pháp Môn Căn Bản", "Đoạn mn1:")
        self.command("shell", "input", "swipe", "500", "450", "500", "1450", "350")
        reader = self.wait_for("08a-reader-controls", "Kinh Pháp Môn Căn Bản", "Pāli", "English", "Việt 2026", "Giảm cỡ chữ", "Tăng cỡ chữ")
        reader = self.wait_for_selected("08b-layer-vietnamese", "Việt 2026")
        for layer in ("Pāli", "English", "Việt 2026"):
            self.tap(reader, layer)
            reader = self.wait_for_selected(f"08c-layer-{normalized(layer).replace(' ', '-')}", layer)
            if layer == "English":
                source_label = "Thông tin nguồn English"
                if find_label(reader, self.args.package, source_label) is None:
                    raise SmokeFailure("English source disclosure is missing.")
                self.tap(reader, source_label)
                reader = self.wait_for("08c-english-source-open", "Thu gọn nguồn English")
                self.tap(reader, "Thu gọn nguồn English")
                reader = self.wait_for("08c-english-source-closed", source_label)
        if find_label(reader, self.args.package, "Xem tóm tắt") is not None:
            self.tap(reader, "Xem tóm tắt")
            reader = self.wait_for("08d-summary-open", "Ẩn tóm tắt")
            self.tap(reader, "Ẩn tóm tắt")
            reader = self.wait_for("08e-summary-closed", "Xem tóm tắt")
        self.tap(reader, "Tăng cỡ chữ")
        reader = self.dump()[0]
        self.tap(reader, "Giảm cỡ chữ")
        reader = self.dump()[0]
        created = find_label(reader, self.args.package, "Đánh dấu bài") is not None
        if created:
            self.tap(reader, "Đánh dấu bài")
        reader = self.wait_for("09-reader-bookmarked", "Bỏ dấu trang")
        self.tap(reader, "Quay lại")
        library = self.wait_for("10-library-after-reader", "Năm bộ Nikāya", "Đã lưu")
        self.tap(library, "Đã lưu")
        saved = self.wait_for("11-saved-bookmark", "Dấu trang", "Bỏ dấu trang")
        bookmark = find_label(saved, self.args.package, "Bỏ dấu trang")
        if bookmark is None:
            raise SmokeFailure("The saved bookmark row was not visible.")
        label = bookmark.get("content-desc") or bookmark.get("text")
        self.report["bookmark"] = {"observed_label": label}
        # A force-stop is a real process restart without clearing SQLite.
        self.launch("relaunch")
        home = self.wait_for("12-home-after-restart", "Đọc", "Đã lưu")
        self.tap(home, "Đã lưu")
        saved = self.wait_for("13-bookmark-after-restart", "Dấu trang", label)
        self.tap(saved, "Gần đây")
        recent = self.wait_for("14-reading-after-restart", "Bài đọc gần đây", "Đọc tiếp Kinh Pháp Môn Căn Bản")
        self.tap(recent, "Đọc tiếp Kinh Pháp Môn Căn Bản")
        # Resuming restores the saved segment scroll position, so the title and
        # layer tabs can be above the viewport. Assert the visible segment row
        # to verify the passage itself reopened without relying on off-screen UI.
        self.wait_for("15-resumed-reader-offline", "Kinh Pháp Môn Căn Bản", "Đoạn mn1:")
        # Switch back to Home without using browser history or a network redirect.
        reader = self.dump()[0]
        self.tap(reader, "Quay lại")
        library = self.wait_for("16-library-before-home", "Năm bộ Nikāya", "Trang chủ")
        self.tap(library, "Trang chủ")
        self.wait_for("17-final-home", "Đọc", "Cài đặt và sao lưu")
        self.assert_alive()
        self.exercise_english_ui()
        if not self.args.offline_only:
            self.exercise_background_auto_next()

    def exercise_english_ui(self):
        home = self.dump()[0]
        self.tap(home, "Cài đặt và sao lưu")
        settings = self.wait_for(
            "17a-language-settings-vi", "Cài đặt & sao lưu", "Ngôn ngữ", "Sao lưu", "Ngoại tuyến",
        )
        self.tap(settings, "English")
        self.language = "en"
        settings = self.wait_for(
            "17b-language-settings-en", "Settings & backup", "Language", "Backup", "Offline",
        )
        self.wait_for_selected("17c-language-english-selected", "English interface selected")
        self.command("shell", "input", "swipe", "500", "1800", "500", "500", "350")
        self.wait_for(
            "17c-settings-content-rights-en", "Content & privacy",
            self.copy("current_vi_online"),
        )
        self.tap(settings, "Close settings")
        home = self.wait_for(
            "17d-home-en", "Read", "Home", "Settings and backup", "Open library", "Saved",
            "offline", "Audio · internet required", "Choose a sutta", "Today's reading",
        )
        self.tap(home, "Open library")
        library = self.wait_for("17e-library-en", "Library", "Five Nikāyas", "Search all sutta text", "The Root of All Things")
        if find_label(library, self.args.package, "Kinh Pháp Môn Căn Bản") is not None:
            raise SmokeFailure("The English library showed a Vietnamese sutta title after changing language.")
        self.tap(library, "Middle Discourses")
        library = self.wait_for_selected("17f-library-middle-discourses-en", "Middle Discourses")
        self.tap(library, "The Root of All Things")
        reader = self.wait_for("17g-reader-en", "The Root of All Things", "Passage mn1:")
        self.tap(reader, self.copy("share_sutta"))
        reader = self.dismiss_external_surface(
            "17g1-reader-after-share", "The Root of All Things",
            external_name="sutta-share-sheet", timeout=20,
        )
        if find_label(reader, self.args.package, "Kinh Pháp Môn Căn Bản") is not None:
            raise SmokeFailure("The English reader showed a Vietnamese sutta title after changing language.")
        if find_label(reader, self.args.package, "Vietnamese 2026 · Published") is not None:
            raise SmokeFailure("The English reader showed the Vietnamese project status as its active edition.")
        if find_label(reader, self.args.package, "Current Vietnamese") is not None:
            raise SmokeFailure("The reader showed a current Vietnamese tab with no offline passages.")
        self.command("shell", "input", "swipe", "500", "300", "500", "1800", "350")
        reader = self.wait_for("17g-english-content", self.copy("english_content"))
        self.command("shell", "input", "swipe", "500", "450", "500", "1450", "350")
        reader = self.wait_for(
            "17h-reader-controls-en", "The Root of All Things", "Pāli", "English", "Vietnamese 2026",
            "Decrease text size", "Increase text size", "Listen",
        )
        self.wait_for_selected("17h-english-layer-selected", "English")
        self.tap(reader, "Add a note")
        note = self.wait_for(
            "17h1-note-editor", "Note on The Root of All Things",
            self.copy("note_local"), self.copy("note_placeholder"), "Save note", self.copy("share_note_page"),
        )
        self.tap(note, self.copy("share_note_page"))
        note = self.dismiss_external_surface(
            "17h1-note-editor-after-share", "Note on The Root of All Things",
            external_name="sutta-share-sheet", timeout=20,
        )
        self.tap(note, self.copy("note_placeholder"))
        self.command("shell", "input", "text", "Mindful%smoments")
        self.command("shell", "input", "keyevent", "KEYCODE_BACK")
        note = self.wait_for("17h1-note-draft", "Mindful moments", "Save note")
        self.tap(note, "Close")
        confirmation = self.wait_for(
            "17h1-note-discard-confirmation", "Discard this draft?",
            "Your unsaved note changes will be lost.", "Cancel", "Discard",
        )
        self.tap(confirmation, "Cancel")
        note = self.wait_for("17h1-note-draft-restored", "Mindful moments", "Save note")
        self.tap(note, "Save note")
        reader = self.wait_for("17h2-note-saved", "The Root of All Things", "Edit note")
        self.tap(reader, "Back")
        library = self.wait_for("17i-library-after-reader-en", "Five Nikāyas", "Saved")
        self.tap(library, "Saved")
        saved = self.wait_for("17j-saved-en", "Saved", "Bookmarks", "Recent", "Notes")
        self.tap(saved, "Notes")
        saved = self.wait_for("17j1-notes-list", "Saved", "Notes", "The Root of All Things", "Mindful moments")
        self.tap(saved, "Open note for The Root of All Things")
        reader = self.wait_for("17j2-note-reopened", "The Root of All Things", "Edit note")
        self.tap(reader, "Edit note")
        note = self.wait_for("17j3-note-edit", "Note on The Root of All Things", "Mindful moments", "Delete note")
        self.tap(note, "Delete note")
        confirmation = self.wait_for(
            "17j4-note-delete-confirmation", "Delete this note?",
            "This note will be removed from this device.", "Cancel", "Delete note",
        )
        self.tap(confirmation, "Delete note")
        self.wait_for("17j5-note-deleted", "The Root of All Things", "Add a note")
        reader = self.dump()[0]
        self.tap(reader, "Back")
        library = self.wait_for("17j6-library-after-note-test", "Five Nikāyas", "Saved")
        self.tap(library, "Saved")
        saved = self.wait_for("17j7-saved-after-note-test", "Saved", "Bookmarks", "Recent", "Notes")
        self.tap(saved, "Home")
        self.wait_for("17k-home-before-en-restart", "Read", "Settings and backup")
        self.launch("17-language-relaunch")
        self.wait_for("17l-home-en-persisted", "Read", "Home", "Settings and backup", "Open library", "Saved")
        self.report["language_switch"] = {
            "detected_on_first_launch": self.report["language_detection"]["first_launch_ui"],
            "manual_selection": "en",
            "persisted_after_force_stop": True,
        }

    def exercise_background_auto_next(self):
        # Text was exercised in Airplane Mode. Audio is intentionally streamed.
        self.set_airplane_mode(False)
        home = self.dump()[0]
        self.tap(home, self.copy("open_library"))
        library = self.wait_for("18-audio-library", self.copy("library_title"), self.copy("library_search"))
        self.tap(library, self.copy("library_search"))
        # Reuse the visible clear control if the query is still present.
        library = self.dump()[0]
        if find_label(library, self.args.package, self.copy("clear_search")) is not None:
            self.tap(library, self.copy("clear_search"))
            library = self.dump()[0]
            self.tap(library, self.copy("library_search"))
        self.command("shell", "input", "text", "mn2")
        library = self.wait_for("19-audio-search-mn2", f"{self.copy('open_library').split()[0]} MN2")
        self.tap(library, f"{self.copy('open_library').split()[0]} MN2")
        reader = self.wait_for("20-audio-reader-mn2", "MN2")
        self.tap(reader, self.copy("listen"))
        choices = self.wait_for("21-audio-versions", self.copy("audio_header"), self.copy("play"))
        version_button = find_play_button_with_visible_info(
            choices, self.args.package, self.copy("play"), self.copy("show_details_prefix"),
        )
        if version_button is None:
            raise SmokeFailure("No visible audio version exposes its information control.")
        label = version_button.get("content-desc", "")
        version_label = label.removeprefix(f"{self.copy('play')} ")
        if self.language == 'en' and version_label != 'Vietnamese 2026':
            raise SmokeFailure(f"English audio list showed untranslated version label: {version_label!r}")
        info_label = f"{self.copy('show_details_prefix')} {version_label}"
        expanded_info_label = f"{self.copy('hide_details_prefix')} {version_label}"
        if find_label(choices, self.args.package, info_label) is None:
            raise SmokeFailure("Audio version details control is missing.")
        self.tap_observed(choices, info_label)
        choices = self.wait_for("21a-audio-version-details", expanded_info_label)
        if self.language == 'en' and find_label(choices, self.args.package,
                'Reuses the standard Vietnamese audio and starts at the sutta text.') is None:
            raise SmokeFailure("English audio details were not localized.")
        self.tap_observed(choices, expanded_info_label)
        choices = self.wait_for("21b-audio-version-details-closed", info_label)
        self.tap_observed(choices, label)

        audio_title = self.copy("audio_mn2_title")
        self.wait_for_media_state("22-media-mn2-playing", audio_title, "PLAYING", timeout=60)
        self.command("shell", "input", "keyevent", "KEYCODE_MEDIA_PAUSE")
        self.wait_for_media_state("22-media-mn2-paused", audio_title, "PAUSED", timeout=15)
        player = self.wait_for(
            "22-player-mn2-paused", f"MN2 · {self.copy('sutta_text')}",
            self.copy("playback_position"), self.copy("auto_next"), self.copy("play"), timeout=20
        )
        if self.language == 'en':
            if find_label(player, self.args.package, 'Kinh văn Việt 2026') is not None:
                raise SmokeFailure("English player showed an untranslated Vietnamese audio label.")
            if find_label(player, self.args.package, 'Vietnamese 2026') is None:
                raise SmokeFailure("English player is missing the translated audio version label.")
        show_details = "Show audio details" if self.language == "en" else "Xem thông tin bản nghe"
        hide_details = "Hide audio details" if self.language == "en" else "Ẩn thông tin bản nghe"
        if find_label(player, self.args.package, show_details) is not None:
            self.command("shell", "input", "swipe", "500", "1800", "500", "600", "350")
            player = self.wait_for_tappable("22-player-details-visible", show_details)
            self.tap_observed(player, show_details)
            player = self.wait_for("22-player-details-open", hide_details)
            self.command("shell", "input", "swipe", "500", "1800", "500", "600", "350")
            player = self.wait_for_tappable("22-player-details-hide-visible", hide_details)
            self.tap_observed(player, hide_details)
            player = self.wait_for("22-player-details-closed", show_details)
        self.command("shell", "input", "swipe", "500", "600", "500", "2000", "350")
        player = self.wait_for("22-player-controls-paused", self.copy("play"), self.copy("auto_next"), self.copy("playback_rate"))
        queue = find_label(player, self.args.package, self.copy("queue_marker"))
        if queue is None:
            raise SmokeFailure("MN2 audio opened without a queued next track; auto-next cannot be verified.")
        toggle = find_label(player, self.args.package, self.copy("auto_next_toggle"))
        if toggle is None:
            raise SmokeFailure("The auto-next switch is missing from the player.")
        if toggle.get("checked") != "true":
            self.tap_observed(player, self.copy("auto_next_toggle"))
            player = self.wait_for("22-player-mn2-auto-next", self.copy("auto_next"), self.copy("play"))
            toggle = find_label(player, self.args.package, self.copy("auto_next_toggle"))
        if toggle is None or toggle.get("checked") != "true":
            raise SmokeFailure("Could not enable auto-next for the background playback check.")

        rate = find_label(player, self.args.package, self.copy("playback_rate"))
        if rate is None:
            raise SmokeFailure("Playback speed controls are missing.")
        self.tap_observed(player, self.copy("playback_rate"))
        player = self.wait_for("22a-player-rate-selected", self.copy("playback_rate"))
        selected_rate = find_label(player, self.args.package, self.copy("playback_rate"))
        if selected_rate is None or selected_rate.get("selected") != "true":
            raise SmokeFailure("The selected playback speed is not exposed to accessibility services.")
        self.report["selected_playback_rate"] = 1.15
        previous = "previous audio track" if self.language == "en" else "bài nghe trước"
        next_track = "next audio track" if self.language == "en" else "bài nghe kế tiếp"
        if not any(previous in normalized(node.get("content-desc", "")) for node in native_nodes(player, self.args.package)):
            raise SmokeFailure("Previous-track control is missing from the player.")
        if not any(next_track in normalized(node.get("content-desc", "")) for node in native_nodes(player, self.args.package)):
            raise SmokeFailure("Next-track control is missing from the player.")

        slider = find_label(player, self.args.package, self.copy("playback_position"))
        rectangle = bounds(slider) if slider is not None else None
        times = player_times(player, self.args.package)
        if not rectangle or not times:
            raise SmokeFailure("Could not read the player seek bar and clock to reach the end of MN2.")
        current, duration = times
        if duration <= 0:
            raise SmokeFailure(f"Invalid MN2 audio duration: {duration}")
        target = max(0, duration - 20)
        left, top, right, bottom = rectangle
        width = max(1, right - left)
        # React Native Slider's accessibility bounds include thumb padding.
        # Map the audio fraction to the visible track, not the outer view edge.
        thumb_inset = max(8, round(width * 0.045))
        track_left, track_right = left + thumb_inset, right - thumb_inset
        track_width = max(1, track_right - track_left)
        target_x = track_left + round(track_width * target / duration)
        center_y = (top + bottom) // 2
        # Android's native SeekBar seeks on a track tap. A drag can miss its
        # thumb because accessibility bounds include the touch padding.
        self.command("shell", "input", "tap", str(target_x), str(center_y))
        player = self.wait_for("22a-player-ready-after-seek", self.copy("play"), self.copy("playback_position"))
        self.tap_observed(player, self.copy("play"))
        self.wait_for_media_speed("22a-player-rate", 1.15, audio_title)
        # The remaining 20 seconds provide enough playback time to background
        # before MN2 reaches EOF.
        self.report["background_auto_next_input"] = {"from": "MN2", "seek_target_seconds": target}
        self.command("shell", "input", "keyevent", "KEYCODE_HOME")
        expected_next_title = self.copy("next_track_title")
        background_deadline = min(self.deadline, time.monotonic() + 75)
        last_media_session = ""
        while time.monotonic() < background_deadline:
            self.assert_alive()
            last_media_session = self.command("shell", "dumpsys", "media_session", timeout=10).decode(
                "utf-8", errors="replace"
            )
            (self.output / "background-media-session.txt").write_text(last_media_session, encoding="utf-8")
            if self.args.package in last_media_session and expected_next_title in last_media_session:
                if re.search(r"state\s*=\s*(?:3|PLAYING)", last_media_session, re.IGNORECASE):
                    self.report["background_auto_next"] = {
                        "from": "MN2", "to": "MN3", "state": "playing", "auto_next": True,
                    }
                    print("PASS background auto-next: MN2 -> MN3 while the app is backgrounded.", flush=True)
                    return
            time.sleep(1)
        else:
            raise SmokeFailure(
                "MediaSession did not report MN3 playing in the background after MN2 reached EOF. "
                "Inspect background-media-session.txt."
            )


    def diagnostics(self, failed: bool):
        if not self.connected:
            return
        if failed:
            try:
                _, xml = self.dump(cleanup=True)
                (self.output / "failure.xml").write_bytes(xml)
            except Exception as error:
                (self.output / "diagnostic-error.txt").write_text(str(error), encoding="utf-8")
            try:
                self.screenshot("failure", cleanup=True)
            except Exception as error:
                (self.output / "screenshot-error.txt").write_text(str(error), encoding="utf-8")
        for filename, command in [("activity.txt", ("dumpsys", "activity", "activities")), ("window.txt", ("dumpsys", "window", "windows"))]:
            try:
                data = self.command("shell", *command, timeout=5, cleanup=True)
                (self.output / filename).write_bytes(data)
            except Exception as error:
                (self.output / filename).write_text(str(error), encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", default="build/smoke", help="Directory for screenshots, XML, logs, and report.json")
    parser.add_argument("--package", default="io.github.streamentry.kinhtangpali.preview")
    parser.add_argument("--serial", help="ADB device serial; defaults to ANDROID_SERIAL or the only ready device")
    parser.add_argument("--adb", default="adb", help="ADB executable")
    parser.add_argument("--clear-app-data", action="store_true", help="Clear only the preview app's data before first launch")
    parser.add_argument("--offline-only", action="store_true", help="Run offline screen, language, and share checks without streaming audio")
    parser.add_argument("--timeout", type=int, default=600, help="Overall interaction timeout in seconds (30–900); final diagnostics add at most about 45s")
    args = parser.parse_args()
    if not 30 <= args.timeout <= 900:
        parser.error("--timeout must be between 30 and 900 seconds")
    if not re.fullmatch(r"[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+", args.package):
        parser.error("--package must be an Android package name")
    smoke = Smoke(args)
    failure = None
    try:
        smoke.connect()
        smoke.start_logs()
        smoke.exercise()
    except Exception as error:
        failure = str(error)
        (smoke.output / "failure.txt").write_text(traceback.format_exc(), encoding="utf-8")
    finally:
        if smoke.airplane_enabled:
            try:
                smoke.set_airplane_mode(False, cleanup=True)
            except Exception as error:
                (smoke.output / "airplane-restore-error.txt").write_text(str(error), encoding="utf-8")
        smoke.diagnostics(failed=failure is not None)
        smoke.stop_logs()
    log_path = smoke.output / "logcat.txt"
    if log_path.exists():
        marker = crash_marker(log_path.read_text(encoding="utf-8", errors="replace"), args.package)
        if marker:
            failure = f"App crash or ANR observed: {marker}" + (f"\n{failure}" if failure else "")
    smoke.report.update({"status": "failed" if failure else "passed", "finished_at": datetime.now(timezone.utc).isoformat(), "error": failure})
    (smoke.output / "report.json").write_text(json.dumps(smoke.report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{'FAIL: ' + failure if failure else 'PASS: native Android smoke completed.'}\nArtifacts: {smoke.output}", file=sys.stderr if failure else sys.stdout, flush=True)
    return 1 if failure else 0


if __name__ == "__main__":
    raise SystemExit(main())
