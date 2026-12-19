#!/usr/bin/env python3
"""Fill and submit the App Store Connect record from apps/mobile/app-identity.json.

    source ~/.config/kinh-tang-pali/store.env        # ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH
    python3 scripts/store_asc.py listing             # info, localizations, age, price, availability
    python3 scripts/store_asc.py screenshots <dir>   # <dir>/ios-iphone-6.9/*.png, <dir>/ios-ipad-13/*.png
    python3 scripts/store_asc.py status              # build processing + version state
    python3 scripts/store_asc.py replace-review <old-build> <new-build>  # cancel the exact one-item review submission
    python3 scripts/store_asc.py submit <build>      # attach build N and submit for review

Owner-confirmed declarations (2026-12-02): the app shows third-party content (reference
translations credited to their translators); every age-rating item is none; release
automatically after approval; free in every territory except mainland China.
App Privacy has no public API and is answered in App Store Connect.
Credentials come only from the environment; nothing secret is read from or written to the repo.
"""
from __future__ import annotations

import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import jwt  # PyJWT

try:
    from .store_media import screenshot_files
except ImportError:  # Executed as a script from apps/mobile.
    from store_media import screenshot_files

BASE = "https://api.appstoreconnect.apple.com"
BUNDLE_ID = "io.github.streamentry.kinhtangpali"
IDENTITY = json.loads((Path(__file__).resolve().parent.parent / "app-identity.json").read_text())
LOCALES = {"vi": "vi", "en": "en-US"}  # app-identity key -> App Store locale
COPYRIGHT = "2026 CLOUDJET SOLUTIONS PTE. LTD."
VERSION = IDENTITY["version"]
EXCLUDED_TERRITORIES = {"CHN"}
REVIEW_CONTACT_SOURCE = "6840298882"  # an existing Cloudjet app whose App Review contact is reused
AGE_ENUMS = ["alcoholTobaccoOrDrugUseOrReferences", "contests", "gamblingSimulated", "gunsOrOtherWeapons",
             "horrorOrFearThemes", "matureOrSuggestiveThemes", "medicalOrTreatmentInformation",
             "profanityOrCrudeHumor", "sexualContentGraphicAndNudity", "sexualContentOrNudity",
             "violenceCartoonOrFantasy", "violenceRealistic", "violenceRealisticProlongedGraphicOrSadistic"]
AGE_BOOLS = ["advertising", "ageAssurance", "gambling", "healthOrWellnessTopics", "lootBox", "messagingAndChat",
             "parentalControls", "unrestrictedWebAccess", "userGeneratedContent", "datingAndRelationships",
             "sharedLocation", "socialMedia", "socialMediaAgeRestricted"]
REVIEW_NOTES = (
    "Kinh Tang Pali is a reading and listening companion for the Pali Canon (Buddhist scripture) in Vietnamese, "
    "with Pali and English shown alongside. No sign-in is needed.\n"
    "The interface detects English or Vietnamese on first launch and can be changed in Settings > Language. "
    "English opens the available English passages by default; Vietnamese opens Việt 2026.\n"
    "A quiet daily reminder is local and opt-in. Tapping it opens the most recently listened sutta, or today's reading; it never starts audio automatically.\n"
    "Share links open the public sutta page. Private notes are not included in shares.\n"
    "Native features beyond the scripture pages: background audio narration with lock-screen controls; "
    "previous/next track navigation in the same audio version; listening history, position and bookmarks saved "
    "on the device. Recent reading and listening appear on Home; bookmarks and full history are under Saved. "
    "Progress backup/restore is in Settings & backup > Export/Import.\n"
    "Offline test: install on a clean device in Airplane Mode. The library opens without a download prompt. "
    "Choose Trung Bộ and open MN 1. The Pali, English and "
    "project Vietnamese segments remain readable; turn on search to find a passage. Audio streams and requires "
    "internet. Re-enable the network, play from MN 2, test previous/next, auto-next and saved listening history.\n"
    "Third-party content: reference translations are credited to their translators on every page and on the "
    "Sources page; the Pali root text is public domain (SuttaCentral)."
)
WHATS_NEW = {
    "vi": "Audio tiếp tục chuyển bài khi ứng dụng chạy nền và khi khóa màn hình. Có thể dừng sau bài đang nghe. Lời nhắc mở bài đọc hoặc nghe gần nhất; không tự phát audio.",
    "en-US": "Audio advances reliably in the background and with the screen locked. Stop after the current sutta. Daily reminders open your latest reading or listening place; audio starts only when you tap Play.",
}
SCREENSHOT_SETS = {"ios-iphone-6.9": "APP_IPHONE_67", "ios-ipad-13": "APP_IPAD_PRO_3GEN_129"}
ASC_LOCALE_KEYS = {locale: key for key, locale in LOCALES.items()}


class AscError(RuntimeError):
    pass


def locale_screenshots(root: Path, folder: str, locale: str) -> list[Path]:
    key = ASC_LOCALE_KEYS.get(locale)
    if key is None:
        raise AscError(f"unsupported screenshot locale {locale}")
    return screenshot_files(root, folder, key, limit=10)


def _token() -> str:
    now = int(time.time())
    key = Path(os.environ["ASC_KEY_PATH"]).read_text()
    return jwt.encode({"iss": os.environ["ASC_ISSUER_ID"], "iat": now, "exp": now + 1100, "aud": "appstoreconnect-v1"},
                      key, algorithm="ES256", headers={"kid": os.environ["ASC_KEY_ID"]})


def request(method: str, path: str, body: dict | None = None, ok=(200, 201, 204)) -> dict:
    url = path if path.startswith("http") else BASE + path
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, method=method, data=data,
                                 headers={"Authorization": "Bearer " + _token(), "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            raw = resp.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as err:
        detail = err.read().decode(errors="replace")
        if err.code in ok:
            return json.loads(detail) if detail else {}
        raise AscError(f"{method} {path} -> {err.code}: {detail[:800]}") from None


def get(path: str) -> dict:
    return request("GET", path)


def rel(type_: str, id_: str) -> dict:
    return {"data": {"type": type_, "id": id_}}


def post(type_: str, path: str, attributes: dict, relationships: dict | None = None) -> dict:
    data: dict = {"type": type_, "attributes": attributes}
    if relationships:
        data["relationships"] = relationships
    return request("POST", path, {"data": data})


def patch(type_: str, path: str, id_: str, attributes: dict | None = None, relationships: dict | None = None) -> dict:
    data: dict = {"type": type_, "id": id_}
    if attributes:
        data["attributes"] = attributes
    if relationships:
        data["relationships"] = relationships
    return request("PATCH", path, {"data": data})


def app_id() -> str:
    found = get(f"/v1/apps?filter[bundleId]={BUNDLE_ID}")["data"]
    if len(found) != 1:
        raise AscError(f"expected one app for {BUNDLE_ID}, found {len(found)}")
    return found[0]["id"]


def editable_version(app: str, version: str = VERSION, create: bool = False) -> str:
    states = ("PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED")
    versions = [v for v in get(f"/v1/apps/{app}/appStoreVersions")["data"]
                if v["attributes"].get("platform") == "IOS"
                and v["attributes"].get("versionString") == version]
    if len(versions) > 1:
        raise AscError(f"expected at most one editable iOS version {version}, found {len(versions)}")
    if versions:
        item = versions[0]
        state = item["attributes"]["appStoreState"]
        if state in states:
            return item["id"]
        raise AscError(f"iOS version {version} is not editable (state {state})")
    if not create:
        raise AscError(f"iOS version {version} does not exist yet")
    created = post("appStoreVersions", "/v1/appStoreVersions", {
        "platform": "IOS", "versionString": version, "copyright": COPYRIGHT,
        "releaseType": "AFTER_APPROVAL",
    }, {"app": rel("apps", app)})
    return created["data"]["id"]


def upsert_localization(list_path: str, type_: str, parent_rel: str, parent_type: str, parent_id: str,
                        locale: str, attrs: dict) -> None:
    existing = {l["attributes"]["locale"]: l["id"] for l in get(list_path)["data"]}
    if locale in existing:
        patch(type_, f"/v1/{type_}/{existing[locale]}", existing[locale], attrs)
    else:
        post(type_, f"/v1/{type_}", {"locale": locale, **attrs}, {parent_rel: rel(parent_type, parent_id)})


def set_app_info(app: str) -> None:
    patch("apps", f"/v1/apps/{app}", app, {"contentRightsDeclaration": "USES_THIRD_PARTY_CONTENT"})
    info = [i for i in get(f"/v1/apps/{app}/appInfos")["data"]
            if i["attributes"].get("state") != "READY_FOR_DISTRIBUTION"][0]["id"]
    patch("appInfos", f"/v1/appInfos/{info}", info, relationships={
        "primaryCategory": rel("appCategories", "BOOKS"),
        "secondaryCategory": rel("appCategories", "REFERENCE")})
    for key, locale in LOCALES.items():
        listing = IDENTITY["storeListings"][key]
        upsert_localization(f"/v1/appInfos/{info}/appInfoLocalizations", "appInfoLocalizations", "appInfo",
                            "appInfos", info, locale,
                            {"name": listing["title"], "subtitle": listing["subtitle"],
                             "privacyPolicyUrl": IDENTITY["urls"]["privacyPolicy"]})
    age = get(f"/v1/appInfos/{info}/ageRatingDeclaration")["data"]
    attrs = {k: "NONE" for k in AGE_ENUMS if k in age["attributes"]}
    attrs.update({k: False for k in AGE_BOOLS if k in age["attributes"]})
    patch("ageRatingDeclarations", f"/v1/ageRatingDeclarations/{age['id']}", age["id"], attrs)


def set_version(app: str) -> None:
    vid = editable_version(app, VERSION, create=True)
    patch("appStoreVersions", f"/v1/appStoreVersions/{vid}", vid,
          {"versionString": VERSION, "copyright": COPYRIGHT, "releaseType": "AFTER_APPROVAL"})
    for key, locale in LOCALES.items():
        listing = IDENTITY["storeListings"][key]
        upsert_localization(f"/v1/appStoreVersions/{vid}/appStoreVersionLocalizations",
                            "appStoreVersionLocalizations", "appStoreVersion", "appStoreVersions", vid, locale,
                            {"description": "\n".join(listing["description"]),
                             "keywords": ",".join(listing["keywords"]),
                             "supportUrl": IDENTITY["urls"]["support"],
                             "marketingUrl": IDENTITY["urls"]["marketing"],
                             "whatsNew": WHATS_NEW[locale]})
    src_ver = get(f"/v1/apps/{REVIEW_CONTACT_SOURCE}/appStoreVersions?limit=1")["data"][0]["id"]
    src = get(f"/v1/appStoreVersions/{src_ver}/appStoreReviewDetail")["data"]["attributes"]
    contact = {k: src[k] for k in ("contactFirstName", "contactLastName", "contactPhone", "contactEmail")}
    attrs = {**contact, "demoAccountRequired": False, "notes": REVIEW_NOTES}
    detail = request("GET", f"/v1/appStoreVersions/{vid}/appStoreReviewDetail", ok=(200, 404)).get("data")
    if detail:
        patch("appStoreReviewDetails", f"/v1/appStoreReviewDetails/{detail['id']}", detail["id"], attrs)
    else:
        post("appStoreReviewDetails", "/v1/appStoreReviewDetails", attrs,
             {"appStoreVersion": rel("appStoreVersions", vid)})


def set_free_price(app: str) -> None:
    # Every app has an appPriceSchedule, even one with no price; only a manual price counts.
    if request("GET", f"/v1/appPriceSchedules/{app}/manualPrices", ok=(200, 404)).get("data"):
        return
    points = get(f"/v1/apps/{app}/appPricePoints?filter[territory]=USA&limit=200")["data"]
    free = [p for p in points if float(p["attributes"]["customerPrice"]) == 0.0][0]
    request("POST", "/v1/appPriceSchedules", {
        "data": {"type": "appPriceSchedules", "relationships": {
            "app": rel("apps", app), "baseTerritory": rel("territories", "USA"),
            "manualPrices": {"data": [{"type": "appPrices", "id": "${price}"}]}}},
        "included": [{"type": "appPrices", "id": "${price}", "attributes": {"startDate": None},
                      "relationships": {"appPricePoint": rel("appPricePoints", free["id"])}}]})


def set_availability(app: str) -> None:
    territories = [t["id"] for t in get("/v1/territories?limit=200")["data"]]
    refs = [{"type": "territoryAvailabilities", "id": f"${{{t}}}"} for t in territories]
    included = [{"type": "territoryAvailabilities", "id": f"${{{t}}}",
                 "attributes": {"available": t not in EXCLUDED_TERRITORIES},
                 "relationships": {"territory": rel("territories", t)}} for t in territories]
    request("POST", "/v2/appAvailabilities", {
        "data": {"type": "appAvailabilities", "attributes": {"availableInNewTerritories": True},
                 "relationships": {"app": rel("apps", app), "territoryAvailabilities": {"data": refs}}},
        "included": included}, ok=(200, 201, 409))


def upload_screenshots(app: str, root: Path) -> None:
    vid = editable_version(app, VERSION)
    locs = {l["attributes"]["locale"]: l["id"]
            for l in get(f"/v1/appStoreVersions/{vid}/appStoreVersionLocalizations")["data"]}
    for locale, loc_id in locs.items():
        sets = {s["attributes"]["screenshotDisplayType"]: s["id"]
                for s in get(f"/v1/appStoreVersionLocalizations/{loc_id}/appScreenshotSets")["data"]}
        for folder, display in SCREENSHOT_SETS.items():
            files = locale_screenshots(root, folder, locale)
            if not files:
                raise AscError(f"no screenshots in {root / folder}")
            set_id = sets.get(display) or post("appScreenshotSets", "/v1/appScreenshotSets",
                                               {"screenshotDisplayType": display},
                                               {"appStoreVersionLocalization": rel("appStoreVersionLocalizations",
                                                                                   loc_id)})["data"]["id"]
            for old in get(f"/v1/appScreenshotSets/{set_id}/appScreenshots")["data"]:
                request("DELETE", f"/v1/appScreenshots/{old['id']}")
            for file in files[:10]:
                _upload_one(set_id, file)
            print(f"{locale} {display}: {min(len(files), 10)} screenshots", flush=True)


def _upload_one(set_id: str, file: Path) -> None:
    data = file.read_bytes()
    shot = post("appScreenshots", "/v1/appScreenshots", {"fileName": file.name, "fileSize": len(data)},
                {"appScreenshotSet": rel("appScreenshotSets", set_id)})["data"]
    for op in shot["attributes"]["uploadOperations"]:
        chunk = data[op["offset"]:op["offset"] + op["length"]]
        req = urllib.request.Request(op["url"], method=op["method"], data=chunk,
                                     headers={h["name"]: h["value"] for h in op["requestHeaders"]})
        urllib.request.urlopen(req, timeout=300).read()
    patch("appScreenshots", f"/v1/appScreenshots/{shot['id']}", shot["id"],
          {"uploaded": True, "sourceFileChecksum": hashlib.md5(data).hexdigest()})


def status(app: str) -> None:
    for b in get(f"/v1/builds?filter[app]={app}&sort=-uploadedDate&limit=5")["data"]:
        a = b["attributes"]
        print("build", a["version"], a["processingState"], a.get("uploadedDate"))
    for v in get(f"/v1/apps/{app}/appStoreVersions")["data"]:
        a = v["attributes"]
        print("version", a["versionString"], a["appStoreState"], a.get("releaseType"))


def replace_pending_review_build(app: str, old_build: str, new_build: str) -> None:
    if (not old_build.isdigit() or not new_build.isdigit()
            or int(old_build) < 1 or int(new_build) <= int(old_build)):
        raise AscError("Build numbers must be positive, and the replacement build must be higher.")
    replacement_response = get(
        f"/v1/builds?filter[app]={app}&filter[version]={new_build}&include=preReleaseVersion&limit=200"
    )
    replacement = [b for b in replacement_response["data"] if b["attributes"].get("processingState") == "VALID"]
    if len(replacement) != 1:
        raise AscError(f"replacement build {new_build} is not processed (VALID) yet")
    build = replacement[0]
    version_id = build.get("relationships", {}).get("preReleaseVersion", {}).get("data", {}).get("id")
    pre_release_version = next(
        (item for item in replacement_response.get("included", [])
         if item.get("type") == "preReleaseVersions" and item.get("id") == version_id),
        None,
    )
    if version_id and pre_release_version is None:
        pre_release_version = get(f"/v1/preReleaseVersions/{version_id}").get("data")
    if not pre_release_version or pre_release_version.get("attributes", {}).get("version") != VERSION:
        raise AscError(f"replacement build {new_build} is not for App Store version {VERSION}")

    submissions = get(f"/v1/apps/{app}/reviewSubmissions?filter[platform]=IOS&filter[state]=WAITING_FOR_REVIEW&limit=200")["data"]
    candidates: list[tuple[str, str, str]] = []
    for submission in submissions:
        submission_id = submission["id"]
        response = get(f"/v1/reviewSubmissions/{submission_id}/items?include=appStoreVersion&limit=200")
        items = response.get("data", [])
        included = {item["id"]: item for item in response.get("included", [])
                    if item.get("type") == "appStoreVersions"}
        for item in items:
            version_id = item.get("relationships", {}).get("appStoreVersion", {}).get("data", {}).get("id")
            if not version_id:
                continue
            version = included.get(version_id)
            if version is None:
                version = get(f"/v1/appStoreVersions/{version_id}").get("data", {})
            attributes = version.get("attributes", {})
            if attributes.get("versionString") != VERSION:
                continue
            build_link = version.get("relationships", {}).get("build", {}).get("data")
            build_id = build_link.get("id") if isinstance(build_link, dict) else None
            if not build_id:
                build_link = get(f"/v1/appStoreVersions/{version_id}/build").get("data") or {}
                build_id = build_link.get("id") if isinstance(build_link, dict) else None
            if not build_id:
                raise AscError(f"iOS version {VERSION} has no attached build; refusing to remove a review item")
            current_build = get(f"/v1/builds/{build_id}").get("data", {}).get("attributes", {}).get("version")
            if str(current_build) == old_build:
                candidates.append((submission_id, item["id"], version_id))

    if len(candidates) != 1:
        raise AscError(f"expected one waiting review item for {VERSION} build {old_build}, found {len(candidates)}")
    submission_id, item_id, version_id = candidates[0]
    matching_submission = next(s for s in submissions if s["id"] == submission_id)
    if matching_submission.get("attributes", {}).get("state") != "WAITING_FOR_REVIEW":
        raise AscError("the matching review submission is no longer waiting; refusing to cancel it")
    items = get(f"/v1/reviewSubmissions/{submission_id}/items?limit=200").get("data", [])
    if len(items) != 1 or items[0].get("id") != item_id:
        raise AscError("the review submission contains other items; refusing to cancel the submission")

    response = patch("reviewSubmissions", f"/v1/reviewSubmissions/{submission_id}", submission_id, {"canceled": True})
    state = response.get("data", {}).get("attributes", {}).get("state")
    for attempt in range(60):
        if state == "COMPLETE":
            break
        if state != "CANCELING":
            raise AscError(f"App Store Connect did not confirm cancellation (state {state!r})")
        time.sleep(2)
        state = get(f"/v1/reviewSubmissions/{submission_id}").get("data", {}).get("attributes", {}).get("state")
    else:
        raise AscError("App Store Connect is still canceling the review submission; check its state before continuing")

    version_state = get(f"/v1/appStoreVersions/{version_id}").get("data", {}).get("attributes", {}).get("appStoreState")
    if version_state not in {"PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED"}:
        raise AscError(f"App Store Connect did not return version {VERSION} to an editable state (state {version_state})")
    print(f"cancelled one-item {VERSION} review submission for build {old_build}; replacement build {new_build} is VALID; version state {version_state}")


def submit(app: str, build_number: str) -> None:
    vid = editable_version(app, VERSION)
    builds = [b for b in get(f"/v1/builds?filter[app]={app}&filter[version]={build_number}")["data"]
              if b["attributes"]["processingState"] == "VALID"]
    if not builds:
        raise AscError(f"build {build_number} is not processed (VALID) yet")
    patch("appStoreVersions", f"/v1/appStoreVersions/{vid}", vid,
          relationships={"build": rel("builds", builds[0]["id"])})
    sub = post("reviewSubmissions", "/v1/reviewSubmissions", {"platform": "IOS"},
               {"app": rel("apps", app)})["data"]["id"]
    post("reviewSubmissionItems", "/v1/reviewSubmissionItems", {},
         {"reviewSubmission": rel("reviewSubmissions", sub), "appStoreVersion": rel("appStoreVersions", vid)})
    done = patch("reviewSubmissions", f"/v1/reviewSubmissions/{sub}", sub, {"submitted": True})
    print("submitted", sub, done["data"]["attributes"]["state"])


def main(argv: list[str]) -> int:
    if not argv or argv[0] not in {"listing", "screenshots", "status", "replace-review", "submit"}:
        raise SystemExit(__doc__)
    app = app_id()
    if argv[0] == "listing":
        for name, step in [("version", set_version), ("info", set_app_info),
                           ("price", set_free_price), ("availability", set_availability)]:
            step(app)
            print(f"{name}=ok", flush=True)
    elif argv[0] == "screenshots":
        upload_screenshots(app, Path(argv[1]))
    elif argv[0] == "status":
        status(app)
    elif argv[0] == "replace-review":
        if len(argv) != 3:
            raise SystemExit(__doc__)
        replace_pending_review_build(app, argv[1], argv[2])
    elif argv[0] == "submit" and len(argv) == 2:
        submit(app, argv[1])
    else:
        raise SystemExit(__doc__)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
