# Rewardly — Android app

Rewardly (by ISHAIL PRODUCTIONS) packaged for Google Play: a Capacitor
Android shell around a fully bundled static web app in `www/`.

- **Package id:** `ca.nexglobe.rewardly`
- **Version:** 1.0 (versionCode 1)
- **Backend:** the owner's Firebase project `rewardly-e42cd`
  (Email/Password auth + Cloud Firestore). The app embeds only the
  public Firebase web config. Data model: `users/{uid}` (profile,
  Kamai Coins balance, stats, daily counters, withdrawal requests) and
  `users/{uid}/transactions` (the coin ledger) — the same model as the
  live Rewardly web app.
- **Economy:** Kamai Coins are earned only — no deposits, no in-app
  purchases, no gambling. 10 coins = ₹1; signup bonus 50; referral join
  bonus 100; daily bonus 25; spin up to 100 (5/day); ad break +10
  (10/day); missions +15/+25/+15; minimum withdrawal 1,000 coins (₹100).
  Games pay no coins for score — playing counts toward daily missions.

## Layout

- `www/` — the bundled web app (HTML/CSS/JS + Firebase compat SDK in
  `www/vendor/`, so the app needs no CDN at runtime).
- `android/` — Capacitor Android project (minSdk 24, targetSdk 36).
- `resources/` — icon/splash masters (PNG) used to fill `android/.../res`.
- `docs/` — public Privacy Policy and Terms pages (GitHub Pages):
  https://dhull239197.github.io/rewardly-app/privacy.html and
  https://dhull239197.github.io/rewardly-app/terms.html
- `publish/` — upload keystore + `keystore.properties` (chmod 600,
  **gitignored, never committed**). `android/app/build.gradle` reads the
  signing config from there.
- `codemagic.yaml` — the Codemagic Android release workflow (signed
  .aab). See the header of that file for the one-time Codemagic setup
  (secure env group `rewardly`).

## Local build (if a working Gradle daemon is available)

```sh
npm ci
npx cap sync android
cd android && ./gradlew bundleRelease   # needs publish/keystore.properties
```
