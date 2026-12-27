# Signing the Mac app

Without an Apple Developer account, the Mac release is ad-hoc signed: a downloaded copy is blocked until the person opens System Settings, Privacy & Security, and clicks Open Anyway. With the six secrets below, `release-lares-mac` signs the app and the `.pkg` with your certificates and has Apple check them (notarization), so the download opens normally.

Until all six are set, releases keep working as they do now. If only some are set, the Mac build stops and names the missing ones.

## What you need

Membership in the [Apple Developer Program](https://developer.apple.com/programs/), which is paid yearly. An individual membership is enough. The certificates carry the legal name on the account, and macOS can show it.

## Set it up once

1. **Certificates.** You need a **Developer ID Application** certificate, which signs the app, and a **Developer ID Installer** certificate, which signs the `.pkg`. On a Mac, open Xcode, Settings, Accounts, choose your team, click Manage Certificates and add both with **+**. Without a Mac, make a key and a signing request for each with OpenSSL and upload them on [Apple's certificate page](https://developer.apple.com/account/resources/certificates/add). Apple refuses a request that was already used, so each certificate needs its own key.
2. **Export them.** Save each certificate with its key as its own `.p12` file, both with the same password. Keychain Access does this under My Certificates. With OpenSSL 3, `pkcs12 -export` needs `-certpbe PBE-SHA1-3DES -keypbe PBE-SHA1-3DES -macalg sha1`, or macOS cannot read the file. Keep a private backup.
3. **Notarization key.** In App Store Connect, open Users and Access, Integrations, and create a **Team key** with the Developer role. Download the `.p8` file (it can be downloaded once) and note the Key ID and the Issuer ID.
4. **Add the secrets.** In the GitHub repository, open Settings, Secrets and variables, Actions, and add:

   | Secret                           | Value                                 |
   | -------------------------------- | ------------------------------------- |
   | `DESKTOP_MAC_CSC_LINK`           | The Application `.p12` file as base64 |
   | `DESKTOP_MAC_INSTALLER_CSC_LINK` | The Installer `.p12` file as base64   |
   | `DESKTOP_MAC_CSC_KEY_PASSWORD`   | The password of both files            |
   | `APPLE_API_KEY_ID`               | The Key ID                            |
   | `APPLE_API_ISSUER`               | The Issuer ID                         |
   | `APPLE_API_KEY_P8`               | The whole text of the `.p8` file      |

5. **Try it.** Run `release-lares-mac` by hand from the Actions tab. It signs, notarizes and checks everything but publishes nothing.

Never commit these files or paste them into a chat or an issue.

## What changes for people

- A browser download opens after the usual "downloaded from the internet" question.
- An installed ad-hoc copy updates itself to the signed one. macOS may ask once more for the permissions it had (microphone, screen, accessibility) and for keychain access, because the app now has a different signature. Later updates keep them, since the signature stays the same.
- The certificates expire after a few years. Renew them before that; copies already installed keep working.

## After the first signed release

Remove the Open Anyway instructions from the website, the disk image backdrop (`apps/desktop/assets/dmg-background.svg` and its two PNGs), `README.md`, `docs/desktop-mac-without-docker.md` and the comments in `scripts/install-mac.sh`.
