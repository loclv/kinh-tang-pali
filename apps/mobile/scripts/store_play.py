#!/usr/bin/env python3
"""Push the Google Play listing and release from apps/mobile/app-identity.json.

    source ~/.config/kinh-tang-pali/store.env     # GOOGLE_PLAY_SA (service-account JSON, outside git)
    python3 scripts/store_play.py publish <media-dir> <versionCode> draft|completed
    python3 scripts/store_play.py status

<media-dir> holds play/icon-512.png, play/feature-1024x500.png and android-phone/*.png
(optionally android-tablet-10/*.png). The bundle is build/release/kinh-tang-pali-android-<versionCode>.aab.
One edit carries contact details, the vi and en-US listings, graphics, the bundle and the production
release, then commits. A draft app's first release can only be staged as `draft`; it is sent for
review from Play Console. Later releases can use `completed`.
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

try:
    from .store_media import screenshot_files
except ImportError:  # Executed as a script from apps/mobile.
    from store_media import screenshot_files

import jwt  # PyJWT

PACKAGE = "io.github.streamentry.kinhtangpali"
APP = Path(__file__).resolve().parent.parent
IDENTITY = json.loads((APP / "app-identity.json").read_text())
LOCALES = {"vi": "vi", "en": "en-US"}  # app-identity key -> Play language
BASE = f"https://androidpublisher.googleapis.com/androidpublisher/v3/applications/{PACKAGE}"
UPLOAD = f"https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/{PACKAGE}"
RELEASE_NOTES = {
    "vi": "Audio tiếp tục chuyển bài khi ứng dụng chạy nền và khi khóa màn hình. Có thể dừng sau bài đang nghe. Lời nhắc mở bài đọc hoặc nghe gần nhất; không tự phát audio.",
    "en-US": "Audio advances reliably in the background and with the screen locked. Stop after the current sutta. Daily reminders open your latest reading or listening place; audio starts only when you tap Play.",
}
TOKEN_REQUEST_TIMEOUT_SECONDS = 30
_token: dict = {}


class PlayError(RuntimeError):
    pass


def listing_screenshots(media: Path, group: str, language_key: str) -> list[Path]:
    locale = LOCALES.get(language_key)
    if locale is None:
        raise PlayError(f"unsupported Play listing language {language_key}")
    return screenshot_files(media, group, locale)


def token() -> str:
    if _token.get("exp", 0) > time.time() + 60:
        return _token["value"]
    sa = json.loads(Path(os.environ["GOOGLE_PLAY_SA"]).read_text())
    now = int(time.time())
    assertion = jwt.encode({"iss": sa["client_email"], "scope": "https://www.googleapis.com/auth/androidpublisher",
                            "aud": "https://oauth2.googleapis.com/token", "iat": now, "exp": now + 3600},
                           sa["private_key"], algorithm="RS256")
    body = f"grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion={assertion}".encode()
    with urllib.request.urlopen(
        urllib.request.Request("https://oauth2.googleapis.com/token", data=body),
        timeout=TOKEN_REQUEST_TIMEOUT_SECONDS,
    ) as resp:
        tok = json.loads(resp.read())
    _token.update(value=tok["access_token"], exp=now + tok["expires_in"])
    return _token["value"]


def call(method: str, url: str, body: dict | None = None, raw: bytes | None = None,
         content_type: str = "application/json") -> dict:
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(url, data=data, method=method,
                                 headers={"Authorization": "Bearer " + token(), "Content-Type": content_type})
    try:
        with urllib.request.urlopen(req, timeout=900) as resp:
            text = resp.read()
            return json.loads(text) if text else {}
    except urllib.error.HTTPError as err:
        raise PlayError(f"{method} {url.split(PACKAGE)[-1]} -> {err.code}: "
                        f"{err.read().decode(errors='replace')[:600]}") from None


def _png(path: Path) -> bytes:
    if not path.is_file():
        raise PlayError(f"missing {path}")
    return path.read_bytes()


def discard_edit(edit_url: str, edit_id: str) -> None:
    try:
        call("DELETE", edit_url)
    except Exception as cleanup_error:
        print(f"warning: could not delete uncommitted Play edit {edit_id}: {cleanup_error}", file=sys.stderr)


def publish(media: Path, version_code: int, status: str) -> None:
    aab = APP / f"build/release/kinh-tang-pali-android-{version_code}.aab"
    if version_code < 1 or not aab.is_file():
        raise PlayError(f"missing release bundle for versionCode {version_code}: {aab}")
    assets: dict[str, dict[str, list[Path]]] = {}
    required = [media / "play/icon-512.png", media / "play/feature-1024x500.png"]
    for key, lang in LOCALES.items():
        phone = listing_screenshots(media, "android-phone", key)
        tablet = listing_screenshots(media, "android-tablet-10", key)
        if len(phone) < 2:
            raise PlayError(f"Play needs at least two phone screenshots for {lang}")
        assets[lang] = {"icon": [required[0]], "featureGraphic": [required[1]],
                        "phoneScreenshots": phone[:8], "tenInchScreenshots": tablet[:8]}
        required.extend(phone[:8])
        required.extend(tablet[:8])
    missing = [path for path in required if not path.is_file()]
    if missing:
        raise PlayError("missing Play listing media: " + ", ".join(str(path) for path in missing))

    edit = call("POST", f"{BASE}/edits", {})["id"]
    base, upload = f"{BASE}/edits/{edit}", f"{UPLOAD}/edits/{edit}"
    committed = False
    try:
        urls = IDENTITY["urls"]
        call("PUT", f"{base}/details", {"defaultLanguage": LOCALES[IDENTITY["defaultLocale"]],
                                        "contactEmail": urls["contactEmail"], "contactWebsite": urls["support"]})
        for key, lang in LOCALES.items():
            listing = IDENTITY["storeListings"][key]
            call("PUT", f"{base}/listings/{lang}", {"language": lang, "title": listing["title"],
                                                    "shortDescription": listing["shortDescription"],
                                                    "fullDescription": "\n".join(listing["description"])})
            for kind, files in assets[lang].items():
                # No tablet replacement is provided: keep any existing Play tablet
                # gallery instead of deleting it as a side effect of this release.
                if kind == "tenInchScreenshots" and not files:
                    continue
                call("DELETE", f"{base}/listings/{lang}/{kind}")
                for file in files:
                    call("POST", f"{upload}/listings/{lang}/{kind}?uploadType=media", raw=_png(file),
                         content_type="image/png")
            print(f"listing {lang}: {len(assets[lang]['phoneScreenshots'])} phone, "
                  f"{len(assets[lang]['tenInchScreenshots'])} tablet screenshots", flush=True)

        known = [b["versionCode"] for b in call("GET", f"{base}/bundles").get("bundles", [])]
        if version_code not in known:
            bundle = call("POST", f"{upload}/bundles?uploadType=media", raw=aab.read_bytes(),
                          content_type="application/octet-stream")
            if bundle["versionCode"] != version_code:
                raise PlayError(f"uploaded versionCode {bundle['versionCode']} != {version_code}")
            print("bundle uploaded", bundle["versionCode"], bundle.get("sha256"), flush=True)
        release = {"name": IDENTITY["version"], "versionCodes": [str(version_code)], "status": status,
                   "releaseNotes": [{"language": lang, "text": text} for lang, text in RELEASE_NOTES.items()]}
        call("PUT", f"{base}/tracks/production", {"track": "production", "releases": [release]})
        call("POST", f"{base}:commit")
        committed = True
        print("committed", status, flush=True)
    except BaseException:
        if not committed:
            discard_edit(base, edit)
        raise


def status() -> None:
    edit = call("POST", f"{BASE}/edits", {})["id"]
    base = f"{BASE}/edits/{edit}"
    try:
        track = call("GET", f"{base}/tracks/production")
        for release in track.get("releases", []):
            print("production", release.get("name"), release.get("status"), release.get("versionCodes"))
    finally:
        discard_edit(base, edit)


def main(argv: list[str]) -> int:
    if argv[:1] == ["publish"] and len(argv) == 4 and argv[3] in ("draft", "completed"):
        publish(Path(argv[1]), int(argv[2]), argv[3])
    elif argv[:1] == ["status"]:
        status()
    else:
        raise SystemExit(__doc__)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
