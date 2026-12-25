# Signing the Mac app

Without an Apple Developer account, the Mac release is ad-hoc signed: a downloaded copy is blocked until the person opens System Settings, Privacy & Security, and clicks Open Anyway. With the five secrets below, `release-lares-mac` signs the app and the `.pkg` with your certificates and has Apple check them (notarization), so the download opens normally.

Until all five are set, releases keep working as they do now. If only some are set, the Mac build stops and names the missing ones.

## What you need

Membership in the [Apple Developer Program](https://developer.apple.com/programs/), which is paid yearly. An individual membership is enough. The certificates carry the legal name on the account, and macOS can show it.

## Set it up once

1. **Certificates.** In Xcode, open Settings, Accounts, sign in, choose your team and click Manage Certificates. Use **+** to add a **Developer ID Application** certificate and a **Developer ID Installer** certificate. The first signs the app, the second the `.pkg`.
2. **Export them.** In Keychain Access, under My Certificates, select both, choose File, Export Items, save them as one `.p12` file and pick a password. Keep a private backup of this file.
3. **Notarization key.** In App Store Connect, open Users and Access, Integrations, and create a **Team key** with the Developer role. Download the `.p8` file (it can be downloaded once) and note the Key ID and the Issuer ID.
4. **Add the secrets.** In the GitHub repository, open Settings, Secrets and variables, Actions, and add:

   | Secret                         | Value                                                                        |
   | ------------------------------ | ---------------------------------------------------------------------------- |
   | `DESKTOP_MAC_CSC_LINK`         | The `.p12` file as base64. `base64 -i certificates.p12 \| pbcopy` copies it. |
   | `DESKTOP_MAC_CSC_KEY_PASSWORD` | The password you picked in step 2                                            |
   | `APPLE_API_KEY_ID`             | The Key ID                                                                   |
   | `APPLE_API_ISSUER`             | The Issuer ID                                                                |
   | `APPLE_API_KEY_P8`             | The whole text of the `.p8` file                                             |

5. **Try it.** Run `release-lares-mac` by hand from the Actions tab. It signs, notarizes and checks everything but publishes nothing.

Never commit these files or paste them into a chat or an issue.

## What changes for people

- A browser download opens after the usual "downloaded from the internet" question.
- An installed ad-hoc copy updates itself to the signed one. macOS may ask once more for the permissions it had (microphone, screen, accessibility) and for keychain access, because the app now has a different signature. Later updates keep them, since the signature stays the same.
- The certificates expire after a few years. Renew them before that; copies already installed keep working.

## After the first signed release

Remove the Open Anyway instructions from the website, the disk image backdrop (`apps/desktop/assets/dmg-background.svg` and its two PNGs), `README.md`, `docs/desktop-mac-without-docker.md` and the comments in `scripts/install-mac.sh`.
