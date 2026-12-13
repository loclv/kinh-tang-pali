#!/usr/bin/env python3
"""Fill and submit the App Store Connect record from apps/mobile/app-identity.json.

    source ~/.config/kinh-tang-pali/store.env        # ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH
    python3 scripts/store_asc.py listing             # info, localizations, age, price, availability
    python3 scripts/store_asc.py screenshots <dir>   # <dir>/ios-iphone-6.9/*.png, <dir>/ios-ipad-13/*.png
    python3 scripts/store_asc.py status              # build processing + version state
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
    "The interface detects English or Vietnamese on first launch and can be changed in Settings > Language.\n"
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
    "vi": "Có gợi ý bài kinh ngắn mỗi ngày. Giao diện tự nhận diện Anh/Việt lần đầu; đổi trong Cài đặt.",
    "en-US": "Get a short sutta suggestion each day. The app detects English or Vietnamese on first launch; change it in Settings.",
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
    if not argv or argv[0] not in {"listing", "screenshots", "status", "submit"}:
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
    else:
        submit(app, argv[1])
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
