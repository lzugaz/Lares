# The bot's computer

Every bot has a real computer with a browser, a terminal, files and a desktop, so it can do work
that needs more than a chat.

## Watch it work

On web and desktop, select the bot's name at the top of its chat and find **Computer** in the bot
panel. The preview shows the running screen beside the chat. Choose **Open** on the preview for a
full-window view, or **Wake** if the computer is asleep. The computer also starts when the bot needs
it and goes to sleep when idle. In the full-window view, choose **Save screenshot** to download a
picture of what the screen shows right now, such as a code or an error you want to keep.

On mobile, tap the bot's name at the top of its chat to open its profile, then tap **Computer**.

## Take control

Choose **Take control** to use the screen yourself, for example to sign in to a site. The header
shows **You have control** until you choose **Release control** (**Release** on mobile). You can
copy and paste text to and from the remote desktop directly in the built-in viewer.

When the bot hits something only you can do, such as a CAPTCHA or a code texted to your phone, it
asks you to take over. The header shows **Needs you**. Do the step, then choose **I’m done**, or
**Skip** to let the bot carry on without it.

> [!TIP]
> Want the bot to sign in by itself next time? Ask it to save the login. See
> [Reusable credentials](./bot-secrets.md).

## Team or Private

In the bot's settings under **Advanced**, **Computer** is **Team** or **Private**.

- **Team** (the default): bots in the [space](./spaces.md) share one Team Computer, with the same
  files and installed tools. Each bot gets its own screen and browser, and sites you sign in to are
  carried over to the other bots.
- **Private**: the bot gets a computer of its own. Use it when files or sign-ins must not be shared
  with other bots.

## Run computers on your own Boat account

If you have a [Boat](https://boat.dev) account, your Team Computers can run there instead of on the
machines Lares provides. Boat bills you for the time they run, and that time doesn't count against
your Lares computer allowance.

1. Open **Settings → Computers**.
2. Under **New computers run on**, choose **Boat**, then **Sign in to Boat**.
3. On Boat, check what Lares asks for and choose **Allow**.

Each Team Computer moves to your Boat account the next time it starts, with its files. Private
Computers stay on Lares's machines. The computers appear in your Boat account like any other
sandbox. Lares can delete only the ones it created.

To stop, choose **Default** under **New computers run on**. Lares signs out of Boat straight away,
and your computers run on Lares's machines again the next time they start. If Boat ends the
sign-in, Settings shows **Sign in to Boat again**.

On a self-hosted server, the operator turns this on first. See
[Computer providers](./self-host-sandbox-providers.md#signing-in-instead-of-pasting-keys).

## Files

Bots save their work on the computer and send you the results as files in the chat. Every file a bot
has sent is also under **Artifacts** in the account menu.

Ask a bot to attach a screenshot of its own graphical computer to a Lares chat, or include the
request in a routine. The bot takes a fresh screenshot when it calls `attach_file` with
`screenshot: true`. The image appears as an ordinary attachment on web, desktop, and mobile,
subject to the same access, approvals, and size limits. Anyone who can access the attachment can
see everything visible in the screenshot, including sensitive information on the screen.
If a run starts from an outside request or reads outside content, sharing a screenshot goes
through approval and is blocked in Never ask mode.

To have a bot react to files changing, use a [routine](./routines.md) that watches a folder.

## Fix a computer

On web and desktop, open the bot's computer. If the screen cannot connect, try **Reconnect**. If the computer failed to start, try
**Restart computer**.
If a repair is available, its button appears with the error.

On mobile, open the bot's profile and choose **Edit**, then **Advanced**. A repair action appears
when the computer is in an error state.

**Restore last save** puts the computer back to its last saved workspace, rebuilding its system
where it can. Unsaved work is lost.

## Use your own computer

In the [desktop app](./desktop-app.md), bots can also run commands and use apps on the computer the
app is installed on. Turn on **Let bots use this computer** in **Settings → Computers** under
**Your devices**. This works with Lares Cloud, an HTTPS server you connect to, and a
loopback server.
Using apps on screen works on Mac and Windows; on a Mac, allow Lares under **Accessibility** and
**Screen Recording** in System Settings.

In every [approval mode](./approvals.md), a bot asks before it first uses each app in a space, and
on a connected server before its first command there too, unless a Block rule refuses it. **Allow
in this space** covers the rest of that space, in any chat. Bots use your apps only in chats you
start with your own bots, never from routines or other people's messages.

### Ask about your screen

Turn on **Ask about my screen** next to **Let bots use this computer** in **Settings → Computers**.
Lares asks once to confirm. Then **Cmd+Shift+Space** (**Ctrl+Shift+Space** on Windows and Linux)
opens a small box above your other windows. It has taken a picture of the window in front, or of
the whole screen when that window can't be captured, and shows it as a thumbnail you can remove
with **×**. Pick a bot, ask your question, and the answer streams into the box. **Open in Lares**
continues the chat in the full app. **Do it for me** asks the bot to do it on your computer, and
the usual approvals apply: approve in the app. Choose another shortcut by clicking it in settings;
it must include Command, Control or Alt.

On a Mac, allow Lares under **Screen Recording** in System Settings the first time. Windows asks
for nothing.

### Share your screen in a call

In a voice call, one to one or in a group, choose **Share screen** and pick a screen or window.
While you share, **Sharing screen** with **Stop** stays on screen, even when the call is minimized,
and other people in a group call see that you are sharing. Lares sends a picture only when the
screen changed, at most every 2 seconds, scaled to 1280 pixels on its long edge. The bot's next
spoken turn sees the latest pictures (up to three, for motion). Say "do that for me" and the bot
uses your computer, with the usual approvals. Sharing stops when you hang up or close the window.

Both only work with a bot whose model takes images. If it doesn't, Lares sends no picture and says
so; pick a vision model, for example a local Qwen3-VL or Gemma 4 from the model list. With
[privacy mode](./models.md) on, pictures go only to models on this computer or network.

Pictures live in memory for the turn that uses them. They are never saved to disk, to logs or to
the chat history; the transcript keeps no picture of a shared screen. A screenshot you attach in
the box is an ordinary attachment you chose to send.

### Live mode

Live is a spoken session: you talk, and one of your own bots sees your screen and works your
computer as you go. It needs the desktop app on a Mac or Windows, a bot whose model takes images,
and a way to hear you: the Mac's own speech recognition, or a voice provider that transcribes.

**Start it** with **Live** in the Ask about my screen box, or turn on **Live** in **Settings →
Computers** and press its shortcut (**Cmd+Shift+L**, **Ctrl+Shift+L** on Windows). Lares asks once:
**Let _bot_ use this computer until you stop?** A small pill then stays on top of your other windows, showing the bot, whether it is listening or
working, and **Stop**. It grows only when there is something to read or tap, and you can drag it.
It doesn't take focus, so you stay in the window you were using; using your mouse or keyboard while
the bot is working pauses it (see **Taking over**). The bot is the one picked in the box, or the
last one you used there.

**What it sees.** The display under your pointer, scaled to 1280 pixels on its long edge and sent
when it changes, a few times a second at most. The bot's next turn gets the latest picture. The
same rules as screen sharing apply: pictures are held in memory only, and with privacy mode on go
only to a model on this computer or network. The bar is left out of the picture where the system
allows it.

**Talking.** Where the recognizer reports words as you speak (the Mac's), the bot starts on a
request as soon as it holds still for a moment, and gets the rest when you finish. Talking over the
bot stops its voice, and a new request stops the work in hand. With a transcription provider, each
request is heard when you pause.

**What runs without asking.** Under the one confirmation, the bot can look at apps, scroll, move
around with navigation keys, and take steps that only open, select, search or draft. Before any
other click, keystroke or typing runs, the bot's own model checks it against the window; anything
that would send, post, pay, order, delete, submit a form, change settings or enter a secret, every
terminal command, and anything the check cannot clearly pass, waits for **Approve** or **Skip** on
the bar. Speech never answers these. The check is a model's judgment and can be wrong, so watch
what the bot does on anything that matters.

**Taking over.** While the bot works, move the mouse or type and its actions stop at once; say what
you want next to go on. **Esc** pauses it, **Esc** twice ends Live, as do **Stop** and saying
"stop". Live holds the Esc key while it runs, so other apps don't see it.

The bot can also **point**: it draws a ring or arrow with a short label over your screen, which
clicks pass through.

**The grant** is kept by the server for one session, one bot, its chat and this computer. It ends
when you stop Live, about a minute after the app quits or loses the server, or after 10 minutes in
which you say nothing and the bot does nothing. Starting Live again ends any earlier session.

> [!WARNING]
> A bot with access to your computer can read your files and run programs as you. Only turn it on
> for a computer you would let your bots use unattended.
