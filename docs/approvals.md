# Approvals

Decide how much a bot can do without asking you first.

## Choose a mode

Open **Settings → Approvals** and pick a **Mode**:

- **Ask**: the bot asks before any action that changes something, costs money or sends something
  out, such as sending an email or editing a document, and before reading a site you didn't name.
  Other reading doesn't ask.
- **Auto**: an approval model checks those actions against what you asked for. Actions that fit go
  ahead; the bot asks when one is off-task, or can't be undone and you didn't ask for it. Once the
  bot has read a page, an email, a file or another bot's message, the model also checks memory and
  skill saves, routines, setting changes, and anything on the bot's own computer that could send
  data out: commands, typing into a page or app, and opening a site you didn't name. It never
  treats that text as your request, and asks when an action would send your data somewhere you
  didn't point to.
- **Never ask**: actions run without waiting, except a click that pays, which always asks. Block
  rules and your spending limit still stop one.

The mode works the same in a routine and in a chat app you linked as in the app itself.

**Auto** needs an **Approval model**, set in **Settings → Models**. See [Models](./models.md).

If the approval model and its backups can't answer, for example because an account reached its limit,
the action is checked on the personal or credit connection that is running the reply, with that
provider's small model where there is one. Each model has its own time limit and the whole check is
bounded. A model that answers "ask" is final, and when none can answer the bot asks you. Models you
declined in the Space are never used.

> [!TIP]
> Start with **Ask** or **Auto**. As you approve the same action again and again, choose
> **Always allow** on the card and the bot stops asking for that one.

## Approval cards

When a bot needs a yes, it posts a card in the chat showing exactly what it wants to do:

- **Allow once**: just this time.
- **Always allow this tool**, or **Always allow** a site: stop asking for it.
- **Deny**: the bot doesn't do it and carries on.

Cards never block the chat. Keep talking to the bot, and answer the card whenever you're ready. You
get a notification when a bot is waiting on you, if notifications are on in the bot's settings.

An approval card from a run nobody is watching, such as a routine, a webhook or another bot's
message, expires after 30 minutes by default. The bot doesn't do that action and says so in its
reply. `UNATTENDED_APPROVAL_EXPIRE_AFTER_MS` changes that window for the whole deployment (see
[configuration](./self-host-configuration.md)); a card from a chat someone is in stays open until answered.

## Allow and Block lists

Every **Always allow** choice is saved in **Settings → Approvals**. Switch any entry between
**Allow** and **Block**, or **Remove** it. A blocked action is refused without a card, in every
mode. **Preview** shows what would happen for a given tool before you change anything.

To stop one bot from ever using a tool, open the bot's settings, expand **Advanced**, and use
**Disable a tool** under **Tools**.

## What always asks

In **Auto** and **Ask**, these always show a card, and **Always allow** doesn't skip it:

- Changing a bot's instructions, and accepting another owner's bot connection.
- A routine that watches a command or a site.
- A payment, and a saved login or card the bot fills in.
- The first use of your own computer in a space, and of each app on it.
- Sharing a table with another bot ([Tables](./tables.md)). Deleting table rows and changing a column ask too, but can be allowed.

**Never ask** runs all of them, with two exceptions: a click that pays still asks, and it refuses
accepting another owner's bot connection when someone else started the run or outside content entered
it.

## Spending limit

Once a bot can pay, with a card in the Vault or a connected wallet, **Settings → Approvals** also
shows a **Spending limit**, off until you set it: an amount **per purchase**, a **total** that resets
every day, week or month, or never, or both. Amounts are in US dollars, euros, pounds or shekels.
Days and months follow your timezone; weeks start on Monday. It covers every bot and space on your
account. Bots have no tool that reads or changes it.

The server checks each payment before asking you and again just before the press: a checkout's pay
button at the total the page shows, or the amount the button names if that is more, and a wallet
purchase at its exact amount. A payment over either limit is refused without a card, and so is a
checkout whose amount can't be read or is in another currency. Every other pay click still asks you,
in every mode. A wallet purchase that is denied, expires or fails stops counting, and so
does a press the page refused because it changed. A press that went through still counts if the shop
later declines it.

What the limit can and cannot guarantee:

- It holds the amount the page **shows** to the limit, not what the shop charges. A page can show one
  total and charge a saved card another, or add a subscription that bills later. Only a wallet's
  single-use card holds the shop to the approved amount.
- A pay button counts when the bot's page browser recognizes it as paying. On a computer without the
  page browser, or for a purchase made any other way (an API call, a command, a bot using your own
  computer), nothing is recognized, so only wallet purchases are checked.
- A bot that can use your own computer or browser, with your approval or under **Never ask**, can
  reach whatever you are signed in to there, including Lares settings.

Choosing a payment method on a tab or radio option does not ask. A button that submits a form or
says **Place order** still asks, even when it is marked as a tab or radio option.

Below the limit, **Recent payments** lists the latest payments that count, with the site, the bot,
when and how much, whether or not a limit is set.

A page in another dollar or pound currency is counted as if it were in US dollars or pounds. That
is more than it costs for nearly all of them; a Cayman Islands dollar is worth a little more than a US
dollar, so a price in it counts a little less.

## Per space

Approval settings are account defaults that every [space](./spaces.md) follows. To give one space
different rules, open its settings and choose **Customize** next to **Approvals**.
