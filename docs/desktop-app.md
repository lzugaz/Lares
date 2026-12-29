# Desktop app

The desktop app for Mac, Windows and Linux runs the same Lares as the web, and can also run
everything on your own computer.

## Install

Download it from the [releases page](https://github.com/lzugaz/Lares/releases). On Windows you can also install with
`winget install Lares.Lares`, and on Linux from the Snap Store (the Linux AppImage needs FUSE 2).

## Choose a server

The first time it opens, the app asks which server to use:

- **This computer**: run your own Lares locally in Docker. If Docker isn't installed, the app offers
  the Docker Desktop download (Docker Engine on Linux) and carries on by itself once Docker is
  installed and open; if Docker is installed but stopped, the app opens it. Everything, including
  your bots' computers, then runs on your machine. It is yours alone: the app signs you in as the
  owner by itself (no login, sign-up or sign-out screen, on Mac and Windows), nobody else can create
  accounts on it, and only this computer can reach it by default. A browser pointed at it shows no
  form either; open the app instead. A plain self-hosted server keeps its own sign-in.
- **Existing instance**: connect to a Lares server you or your team already run. Enter its
  **Server address** and choose **Check connection**.

To switch later, pick a previously used server in the app menu or use **Change Lares Server…**
(Cmd+Shift+K, or Ctrl+Shift+K on Windows and Linux). Each server keeps its own sign-in.

> [!NOTE]
> A local server keeps running after you quit the app, so routines still run. Choose
> **Quit and Stop Bots** in the app menu to shut it down.

## Keep this computer awake

When Lares runs on **This computer**, the app stops the computer going to sleep on its own while a
bot is working, including a routine run, and lets it sleep again when the work ends or is waiting on
you. **Settings → Computers → Keep this computer awake while bots are working** turns this off.

- The display can still turn off and lock.
- Closing a laptop lid or choosing **Sleep** still puts the computer to sleep, and so can a low
  battery. Some Linux desktops don't let apps delay sleep.
- It only holds while the app is running. On Windows and Linux, closing the window quits the app,
  unless **Always on** is on.
- It does not wake a sleeping computer for a scheduled routine.

## Always on

When Lares runs on **This computer**, the **Always on** switch at the bottom of the sidebar keeps it
reachable. It is also in the tray menu and in **Settings → Computers**, and is off until you turn it
on. It opens no network access: [Phone access](./self-host-clients.md) and what the server listens on stay
as they were.

While it is on:

- The computer does not go to sleep on its own, whether or not a bot is working. The screen can
  still turn off and lock.
- Closing the window leaves Lares in the tray (Mac: in the menu bar) instead of quitting it.
- Lares starts when you sign in to the computer, without opening a window, and starts its local
  server. It does not start before someone signs in, so after a restart you need to sign in once.
- **Windows:** closing the lid does nothing while the computer is plugged in. Lares asks before it
  changes this the first time. It sets **When I close the lid → Plugged in** to **Do nothing** on
  the power plan in use, and on another plan you switch to. The battery setting is never changed, so
  a closed laptop on battery goes to sleep. Turning the switch off, or uninstalling Lares, puts your
  own value back, unless you have changed it since. Updating Lares changes nothing. Quitting Lares
  leaves the lid setting as it is until you turn the switch off.
- **Mac and Linux:** keep the lid open. Closing it puts the computer to sleep. A Mac stays awake
  with the lid closed only with an external display, keyboard and power connected.

It still stops when you choose **Sleep**, shut down, or the battery runs out, so keep the computer
plugged in. If Windows or macOS refuses the hold or the start at sign-in, the switch turns itself
off and says why. If a policy or permission stops the lid change, the switch stays on and says that
closing the lid puts the computer to sleep.

On Windows, `powercfg /requests` (in an administrator terminal) lists **Lares: Always on** while the
switch is on.

**Modern Standby** (most newer Windows laptops; `powercfg /a` lists **Standby (S0 Low Power
Idle)**):

- **Plugged in,** Lares asks Windows to keep the system running, and Windows honors that for as
  long as the request is held.
- **On battery,** Windows drops that request five minutes after the computer's sleep timeout, so it
  can go into standby and stop answering even with the lid open. Nothing an app does prevents this.
- **Lid closed:** some Modern Standby laptops are reported to go into standby although the lid is
  set to **Do nothing**. Check yours once: close the lid while plugged in and try to reach Lares
  from another device after half an hour.

The Microsoft Store package keeps only the hold: it does not start at sign-in or change the lid
setting.

## Let bots use this computer

The desktop app can give bots access to the computer it runs on, to run commands and work with your
files.

- With **This computer**, the app asks **Where should bots run?** Choose **Docker** to keep bots in
  their own isolated computers, or **Use this Mac** (**Use this computer** on Windows and Linux) to
  let them work directly on yours. **Computer Access…** in the app menu changes this later, and
  **Revoke Local Computer Access** turns it off.
- With any HTTPS server, or a loopback server, turn on **Let bots use this computer**
  in **Settings → Computers** under **Your devices**. Your computer then shows as **Connected** or
  **Offline** there. Access belongs to the account that turned it on and ends when that account
  signs out, resets its password or signs out everywhere. Signing back in to the same account
  restores it without asking again.

Bots that run on this computer browse in their own Chrome or Edge window. See
[Browsing on your own computer](./computer.md#browsing-on-your-own-computer).

Either way, the app asks **Allow bots to use this computer?** before access is granted. See
[The bot's computer](./computer.md#use-your-own-computer).

> [!WARNING]
> With **Use this Mac**, bots can run commands without asking. Don't choose it for a server other
> people use.

## Route a bot’s browser through this computer

In the desktop app, open the bot’s **Settings** and choose **Browser routing**. This option is
available for a bot with **Own computer** in a private Space on an HTTPS server with paired
devices. Confirm in the native prompt to route all public HTTPS sites through this computer, or
optionally list specific website hostnames to limit routing.

The bot and its browser still run on the bot’s computer. Public HTTPS sites on port 443 (or only
the listed sites, if set) use the paired computer’s network connection when the computer is online
at the start of a run and the browser image supports routing. Private and local network addresses
are never routed through the paired computer. If the paired computer is unavailable at startup, the
browser uses its usual cloud connection. On a self-hosted bot computer with an operator-configured
browser proxy, the browser keeps using that proxy. Other traffic, including plain HTTP and WebRTC,
can still use the bot computer’s network. Activity shows the selected browser route. If the
connection drops mid-request, that request fails without being replayed through the cloud.

**Use cloud only** in the bot’s browser routing settings turns it off, including from the web app.
Changing the routing settings interrupts paired browsing for runs already in progress. Paired sites
can also fail to load during manual takeover, while the run is paused.
A paused run uses cloud routing when it resumes after you turn off desktop routing or replace the
selected pairing.

## Updates

The app checks for updates and downloads them in the background. When one is ready, an
**Install update** button appears at the bottom of the sidebar, or choose **Restart** when asked.
**Check for Updates…** in the app menu checks now.

## Dictation

On a Mac, dictation uses the Mac's own speech recognition, so it works without a
[voice provider](./voice-and-calls.md). If you declined the permission prompt, allow Lares under
**Speech Recognition** and **Microphone** in System Settings.

## Shortcuts

Windows and Linux use Ctrl where macOS uses Cmd. Press Cmd+/ to see every shortcut that works where
you are.

- Cmd+N: create a bot, group or space.
- Cmd+Shift+N (desktop app): start a group chat.
- Cmd+K: open the command menu to jump to a bot, page or setting, or run an action.
- Cmd+Shift+A (desktop app): connect apps.
- Cmd+Shift+M: choose the chat's model, when the model shows beside Send.
- Cmd+Shift+E: switch to the model's next thinking level.
- Cmd+Shift+, : open the chat's details.
- Cmd+I: jump to the message box.
- Cmd+D in an empty message box: dictate. Press it again to send.
- Cmd+1 to Cmd+9 (desktop app): open one of the first nine bots in the sidebar.
- Ctrl+Tab / Ctrl+Shift+Tab (desktop app): switch to the next or previous bot.
- Cmd/Ctrl+Shift+Down / Cmd/Ctrl+Shift+Up (browser): switch to the next or previous bot.
- Cmd+[ / Cmd+] (Alt+Left / Alt+Right on Windows and Linux, desktop app): go back or forward.
- Cmd+F (desktop app): find text in the open chat.
- Cmd+Shift+F (desktop app): search for bots in the sidebar.
- Cmd+B: show or hide the sidebar.
- Cmd+, (desktop app): open Settings.
- Esc in the message box: stop the bot's reply.
- Typing anywhere outside a text field starts a message.

The dock icon shows a badge count of unread chats. The tray icon also shows unread chats and
includes **Quick Ask** to bring Lares forward and focus the composer. On macOS, the menu bar lists
up to five recently active bots and a **Settings…** (`⌘,`) item.

**Mercury** (off until you turn it on in **Settings → Computers**) adds a global
shortcut that opens a floating pill at the bottom of the screen: type or say something and it is done on this computer; see
[Use your own computer](./computer.md#do-things-from-anywhere).
