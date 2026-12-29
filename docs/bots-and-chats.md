# Bots and chats

Each bot is a teammate with one continuous chat, its own instructions and memory, and a computer to
work on.

## Create a bot

Your first bot, a personal assistant called **Wick**, is created when you sign up. Each account has one, listed first, with a character of its own that no other bot can have; you can rename or delete it, though not change its look, and copies of it are ordinary bots. To add another, choose **Create** (the **+** at
the top of the sidebar), then **New bot**. Give it a name and choose **Create**.

Wick sits under **Personal assistant** in the sidebar. Its panel lists:

- **Goals**: bigger things with a plan. Ask for one ("help me plan a week in Lisbon") and Wick writes the steps, starts on the first and keeps them current. Tick a step yourself, or choose **Finish goal**. Under **Notes** you see what it has found and decided, and can correct it.
- Its routines, what it finished lately, and what it remembers about you.

When something is not ready yet, such as tickets not on sale, Wick sets up its own check, messages you when that changes and then stops. It can also [message you first](#bots-that-write-first) with something useful.

Wick also helps with shopping: it finds and compares products, [watches a price](routines.md#a-products-price), reports your [spending limit](approvals.md#spending-limit) and what counts against it, prepares a purchase up to your approval, and follows orders and returns through your connected apps and the browser. It cannot change a limit or skip an approval, and it answers about your spending only in your own chat with it.

Then tell it its job in the chat, in plain words. It asks for anything else it needs, such as a
sign-in or an app to connect.

> [!TIP]
> One bot per job works best: an inbox bot, a research bot, a bot for one client. Each keeps its own
> history and memory, so it gets better at that job over time.

## Bots that write first

Any bot with something to go on can message you without being asked: a result you were waiting for, a follow-up on something you left open, something coming up, the next step of a goal, or a question about its job. In a group of your bots, the one that spoke last writes. A bot with nothing to say stays quiet, and a new bot with no job asks once what you want it for.

**Writes to you first** in a bot's settings sets how often, or **Never**. At **Normal**, Wick writes about once a day and another bot you use about every other day. All your bots together send at most three of these messages a day, at least three hours apart, between 9:00 and 20:00 in your time zone, and not while you are chatting. A bot whose last three went unanswered writes half as often until you write to it. Ideas come only where you alone read the chat; in a shared space a bot only follows up on its open work.

In these turns a bot can look things up, ask you and keep its notes, but cannot send, buy or book anything or use a computer. They use your model like any other message, at most six turns a day, including the ones where it decides there is nothing to say.

## Marketplace

**Marketplace** has ready-made teams and bots. Open it from **+** beside your chats, or from
**Connect apps** or **Skills**. Looking around adds nothing to your account: each page shows
everything it will add before you choose **Install** or **Create bot**.

### Teams

A team is two or three bots and a group chat with all of them in it. The first is the lead, the one
you talk to: a message that names nobody goes to the lead alone, and **@** brings in the others.
Installing opens the group, where the lead asks a few questions and then starts working.

| Team lead | For                                                                                       |
| --------- | ----------------------------------------------------------------------------------------- |
| Fama      | Marketing: plan, write posts, check results. Posts only with your yes.                    |
| Vulcan    | Coding: build, review, test.                                                              |
| Argus     | Research: find sources, check facts, write it up with links.                              |
| Moneta    | Money: track bills and subscriptions, prepare invoices. Never pays; not financial advice. |
| Minerva   | Studying: explain, quiz, plan revision.                                                   |
| Janus     | Job search: find openings, tailor your resume truthfully, prepare for interviews.         |
| Vesta     | Home: meals, shopping lists, family calendar, chores. Orders only with your yes.          |

Installing a team you already have opens it. **Remove** on its page moves its bots and group chat to
**Archived**, after you confirm; restore the group to get them back. Installing and removing teams is
in the web and desktop apps; an installed team's chat works everywhere.

Teams are downloaded from the Lares website when you open Marketplace, without an account or any
identifier. Offline, the ready-made bots still show. A downloaded team can contain only names,
instructions, skills, paused routines and the names of apps it works with: no keys, servers or code.

### Ready-made bots

Ready-made bots cover common jobs: a morning briefing, inbox triage, pull request reviews, and a
weekly digest of topics you follow. Each shows an example of what it sends.

Creating one adds the bot's instructions, a skill to your library, and a routine that stays paused
until you turn it on. Nothing is connected for you: the new chat asks for the apps the bot works
with, and it still works without them where it can. Creating the same one again opens the bot you
already made.

## Talk to it

Type in the composer and press Enter. You can keep chatting while a bot works, and **Stop** ends
the current run.

- **Attach file** adds files and images. If the bot's model can't read images, you can still
  send the picture as a file for the bot to work with.
- Type **@** to mention another bot, a group, a routine or a connected app.
- Type **/** at the start of a message to use a [skill](./skills.md).
- Hover a message to **React**, **Reply**, **Copy**, or **Pin** (up to 20 pinned messages per chat,
  accessible from the chat header). Select text in a reply to quote just that part; you can quote
  several passages in one reply. On an image message, you can skip the image in future model turns
  while keeping it visible in chat.
- Hold the microphone to talk instead of typing. See [Voice and calls](./voice-and-calls.md).

Bots reply with formatted text, tables, charts, files and [pages](./pages.md). Files they send open
in a preview and can be downloaded. Every file a bot has sent is also listed under **Artifacts** in
the account menu. Bots can find files you sent them long ago, so "the lease I sent you" works
without sending it again.

For shopping questions, bots can show up to ten products in the chat, each with at least one photo
and with prices, ratings, stores and links when available. Products appear as cards that scroll
sideways, and if a product's photos fail to load, its card shows the store's letter instead. On the
web, you can flip through up to five photos on each card. Photos follow **Load web images automatically**: while it is off, cards show the store's
letter and a **Show photos** button loads the photos that are waiting.

When something is left open until a known time ("I'll send the contract on Friday"), the bot may
set itself a follow-up for then. It stays quiet if the item is already done.

When a bot needs something from you, it posts a card in the chat: a question, an
[approval](./approvals.md), or a request to take over its screen. Cards never block the chat; you
can answer later.

## Bot settings

On web and desktop, click the bot's name at the top of the chat to open its settings.

- **Name** and avatar: pick a shape and color, or upload an image.
- **Notifications**: **When it finishes or needs input**.
- **Open work**: the to-do list the bot keeps for itself. You can add, complete or remove items.
- **Memory**: what the bot has written down. See [Memory](./memory.md).

Under **Advanced**:

- **Model** and **Thinking**: override the [model](./models.md) for this bot.
- **Computer**: **Team** or **Private**. See [The bot's computer](./computer.md).
- **Voice**: **Read replies aloud** and the bot's voice.
- **Permissions**: **Allow cross-space bot communication** (for bots linked to chat apps only) and
  [**Manage other bots**](./fleet-management.md).
- **Instructions**: the bot's standing instructions. You can also ask the bot in chat to change
  them, or its name, model, thinking, voice and read-aloud; instruction and setting changes
  show **Undo** in the chat. Memory scope stays in Settings, since shared memory changes what the bot can read.
  **Instruction history** lets you restore an earlier version.
- **How other bots see it**: a short description other bots read when deciding whom to ask.
- **Tools**: **Disable a tool** the bot should never use.
- **Reply in short texts** (with the **Short texts** lab enabled): the bot replies in brief
  text-message bubbles and places long deliverables on a saved page with a short summary in chat.
- **Export** downloads the bot's setup as a file, which [Import an agent](./import-an-agent.md#from-lares)
  can read; a space's settings export several bots as one `.zip`. **Clear conversation** empties
  the chat.

## Organize the sidebar

Right-click a bot in the sidebar to **Pin** it, **Move to** a section, **Mark as Unread**,
**Duplicate**, **Archive** or **Delete** it. Archived bots can be restored later. **Export chat**
downloads a bot or group conversation as a Markdown file (from the sidebar menu on web and desktop).

## Find things

- **Search** in the sidebar searches bots and conversations. Press Cmd+K (Ctrl+K on Windows and
  Linux) to jump to any bot.
- **Activity** in the sidebar lists every run, with search by bot name and filters for status
  and date. Use it to find a run that failed or is waiting on you.
- **Artifacts** in the account menu lists every file bots have made, with search and a date filter.
