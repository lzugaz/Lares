# Microsoft Store listing for Lares

Text and answers for Partner Center. How a package gets there is in [windows.md](./windows.md#microsoft-store).
Nothing here submits the app: the account owner does that by hand.

**Owner:** marks an answer only the account owner can give or confirm.

## Listing

| Field              | Text                                                                       |
| ------------------ | -------------------------------------------------------------------------- |
| Product name       | uselares (the reserved name)                                               |
| Listing language   | English (United States), the only language the package declares            |
| Category           | Productivity                                                               |
| Price              | **Owner:** free is assumed; the app sells nothing                          |
| Markets            | **Owner**                                                                  |
| Privacy policy URL | `https://www.uselares.dev/privacy/`, built from [privacy.md](./privacy.md) |
| Website            | `https://www.uselares.dev`                                                 |
| Support contact    | `https://github.com/lzugaz/lares/issues`                                   |
| Copyright          | **Owner:** the name to show                                                |
| License terms      | Apache License 2.0, `https://github.com/lzugaz/lares/blob/main/LICENSE`    |

### Short description

Requires Docker Desktop to run on your own computer, or a Lares server you already have. Lares gives you AI bots that each do a job for you, with their own memory, routines and computer, using the AI model you choose.

### Description

Requires Docker Desktop, a separate program from Docker, Inc. (free for personal use), to run Lares on your computer. You can instead connect to a Lares server you already have.

Lares gives you AI teammates. Each bot has a job, its own memory, routines and a computer to work in. You talk to them like you text a person, one at a time or together in a group chat.

You choose the AI model. Run one on your own computer with Ollama, which you install separately, or connect an account you have with a model provider. A provider may charge you for what you use.

Bots can browse, work with files and run commands inside Docker containers. They send you tables, pages and files in the chat. With your permission they can also use apps and a browser on your computer, and Mercury, a small box you open with a shortcut, does what you say or type there. Some steps ask for your approval first.

Lares uses generative AI. Answers can be wrong or unsuitable, so check what matters. To report a reply, open the menu on it and choose Report this reply. That opens a GitHub issue for you to fill in and send.

Lares is open source under the Apache 2.0 license.

### Product features

- Bots with their own memory, instructions and routines
- Group chats where bots split the work and check each other
- Local models through Ollama, or your own account with a model provider
- A computer for each bot: browser, terminal and files in Docker
- Tables, pages and files your bots make for you
- Approve or decline steps before a bot takes them
- Mercury and screen control on your PC, only with your permission
- Routines that run on a schedule while your computer and Docker are on
- Search every message
- Voice dictation and calls with your bots
- Connect your own apps, integrations and MCP servers
- Open source, with your data on your own computer or server

### Search terms

Seven at most, 21 words in all, and no other product's name:

AI assistant, AI agents, local AI, private AI, chatbot, automation, self-hosted

### What's new in this version

Leave empty on the first submission. For a later update, paste the release's entry from [CHANGELOG.md](../CHANGELOG.md), shortened to 1500 characters. For the update that carries Mercury's new box (0.1.20):

```text
Mercury is now a pill at the bottom of your screen. It stays one line until there is something to
read or answer, you can drag it, and screenshots and screen sharing do not show it. The border
while Mercury is on no longer moves.
```

### Additional system requirements

Enter under **Minimum hardware**:

- Docker Desktop with WSL 2, installed separately (not needed to use an existing server)
- Hardware virtualization turned on
- 8 GB of memory
- 10 GB of free disk space, more for each local model

Enter under **Recommended hardware**:

- 16 GB of memory or more for several busy bots or a local model

**Owner:** confirm the memory and disk figures on a real Windows computer. Docker Desktop's own minimum is 4 GB of
memory; Lares uses about 1 GB and each busy bot computer up to 2 GB more. The app and computer images are about
1.3 GB to download and take several times that on disk.

The package is x64 and installs on Windows 10 version 1809 or later. This computer setup also needs a Windows version
Docker Desktop still supports.

## Partner Center questions

### Properties

| Question                                                       | Answer                                          |
| -------------------------------------------------------------- | ----------------------------------------------- |
| Does the app access, collect or transmit personal information? | Yes. Give the privacy policy URL above.         |
| Purchases outside Microsoft's commerce system                  | No. The app has nothing to buy.                 |
| Depends on non-Microsoft drivers or NT services                | No. Docker Desktop is named in the description. |
| Tested to meet accessibility guidelines                        | Leave unchecked; no such test was made.         |
| Pen and ink input                                              | No                                              |
| Install to other drives, automatic data backup                 | **Owner:** the defaults are fine                |

### Age ratings (IARC questionnaire)

**Owner:** you sign these. What follows from the code:

| Topic                                                                         | Answer                                                                             |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Kind of app                                                                   | Utility or productivity, not a game                                                |
| Violence, fear, sex, gambling, drugs, crude language in the app's own content | No                                                                                 |
| Generative AI content                                                         | Yes. Text from the model the user connects; no filter of Lares's own is promised.  |
| Users talk to or share content with each other                                | Yes on a shared server, where people are invited into spaces. No on This computer. |
| Shares the user's location with others                                        | No                                                                                 |
| Digital purchases                                                             | No                                                                                 |
| Web browser or unrestricted internet access                                   | Yes: bots browse and search the web                                                |

### Restricted capability: why the app needs runFullTrust

Lares is a Win32 desktop app built with Electron. It starts and stops its own services with Docker Desktop through the `docker` command, keeps a data folder in the user's profile, listens on the computer so those services can reach it when the user allows it, and, only with the user's permission, reads and controls other apps' windows for screen control. None of this is possible in an app container.

The package also declares `microphone`, for dictation and voice calls.

### Other answers

| Question                                  | Answer                                                   |
| ----------------------------------------- | -------------------------------------------------------- |
| Export (encryption)                       | **Owner:** the app uses standard TLS and data encryption |
| Publishing hold and date                  | **Owner**                                                |
| Trader status and contact details (EU)    | **Owner**                                                |
| Test server address, account and password | **Owner**                                                |

## Notes for certification

Fill the two placeholders in Partner Center only. Never put them in this repository.

```text
Lares needs a Lares server. Please test with our test server, which needs no other software:

1. Install and open Lares.
2. On the setup screen choose "Existing instance" (or the link "Connect to a server instead").
3. Enter <TEST SERVER ADDRESS> and continue.
4. Sign in with <TEST ACCOUNT AND PASSWORD>.
5. Open the bot in the sidebar, type "What can you do?" and send. An answer appears.
6. In the same chat ask "Write a short poem about a hearth." to see generated content.

Running Lares on the computer itself instead needs Docker Desktop (with WSL 2, which needs
virtualization), as the first line of the description says. Setup then offers "This computer",
downloads the Lares server images and starts them.

The app contains agent-desktop.exe (Apache-2.0), used only when the user turns on screen control.
It downloads no other Windows program. The Microsoft Store updates it.

Generative AI: bots answer with the AI model the user connects. To report content, open the
"More" menu on any bot reply and choose "Report this reply". It opens a new issue on the
project's GitHub page in the browser. Nothing from the chat is sent; the person writes the report.
```

## Screenshots

Partner Center takes PNG, 1366 by 768 or larger, up to 4K and 50 MB, one required and ten at most. These are 1920 by
1080, from made-up chats, in the desktop app's window:

```bash
pnpm exec tsx packages/testkit/src/screenshots/windows-store/screenshots.ts <out folder>
```

It needs Docker for a disposable Postgres (or `CI_POSTGRES_URL`) and Playwright's Chromium, and writes `plain/` and
`headline/`. Microsoft asks for no added marketing text on screenshots, so upload `plain/` and use these captions:

| Picture       | Caption                                                         |
| ------------- | --------------------------------------------------------------- |
| `01-chats`    | All your bots and chats in one list                             |
| `02-group`    | Bots work together in a group chat                              |
| `03-table`    | Open a table beside the chat                                    |
| `04-approval` | Approve or decline before a bot acts                            |
| `05-apps`     | Connect the apps you use                                        |
| `06-mercury`  | Press a shortcut and ask Mercury from anywhere on your computer |

`06-mercury` shows the pill of 0.1.20: leave it out for an older package. The pictures are drawn by the web app in
Chromium, with the window buttons added; compare them with the installed app before submitting. **Owner:** `05-apps`
and the sidebar name other companies' services, which the app connects to only after they are set up.

## What could get it refused

- **Reporting AI content.** Policy 11.16 (live generative AI) asks for a way to report unsuitable output to the developer and to act on reports. Every bot reply has "Report this reply", which opens a public GitHub issue and needs a GitHub account. Watch those issues and act on them. A tester may still ask for a private way to report. Also answer yes to the generative AI question in Partner Center.
- **Testers cannot run Docker.** Test machines may not allow virtualization. Without a working test server and account, expect a refusal for not being able to test.
- **Downloads and runs code.** Policy 10.2.2 limits downloaded code that changes what the app does. Lares pulls its server as Docker images of the same version, bots write and run code inside containers, and with permission run things on the PC. Say so plainly in the notes if asked.
- **Depends on other software.** Allowed when the description says so at the start. Do not move the Docker line.
- **Privacy policy.** Missing or not matching what the app does is a common refusal. Keep the page in step with the app.
- **Control of the computer.** Screen control and commands on the PC are off until the user allows them. A reviewer may still question them.
- **Certification kit warnings.** "Blocked executables" lists Electron's own files. It is optional and applies to Windows in S mode.

Check the current [Store policies](https://learn.microsoft.com/windows/apps/publish/store-policies) before submitting; they change.
