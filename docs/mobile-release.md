# Mobile builds and store releases

Lares's public repository does not contain production App Store Connect,
Google Play, Apple team, or private EAS submission identifiers. Those values
belong in the release operator's private configuration.

Self-hosters normally do not need to publish their own mobile app: the Lares
client can select a compatible server from the sign-in screen. If you distribute
your own branded build, use your own Expo and store accounts.

## Build without an Expo account

The `lares-phone` workflow builds both apps on GitHub's own runners. It needs no Expo or store account: Android comes out
as an APK and an app bundle (AAB), and iOS as an unsigned Simulator build that proves the app compiles.

To sign the Android app, make one upload key, keep a private backup of it, and add these repository secrets:

| Secret                      | Value                               |
| --------------------------- | ----------------------------------- |
| `ANDROID_KEYSTORE_BASE64`   | The keystore file as base64         |
| `ANDROID_KEYSTORE_PASSWORD` | Its password (used for the key too) |
| `ANDROID_KEY_ALIAS`         | The key's name in it                |

```sh
keytool -genkeypair -keystore lares-upload.jks -alias lares -keyalg RSA -keysize 4096 -validity 10000
```

Without them the build is signed with a public test key. Install that only to try the app: a phone refuses to update it
to a build signed with your real key, and Google Play rejects it.

The app has no default server, so its first screen asks people to pair their computer or enter a server address. Set
`EXPO_PUBLIC_API_URL` only for a build that belongs to one server.

## Configure a build

1. Link `apps/mobile` to an Expo project owned by your account.
2. Choose unique iOS and Android application identifiers.
3. Optionally set `EXPO_PUBLIC_API_URL` in the EAS build environment to give the
   app a default server. Production builds require it to be HTTPS.
4. Keep store application IDs, team IDs, signing credentials, API keys, and
   review-account credentials out of Git. To override upstream's iOS and Expo
   identifiers at build time without editing `apps/mobile/app.json`, set:
   - `LARES_IOS_BUNDLE_ID`: your iOS bundle identifier. The app extension's
     identifier follows it. When this differs from `app.json`'s bundle identifier and
     `LARES_EXPO_PROJECT_ID` is unset, upstream's Expo project ID, owner, and
     OTA updates are detached so the build cannot pull upstream bundles.
   - `LARES_APPLE_TEAM_ID`: your 10-character Apple Developer Team ID
     (`ios.appleTeamId`).
   - `LARES_EXPO_PROJECT_ID`: your Expo project ID for push tokens and OTA
     updates (`extra.eas.projectId` and `updates.url`).
   - `LARES_EXPO_OWNER`: optional Expo account or organization slug (`owner`).
     When omitted alongside `LARES_EXPO_PROJECT_ID`, upstream's `owner` is
     removed so EAS resolves ownership from the project ID.

   Keep these variables set for both `expo prebuild` and the native Xcode/EAS
   build (or in a local untracked `.env`), because `expo-constants` evaluates
   `app.config.ts` again during the native build phase.
5. Before a native iOS or Android build, run
   `pnpm --filter @lares/mobile exec expo install --check`. Attachment pickers
   and other Expo native modules must match the SDK. Use
   `pnpm exec expo install --fix` from `apps/mobile` if that check fails.

From `apps/mobile`:

```sh
eas project:init
eas env:create --environment production --name EXPO_PUBLIC_API_URL --value https://app.example.com --visibility plaintext
eas build --platform ios --profile production
eas submit --platform ios --profile production --latest
```

EAS can prompt for store identity interactively. For automated submission, add
the required identifiers through a private CI configuration or a short-lived
local change that is never committed.

Before submission, verify the production API, account deletion, sign-in,
notifications, store privacy answers, age rating, screenshots, support page,
and review account on a physical device.

## TestFlight with GitHub Actions, without a Mac

The `lares-testflight` workflow is started by hand (**Actions → lares-testflight → Run workflow**). It needs an Apple
Developer Program account (paid, yearly) and no Expo account. Until the workflow is on `main`, GitHub does not offer it.

1. In **App Store Connect → Users and Access → Integrations**, create a team API key with the **Admin** role and
   download the `.p8` file (offered once). Signing is Apple's cloud signing, which only Account Holder and Admin may use,
   so there is no certificate or profile to make.
2. Add the repository secrets `ASC_KEY_ID`, `ASC_PRIVATE_KEY` (the whole `.p8` file) and `APPLE_API_ISSUER` (the Issuer
   ID on the same page).
3. Run the workflow in **register** mode. It checks the key, creates the App IDs `dev.uselares.app` and
   `dev.uselares.app.notifications` with their capabilities if they are missing, and prints the Team ID and whether the
   app record exists. It is safe to run again.
4. In **App Store Connect → Apps → + → New App**, create the record for `dev.uselares.app`: platform iOS, a name, a
   primary language and any SKU. Apple has no API for this step.
   Ours is **Lares: AI Team** (Apple ID 6852989634, SKU `lares-ios`), because the name Lares was taken in the store.
   Under the icon the app is still called Lares (`CFBundleDisplayName`).
5. Run the workflow in **upload** mode, on the branch to build. It stops if the app record is missing, numbers the build
   one above the last upload, archives, signs and uploads.

Both modes work for the bundle identifier `dev.uselares.app` only. A fork changes it in `scripts/release/app-store-connect.mjs`
and `apps/mobile/app.json`.

**Export compliance.** `app.json` sets `usesNonExemptEncryption` to `false`: the app encrypts only with standard
protocols (HTTPS through iOS), so App Store Connect asks nothing per build. Whoever owns the account is responsible for
that answer and should check it again if the app gains its own encryption.

**Push notifications** are off in these builds: they need an Expo project and an APNs key (below), and the app asks for
no push token without a project ID.

## Push notifications for a server on your own computer

The computer only makes outbound requests. The app gives your server a push token; when a bot replies or needs an
answer, the server sends the notification to Expo's push service, which hands it to Apple. Nothing has to reach the
computer from outside, but the notification's title and text pass through Expo and Apple.

For your own build:

1. Create a free Expo project and set `LARES_EXPO_PROJECT_ID` when building. Without it the app gets no push token,
   because a build under your bundle identifier is detached from upstream's Expo project.
2. In Apple's developer site, under **Keys**, create a key with **Apple Push Notifications service** enabled.
3. On expo.dev, open the project → **Credentials** → iOS → your bundle identifier, and upload that key as the push key.

A server needs no setting for this. Other people can use your build with their own servers, since each server sends to
the tokens its own users registered. Leave Expo's enhanced push security off in that case, or every server would need
your `EXPO_ACCESS_TOKEN`.

## Reaching your computer away from home

There is no relay. The phone talks straight to the address you gave it, so a phone paired on your home Wi-Fi stops
reaching the computer when it leaves. The app then says it cannot reach the computer; notifications still arrive, but
opening a chat does not load. In the desktop app, **Phone access → Away from home** expects an `https://` address that
you already route to the computer.

| Way                                                                                       | Cost                  | Safety                                                                               |
| ----------------------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------ |
| [Tailscale](./self-host-clients.md#connecting-a-phone-over-tailscale) (`tailscale serve`) | Free personal plan    | Best: only your own signed-in devices can connect. The phone runs the Tailscale app. |
| Tailscale Funnel                                                                          | Free personal plan    | Public address. Anyone can reach the sign-in page, so close sign-ups.                |
| Cloudflare Tunnel                                                                         | A domain (yearly fee) | Public address, no open ports. Close sign-ups; an access proxy adds a second lock.   |
| Your own reverse proxy and router port forwarding                                         | A domain, your upkeep | Exposes your home address and whatever you fail to patch.                            |
| Run the server on a rented host instead                                                   | Monthly fee           | Always on, but your data lives on that host rather than your computer.               |

For any public address, limit accounts with [`SIGNUP_ALLOWLIST`](./self-host-accounts.md) and use a strong password.
An access proxy that needs a header works with the app's **Server → Headers**. The app refuses plain `http://` to a
public address.

## Release

Bump `expo.version` in `apps/mobile/app.json` when native code changes (see
Over-the-air updates below), then run the `release-mobile` workflow from `main`
with the App Store "What's New" text. It builds iOS on EAS, uploads it to App
Store Connect, puts the build on that App Store version with the notes, and
submits it for review; Apple releases it once approved. The same run submits a
production Android App Bundle to Google Play for review and publishes the
Android APK below. The stores review independently, so publication times differ.

It needs these repository secrets:

- `EXPO_TOKEN`: an Expo access token for the project.
- `ASC_APP_ID`: the app's Apple ID, shown under App Information in App Store
  Connect.
- `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_PRIVATE_KEY`: an App Store Connect API
  key with the App Manager role, from Users and Access > Integrations. The
  private key is the contents of the downloaded `.p8` file.

Re-running it for a version that is already in review leaves that submission
alone.

If the iOS upload succeeded but App Review submission failed, run `release-mobile`
with `ios_build_id` set to that finished EAS build's ID and the release notes.
This retries only App Review: it skips both Android jobs, the iOS build, and the
upload. The workflow verifies that the reused build belongs to this app and was
built with the production iOS profile. Review failures include Apple's associated
validation errors so missing metadata can be corrected before retrying.

## Google Play

Run `release-google-play` from `main` for an Android-only store release, or
`release-mobile` for both stores. The production EAS profile increments the
Android version code automatically and retains the production update channel
and managed upload key. The workflow checks native dependency compatibility,
builds an AAB, and requires its R8 report to show at least 25% optimization,
obfuscation, and shrinking, with a crash deobfuscation mapping included.

Configure a Google service account with access to publish this app in Play
Console, then assign its key under Android submissions in `eas credentials`.
EAS stores the key; do not commit it or add it to `eas.json`. The workflow uses
the existing `EXPO_TOKEN` secret to build and submit non-interactively. The
`GOOGLE_SERVICES_JSON` production file variable is also required for push.

The submit profile targets production with a completed rollout and sends the
changes for review. Submission success means Google accepted the upload, not
that it approved or published the app. Check Publishing overview and Production
in Play Console after submission, and inspect the new bundle's optimization
scores once processed. Managed publishing can delay release after approval.

## Android APK

Lares is not on Google Play yet, so Android people install the APK by hand.
`release-mobile` publishes it, or run the `release-android-apk` workflow from
`main` on its own. It builds the `android-apk` EAS profile, signed with the
project's managed keystore, and replaces the rolling `android` GitHub release,
so the download link stays the same:

```text
https://github.com/lzugaz/Lares/releases/download/android/lares.apk
```

The APK uses the production update channel, so JavaScript changes reach it
through the over-the-air updates below without a new APK. A Google Play install
is signed with Play's key, so switching from the APK to Play means uninstalling
the APK first.

## Android push

For Android push notifications, create a Firebase project and register the app's
Android package. Download `google-services.json` and, from `apps/mobile`, store
it as an EAS file environment variable:

```sh
eas env:set production --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --visibility secret
```

Keep the file and credentials out of Git. Upload an FCM V1 service account key
with `eas credentials` under Android > Google Service Account > FCM V1. Then
rebuild the APK: Firebase configuration is native, so an OTA update cannot add
it to an existing binary. Builds without the variable remain supported.

## Over-the-air updates

Production and preview builds include `expo-updates` and use the corresponding
EAS Update channel. The runtime version follows the public app version, so bump
`expo.version` whenever native code, config plugins, permissions, or native
dependencies change, then create and submit new store builds.

After the full GitHub Actions test suite passes on `main`, CI publishes a
production OTA update when the revision only changes the mobile JavaScript,
TypeScript, or bundled CSS. CI deliberately skips OTA publishing when native
configuration, modules, dependencies, assets, or the update workflow changed.
The repository needs an `EXPO_TOKEN` Actions secret with access to the linked
Expo project.

To publish a compatible update manually from `apps/mobile`:

```sh
eas update --platform all --channel production --environment production --message "Short description"
```

Installed release builds download a compatible update in the background on
launch and apply it after the next restart. Builds created before
`expo-updates` was configured cannot receive OTA updates and must be replaced
with a new iOS and Android build once.
