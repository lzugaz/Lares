# Mobile app

Read and answer your chats from your phone, and start new ones. Everything else is set up in Lares on the computer.

## Install

The phone app is not in the App Store or on Google Play yet. [Mobile builds and store releases](./mobile-release.md)
says how it is built and what publishing it needs.

## Sign in

On the first screen, tap **Pair with computer** for Lares on your own computer, or **Use a custom server** to enter a
server's address. For a server on your local network, follow
[Connecting a phone on the same network](./self-host-clients.md#connecting-a-phone-on-the-same-network);
over Tailscale, follow [Connecting a phone over Tailscale](./self-host-clients.md#connecting-a-phone-over-tailscale).
To connect to the desktop app's **This computer** server, turn on **Phone access → Allow phones to connect** in desktop
**Settings → Computers** and scan the QR code or paste the pairing link; see
[Desktop "This computer" servers](./self-host-clients.md#desktop-this-computer-servers).

**Settings → Computer** switches to another computer or server.

A paired phone has no account and never asks you to sign in. If its pairing ends, for example after **Phone access**
is changed on the computer, it says it is no longer connected and offers **Pair with computer** again. A computer that
is only asleep or offline stays paired. **Settings → Disconnect** ends the pairing from the phone; pairing again needs
a new code. The sign-in form is for a server whose address you typed under **Use a custom server**.

## What you can do

- See all your chats in one list, your assistant on top, and search them by name. Swipe a chat to pin or mute it or
  change whether it is unread.
- Chat with a bot or a group, attach photos, videos, files or camera shots, dictate, and stop a reply.
  [Videos](videos.md) says what a bot gets from one.
- Answer a bot's questions, and **Approve** or **Decline** what it asks to do. Standing rules are made on the computer.
- Open the tables, pages and files a bot sends. They are read-only.
- Start a chat: pick a bot, pick several for a group, or make a bot from its name and one line about its job.

The first time you send something, the app asks permission to share it with the AI services your server uses. Review or
withdraw it later in **AI data sharing** in Settings.

## Notifications

The phone notifies you when a bot replies or needs an answer; tapping the notification opens that chat. Mute a chat by
swiping it. On Android, **Notifications** in Settings also chooses which kinds you get, including a live working status.
