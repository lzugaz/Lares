# Privacy

Lares is open source software that you run on your own computer or server. This page says what it
stores and what it sends, and to whom. It covers the desktop, web and phone apps and this website.

## The short version

- Your chats, files and bots are stored on the Lares server you use. If you set Lares up on your
  own computer, that is your computer.
- The app does not report your use of it to the Lares project. Usage analytics and error reports
  are off unless whoever runs your server turns them on.
- To work, Lares does connect to other services: the AI model you choose, web search, GitHub for
  updates and the others listed below.

## What is stored, and where

The server keeps your account (name, email, password in scrambled form or passkey), chats, files,
memory, routines, settings, and the keys and passwords you save for your bots. Chat messages,
files, memory and saved secrets are encrypted in storage unless the person running the server turns
that off. Some things are not, such as names, dates and messages from connected messaging apps. For security the server also records sign-ins and
sensitive changes with the network address and browser, for 90 days unless it is set otherwise.

The desktop app keeps its settings and the keys to your server's data in a folder on your computer.

If someone else runs your server, they control it and can access what is on it. Ask them how they
handle your data.

## What leaves the server, and when

**AI models.** What you write, the files you attach, and what a bot needs to answer (its
instructions, memory and results of its tools) go to the model you connect. A model running on your
own computer keeps this there. A cloud provider handles it under its own terms.

**Web search and pages.** When a bot searches the web, the search goes to public search engines,
directly or through a search service that was configured. No account is needed for the built-in
search. When a bot opens a web page, that site sees the visit.

**Integrations, messaging apps and other services you connect.** Email, calendar, chat apps,
connectors, plugins, MCP servers, voice, memory and cloud computer services receive what is needed
to do what you ask. Nothing goes to them until they are set up.

**Voice.** Spoken input is turned into text by your computer's or browser's speech recognition, or
by the voice service set up on your server. Some browsers send the audio to their maker.

**Privacy mode.** **Keep everything on this computer**, in Settings, General, Privacy, blocks
hosted models, web access, online apps, outgoing email and messages, cloud computers and
telemetry.

## Downloads and update checks

These requests send no chats or files. The service that receives one sees your network address.

- The desktop app asks GitHub whether there is a new version. The Microsoft Store version gets
  updates from the Store.
- Setting up Lares on your computer downloads its parts from GitHub's container registry, and local
  models from the Ollama registry when you choose one. Screen control, voice and some Mac parts are
  downloaded from GitHub, and the speech-to-text model from Hugging Face.
- On Windows, **Set up Docker for me** downloads Docker Desktop's installer from Docker
  (desktop.docker.com), only after you agree. Docker's own terms apply to Docker Desktop.
- The Marketplace downloads its list from uselares.dev, without your account or any identifier.
- Plugin catalogs are read from GitHub.
- A server may ask GitHub whether it is out of date.
- To show a website's icon, the server fetches it from that website.

## Error reports and usage analytics

Both are off in a normal installation.

If the person running a server turns on error reporting, crash and error details go to the
collector they chose. They do not include your messages, name, email or network address.

If they turn on usage analytics, the server sends events such as account creation, screens opened,
message counts and whether a bot's work succeeded, under a scrambled identifier. Message text is
not included. On a server that charges for use, answers to the sign-up survey are included, with
email addresses removed.

A server can also be set to send detailed traces of bot work to a collector. They include what was
said only if its operator turns that on as well.

## Using your phone away from home

This is off until you turn on **Allow phones to connect** under Phone access, and is not used with
**Same network only** or your own HTTPS address. Your phone and computer then
meet at a relay that the Lares project runs on Cloudflare, at relay.uselares.dev. It passes their
messages along end to end encrypted: neither the project nor Cloudflare can read them, and they are
not stored. The relay does see the network addresses of the computer and the phone, when they
connect, and the size and timing of the messages. At home the phone connects to the computer
directly, though the computer stays connected to the relay while the setting is on. You can enter
the address of your own relay instead.

## Phone notifications

On phones, notifications travel through Expo's push service and Apple's or Google's. They can
include the bot's name and part of what it says. The app never downloads code from Expo; new versions
come from the App Store or the file you installed.

## Reporting a reply

**Report this reply** opens a new issue on GitHub in your browser. Lares sends nothing. Issues are
public: write only what you want others to see.

## This website

uselares.dev sets no cookies of its own. To show the latest version, your browser asks GitHub. The
company hosting the website receives your network address, as any website host does, and may count
visits.

## Deleting your data

In Settings, General, **Delete account** permanently removes your account and data from the server.
Uninstalling the desktop app leaves its data folder and Docker volumes on your computer; delete
them to remove everything. Data already sent to a model provider or another service stays subject
to its terms.

## Changes and questions

Changes to this page are recorded in the project's public history. To ask a question, open an issue
at [github.com/lzugaz/lares/issues](https://github.com/lzugaz/lares/issues). Issues are public, so
leave out personal details.
