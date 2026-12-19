# Owner decision: anonymous usage statistics are on by default

**Decision date:** 2026-12-19
**Decision owner:** Project owner
**Scope:** the website (`src/`) and the Expo app (`apps/mobile`).

## Decision

On 2026-12-19 the owner asked to set up first-party telemetry across their app repositories with analytics as the goal, and chose:

- telemetry **on by default**, with an opt-out switch;
- wire everything;
- changes land as pull requests, merged when green, with the CI secrets set.

They then said "add kinh-tang-pali". This repository therefore ships anonymous usage statistics to the project's own server
(`https://telemetry.runlumi.app`, protocol: `docs/FACTORY.md` and `sdk/NATIVE.md` of the telemetry service) without a prompt. An earlier local
branch of this work was opt-in; the owner's decision replaces that policy. The service's native guide allows either policy as long as the
privacy text and store labels say which one is used.

## What the policy is

- A build that carries a configuration (endpoint, key, kid) starts telemetry with no prompt: the website on the first page view, the app on first launch.
  A build without a configuration sends nothing, creates nothing in storage and shows no telemetry UI.
- The switch is on by default. Website: the switch on `privacy/`. App: Settings, "Share anonymous usage statistics".
- Turning it off deletes the random install id and the unsent queue, stops sending, and stays off across restarts. On the web it also stops every other open tab.
  Turning it on again creates a new install id.
- Do Not Track and Global Privacy Control keep the website switch off and block sending. They never write the opt-out marker, so removing the signal restores the default.
- The Expo WebView companion reports nothing for the website, so one person is not counted twice.
- Minimal pages (the app download redirect) neither load Google Analytics nor telemetry, because they carry no privacy link.
- Allowlisted events only: session lifecycle (`first_open`, `session_start`, `session_end`, `active_day`, `telemetry_queue_loss`) and `feature_used` with
  `audio_play` or `search`, each at most once per page load or app run. Never text, search terms, URLs, passage ids, audio titles, reading positions, bookmarks or notes.
- No third-party analytics SDK. Google Analytics 4 is unchanged: it still loads on every page of the website, and the new switch does not control it.
  The privacy page says so.

## What stays true

No account, no ads, no sale of data. Reading positions, bookmarks, notes and listening history stay on the device. The privacy page, the app strings,
the store listing and `docs/mobile-app.md` were rewritten to match; they must not drift apart again.

## Identifiers the service sees

One stable app id per surface, kept apart on purpose. Distinct app id x environment pairs (the service allows 100 new pairs a day and 1,000 in total):

| App id | Environment | When |
|---|---|---|
| `io.github.streamentry.kinhtangpali.web` | `production` | GitHub Pages build with the secrets set |
| `io.github.streamentry.kinhtangpali` | `production` | store build |
| `io.github.streamentry.kinhtangpali` | `staging` | preview build (`EXPO_PUBLIC_APP_VARIANT=preview`), only if configured |
| `io.github.streamentry.kinhtangpali` | `development` | dev client or `__DEV__` build, only if configured |
| `io.github.streamentry.kinhtangpali.web` | `development` | local `astro dev` with `PUBLIC_TELEMETRY_*` set |

Expected live: 2 pairs (web production, app production). At most 5.

## Build configuration

Three values, never committed. Tests use only the cross-language vector key.

| Value | Format |
|---|---|
| endpoint | base URL, `https` only, no query or fragment, no `/v1/ingest` suffix: `https://telemetry.runlumi.app` |
| key | base64url of the 32-byte AES-256 ingestion key, exactly 43 characters of `A-Za-z0-9_-` (a shared client key: it can only seal events and is visible in any shipped bundle) |
| kid | key id, 1-32 characters of `A-Za-z0-9_-`; empty means `v1` |

- **Website:** `.github/workflows/pages.yml` maps the repository secrets `TELEMETRY_ENDPOINT`, `TELEMETRY_KEY`, `TELEMETRY_KID` to `PUBLIC_TELEMETRY_ENDPOINT/KEY/KID`
  for the `npm run build` step. With a secret unset (forks, pull requests, `ci.yml`) the site sends nothing and the privacy page has no statistics section.
- **App:** `EXPO_PUBLIC_TELEMETRY_ENDPOINT/KEY/KID`. EAS builds read them from EAS environment variables for the `production` and `preview` environments
  (`eas env:create`, plaintext visibility is fine for the key; do not echo values). Local release builds read them from the shell that runs `expo prebuild`
  or the Gradle/Xcode bundle step. `mobile-preview.yml` deliberately does not receive them: its emulator smoke test would create real events on every CI run.
- Configure the website and the app together. The site sends only when its own build is configured, and only such a build has the privacy section.
  An app build configured while the site is not would send without that disclosure.

## Store declarations (entered by hand, see `docs/mobile-app.md`)

- Apple App Privacy: Data Not Linked to You: Usage Data (Product Interaction), Identifiers (Device ID). No tracking.
  `apps/mobile/app.config.ts` carries the matching `ios.privacyManifests`.
- Google Play Data safety: App activity (App interactions), Device or other IDs. Collected, not shared, encrypted in transit.
- `expo-crypto` is a native module: the first build that includes this change needs a new native binary. A JS bundle on an older binary sends nothing.

## Known risks and open checks

- Not exercised on a physical device or in the stores. The unit, browser and jest tests are the evidence.
- `ITSAppUsesNonExemptEncryption` is `false`. The app now encrypts event payloads with AES-GCM in addition to TLS. Whether that changes the export-compliance answer
  is a question for the publisher; this change did not alter the flag.
- The install id lives in the progress database, so an operating-system backup can restore it to another device and make two devices share one id.
- Turning statistics off cannot delete what was already sent, because the id is gone; the server expires raw events after about 90 days.

## Changing this decision

Reverting to opt-in, removing the switch, adding an event, adding an analytics SDK or collecting anything that is not in the allowlist needs a new owner decision
recorded here, with the privacy page, app strings, store forms and tests changed in the same pull request.
