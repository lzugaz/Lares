# App Store listing for Lares

Text and answers for App Store Connect. How a build gets there is in [mobile-release.md](./mobile-release.md).
Nothing here submits the app: the account owner does that by hand.

## Listing

| Field              | Text                                                                                     |
| ------------------ | ---------------------------------------------------------------------------------------- |
| Name               | Lares: AI Team                                                                           |
| Subtitle           | Your AI team on your phone                                                               |
| Category           | Productivity                                                                             |
| Price              | Free                                                                                     |
| Keywords           | `ai,assistant,agents,bots,chat,private,self hosted,local,team,automation,tasks,messages` |
| Privacy policy URL | `https://www.uselares.dev/privacy/`                                                      |
| Support URL        | `https://github.com/lzugaz/lares/issues`                                                 |

The first version is for iPhone only (`supportsTablet` in `app.json`), so it needs no iPad screenshots.

### Description

Message your AI team from your phone.

Lares runs on your own computer. This app connects to it, so you can read and answer your chats wherever you are.

- See all your chats in one list, with your assistant on top
- Message one bot, or a group working together
- Approve or decline what a bot asks to do
- Attach photos and files, or dictate a message
- Open the tables, pages and files your bots send you
- Create a new bot from a name and one line about its job

Pair once by scanning a code. Messages between your phone and computer are encrypted when you turn on access away
from home.

You need Lares on your computer, which is free from uselares.dev. Your computer has to be on, online and running
Lares.

## How a reviewer can try it

Apple asks for a working demo account, with its server switched on for the whole review. A reviewer cannot be expected
to install Lares on a computer, so give them a server to sign in to instead of a code to scan: pairing codes last five
minutes.

The review server is a separate copy of Lares, never one somebody uses:

- Its own database and one account, made for the review, with made-up chats. New sign-ups off.
- No connected apps, no saved keys other than the model's, no payment wallet, no access to the computer it runs on.
- A model with a low spending limit, or a local one.
- Reached at an `https://` address, for example through a Cloudflare Tunnel, so no router port is opened.
- On from the moment of submitting until the app is approved, then deleted with its account and model key.

Put the address, account and password in App Store Connect only, never in this repository.

### Notes for the reviewer

```text
Lares is a phone client for Lares, open source software people run on their own computer.
To try it without a computer, use our test server:

1. Open the app and tap "Use a custom server".
2. Enter <TEST SERVER ADDRESS>.
3. Sign in with <TEST ACCOUNT AND PASSWORD>.
4. Allow AI data sharing when asked. It names the AI service that receives messages.
5. Open the first chat, type "What can you do?" and send. An answer appears.
6. Open the chat with an approval waiting to see Approve and Decline.

The app shows messages, not a computer's screen. It downloads no code. There is nothing to buy.
To report an AI reply, touch and hold it and choose "Report this reply".
To delete the account, open Settings and choose "Delete account".
```

## What could get it refused

- **The reviewer cannot sign in or get an answer** (2.1). The most likely reason. Try the steps above on a phone that
  has never been paired, on mobile data, just before submitting.
- **AI data sharing** (5.1.2). The app asks before anything is sent to an AI service, and it can be withdrawn.
- **Reporting AI replies** (1.2). The report opens a public GitHub issue and needs a GitHub account. A reviewer may ask
  for a simpler way.
- **Needs a computer.** Say so in the description, as above.

Rules change: check the current [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
before submitting.
