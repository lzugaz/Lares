# Microsoft Store listing for Lares

Text to paste into Partner Center. How to submit is in [windows.md](./windows.md#microsoft-store).

## Short description

Requires Docker Desktop (free for personal use) to run on your own computer. Lares gives you AI bots that each do a job for you, with their own memory, routines and computer, using the AI model you choose.

## Description

Requires Docker Desktop, a separate program from Docker, Inc., to run Lares on your computer. You can instead connect to a Lares server you already have.

Lares gives you AI teammates. Each bot has a job, its own memory, routines and a computer to work in. You talk to them like you text a person, one at a time or together in a group chat.

You choose the AI model. Run one on your own computer with Ollama, which you install separately, or connect an account you have with a model provider. A provider may charge you for what you use.

Bots can browse, work with files and run commands inside Docker containers. With your permission they can also use apps and a browser on your computer. Some steps ask for your approval first.

Lares uses generative AI. Answers can be wrong or unsuitable, so check what matters. To report a reply, open the menu on it and choose Report this reply. That opens a GitHub issue for you to fill in and send.

Lares is open source under the Apache 2.0 license.

## Product features

- Bots with their own memory, instructions and routines
- Group chats where bots split the work and check each other
- Local models through Ollama, or your own account with a model provider
- A computer for each bot: browser, terminal and files in Docker
- Screen control and a browser on your PC, only with your permission
- Routines that run on a schedule while your computer and Docker are on
- Voice dictation and calls with your bots
- Pages and dashboards your bots build for you
- Connect your own apps, integrations and MCP servers
- Open source, and your data stays in your own Docker volumes

## Keywords

AI assistant, AI agents, local AI, Ollama, chatbot, automation, self-hosted

## Why the app needs runFullTrust

Lares is a Win32 desktop app built with Electron. It starts and stops its own services with Docker Desktop through the `docker` command, keeps a data folder in the user's profile, listens on the computer so those services can reach it when the user allows it, and, only with the user's permission, reads and controls other apps' windows for screen control. None of this is possible in an app container.

## Privacy policy

Partner Center asks for a URL, and none ships with this repository that is written as a privacy policy. Publish one before submitting. It must say what the app sends and to whom: your chats to the model provider you connect, downloads of Docker images from ghcr.io and of models from Ollama, and anything an integration you connect receives.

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

At least one PNG of 1366 by 768 or larger. Take these from a Windows install with made-up content:

1. A chat with one bot doing a real task.
2. A group chat with two or three bots.
3. The Marketplace with its teams.
4. A bot's computer working in a browser.
5. Settings, Models, showing a local model.
6. The setup screen that offers This computer or an existing server.

## What could get it refused

- **Reporting AI content.** Policy 11.16 (live generative AI) asks for a way to report unsuitable output to the developer and to act on reports. Every bot reply has "Report this reply", which opens a public GitHub issue and needs a GitHub account. Watch those issues and act on them. A tester may still ask for a private way to report. Also answer yes to the generative AI question in Partner Center.
- **Testers cannot run Docker.** Test machines may not allow virtualization. Without a working test server and account, expect a refusal for not being able to test.
- **Downloads and runs code.** Policy 10.2.2 limits downloaded code that changes what the app does. Lares pulls its server as Docker images of the same version, bots write and run code inside containers, and with permission run things on the PC. Say so plainly in the notes if asked.
- **Depends on other software.** Allowed when the description says so at the start. Do not move the Docker line.
- **Privacy policy.** Missing or not matching what the app does is a common refusal.
- **Control of the computer.** Screen control and commands on the PC are off until the user allows them. A reviewer may still question them.
- **Certification kit warnings.** "Blocked executables" lists Electron's own files. It is optional and applies to Windows in S mode.

Check the current [Store policies](https://learn.microsoft.com/windows/apps/publish/store-policies) before submitting; they change.
