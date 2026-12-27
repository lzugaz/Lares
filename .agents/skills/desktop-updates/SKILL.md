---
name: desktop-updates
description: Keep "Restart to update" working in the desktop app. Use before changing the updater, the Windows installer, electron-builder or electron-updater, how Lares quits, or any process Lares starts, and when someone reports that an update does not install or Lares does not reopen.
---

# Desktop updates

An update that fails leaves people without the app, and the fix can only reach them by the update that is broken. Treat every change here as if it cannot be taken back.

## What must stay true

1. **Lares quits only once the installer is running.** On Windows `updates/windows-installer.ts` starts it and waits; `electron-updater`'s own `quitAndInstall` quits without looking, so never call it there.
2. **A failure keeps Lares open and says what to do.** Never quit first and hope.
3. **The old version stays until the new one is in place.** The installer patch (`patches/app-builder-lib@*.patch`) puts it back and opens it when a file is held.
4. **Nothing Lares starts may outlive it from inside the app folder.** Give a child process a working folder in the user data folder, and end it on quit. A held file shows "Lares cannot be closed".
5. **The old version does the updating.** A fix to the updater only helps from the release after it, and a fix to the installer helps at once. Test both directions.

## Test it

Unit tests do not prove an update works. `release-lares-windows` does: on a real Windows machine it presses the button in the last release, in the new build, and with an update that Windows refuses. It runs on each push that touches these files, and a release is not published until it passes. For a change elsewhere that could matter (a new helper process, an Electron upgrade), run it by hand:

```sh
gh workflow run release-lares-windows.yml --ref <branch>
```

Never remove a case, make it optional or publish around it. When someone reports a failure it did not catch, add that case to `apps/desktop/scripts/check-windows-update.mjs` first, see it fail, then fix it.

## When someone reports it

Ask for the version they have and the exact words of any Windows box. "Lares cannot be closed" is a held file (3 and 4). A Windows security or administrator prompt is the unsigned installer (`docs/windows.md`); Smart App Control blocks it completely, so downloading it again does not help and only signing fixes it. Otherwise, someone who is stuck can run the newest installer over the old one; bots and chats live outside the app folder and are kept.
