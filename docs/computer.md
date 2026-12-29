# The bot's computer

Every bot has a real computer with a browser, a terminal, files and a desktop, so it can do work
that needs more than a chat.

## Watch it work

On web and desktop, select the bot's name at the top of its chat and find **Computer** in the bot
panel. The preview shows the running screen beside the chat. Choose **Open** on the preview for a
full-window view, or **Wake** if the computer is asleep. The computer also starts when the bot needs
it and goes to sleep when idle. In the full-window view, choose **Save screenshot** to download a
picture of what the screen shows right now, such as a code or an error you want to keep.

## Take control

Choose **Take control** to use the screen yourself, for example to sign in to a site. The header
shows **You have control** until you choose **Release control** . You can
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
`screenshot: true`. The image appears as an ordinary attachment on web and desktop,
subject to the same access, approvals, and size limits. Anyone who can access the attachment can
see everything visible in the screenshot, including sensitive information on the screen.
If a run starts from an outside request or reads outside content, sharing a screenshot goes
through approval and is blocked in Never ask mode.

To have a bot react to files changing, use a [routine](./routines.md) that watches a folder.

## Fix a computer

On web and desktop, open the bot's computer. If the screen cannot connect, try **Reconnect**. If the computer failed to start, try
**Restart computer**.
If a repair is available, its button appears with the error.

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

### Browsing on your own computer

When bots run on this computer (**Use this computer**, or **Use this Mac**), they browse in a
separate window of Chrome, or of Edge if Chrome isn't installed. The window opens the first time a
bot needs a page.

- It has its own profile. It starts signed out everywhere and never uses your everyday browser's
  sign-ins, history or saved passwords. Bots that share a Team Computer share this profile.
- When a site needs a sign-in, a code, a CAPTCHA or a card, the bot asks you to do it in that
  window. You stay signed in there for next time.
- The bot fills the cart and goes through the checkout, but the click that pays waits for your
  approval.
- Turning off access closes the window. Removing the computer deletes its profile.

Some shops block automated browsers. If one does, finish that step yourself in the window.

### Do things from anywhere

**Mercury** is a small box that does what you ask on your own computer. Turn on **Mercury** next to **Let bots use this computer** in **Settings → Computers**.
Lares asks once to confirm. Then **Cmd+Shift+Space** (**Ctrl+Shift+Space** on Windows and Linux)
opens a pill-shaped box at the bottom of the screen your pointer is on, above your other windows and
already listening. It grows upwards when there is something to read or answer, and you can drag it by
its background; the next time it opens at the bottom again. Screenshots and screen sharing do not show it. Say what you want, or type it: typing
stops the listening, and so does **Esc**. A pause ends what you said (press Enter to skip the wait),
and so does saying "send" after it: "open YouTube, send". While the
box or Live is open, a still wine-red border runs round that screen, and while Mercury works a pointer
of its own goes where it clicks or types (on a Mac, only for points it picked in a picture). Neither
takes a click or shows in Mercury's own screenshots.
The microphone button starts it again; hold it and let go to send. Lares does it on this computer straight away: "open up google chrome and open new tab". No bot
takes part and nothing is written to a chat. The box shows each step and the result, and stays
open for the next request until you close it with **×** or **Esc**. **Stop** or **Esc** ends the work. If nothing is heard in a few
seconds, or nothing can listen, the box says why and what fixes it. Choose another shortcut by
clicking it in settings; it must include Command, Control or Alt.

**Hold the shortcut to talk**, on a Mac or Windows. Press it in any app, say what you want, such as
"open YouTube", and let go: letting go sends. A quick tap leaves the box listening until you
pause. It needs a way to hear you: the Mac's own speech recognition, the
[Whisper that comes with a Docker install](./voice-and-calls.md), or a connected voice provider that
transcribes. A quiet microphone is heard; if one gives no sound at all, the box names it and lets
you pick another. After two minutes held, it stops listening and sends nothing. To
tell when you let go, Lares asks the system whether the shortcut's own keys are still down, only
while you hold them; it reads no other key.

**Plain commands need no model** and run at once: open or switch to an app, open a website, new, close or reopen a tab, close or minimize a window, type text, press keys, copy, paste
and similar, and scroll, search the web or a site such as YouTube, click something by its name, play or open the
first, second or last video or search result, and run commands in a terminal or in the terminal of a
code editor. Join them with "and": "open YouTube and click the first video", "open VS Code and run
npm install and npm test". They are recognized in English, and only when that is clearly all you
said; if what you named is not plainly on the screen, your model takes over from there. On Windows a page opens in the tab you are on; say "in a new
tab" for another one. A tab showing Lares is never replaced. Before typing an address Mercury checks
that the keyboard is in the browser's address bar. On a Mac a page still opens in a new tab.
Everything else goes to the model you chose for yourself, which reads
the window's text first and takes a picture only when it needs one.

**Tab commands go to a browser.** "Open a new tab" goes to the browser you used last, even from
another app or when it is minimized, and opens your usual browser when none is open. Closing,
reopening, switching and reloading tabs only ever go to a browser; with none open, the box says so.
Where Lares can see that nothing changed on screen, it says the step did not work instead of
**Done**.

**It starts before your model has finished.** When a request takes several steps, each one runs as
soon as your model has written it and begun the next. A step that needs your approval waits for it,
and so does everything after that step. A model that runs on your computer or network is loaded and
given its instructions when the box opens, so your first request does not wait for that; a hosted
model is asked nothing until you ask for something.

**On Windows it uses the real mouse and keyboard** in the window in front: click, double click, right
click, drag, scroll and type. Move the mouse or press a key yourself and it pauses, then goes on
once you have stopped; **Esc** ends the work from any app. Ask "show me where" and it points at the
place on the screen instead of clicking. When an app does not say which field has the keyboard, it
pastes the text and puts back what you had copied.

**On Windows, everyday steps need no other program.** Opening apps and pages, tabs, keys, typing,
scrolling, and minimizing and closing windows are done by Lares itself. Reading what is inside a
window and clicking it by name uses a separate, unsigned program that Lares downloads when first
needed. Windows can block it, for example with Smart App Control; the box then says so and the
everyday steps keep working. A window of an app running as administrator takes no input from Lares.

**Long or tricky requests** get time to think first: "compare this board in three shops and put the
prices in a sheet". Mercury works through the parts one after another, checks each one and tells you
what it could not do. It stops after 80 moves and says how far it got; say "go on" to continue. How
well this goes depends on the model you chose. Anything that may send, buy, delete or sign still
waits for your tap, and so does opening an address you did not name once it has read your screen.

**Commands for a terminal** are shown exactly as they will run, and wait for one **Approve**.

**It asks first** in the box, with **Approve** and **Skip**, before a button that sends, posts, buys,
deletes, signs or discards; before Return, Delete and unusual shortcuts; before a web address the
screen suggested rather than you; and before anything else your model does not clearly judge safe.
Your approval rules for using your computer apply too: a Block rule refuses, and an Ask rule asks
every time. The check can be wrong, so watch what it does on anything that matters.

It needs **Let bots use this computer**. Without that, and on Linux, it can still answer a question
about the window in front: the box shows the picture it took, which you can remove with **×**. On a
Mac, allow Lares under **Accessibility** and **Screen Recording** in System Settings the first time.

**Send to** your assistant hands the request to that bot's chat instead, for longer work.

### Share your screen in a call

In a voice call, one to one or in a group, choose **Share screen** and pick a screen or window.
While you share, **Sharing screen** with **Stop** stays on screen, even when the call is minimized,
and other people in a group call see that you are sharing. Lares sends a picture only when the
screen changed, at most every 2 seconds, scaled to 1280 pixels on its long edge. The bot's next
spoken turn sees the latest pictures (up to three, for motion). Say "do that for me" and the bot
uses your computer, with the usual approvals. Sharing stops when you hang up or close the window.

This only works with a bot whose model takes images. If it doesn't, Lares sends no picture and says
so; pick a vision model, for example a local Qwen3-VL or Gemma 4 from the model list. With
[privacy mode](./account.md#privacy-mode) on, pictures go only to models on this computer or network.

Pictures live in memory for the turn that uses them. They are never saved to disk, to logs or to
the chat history; the transcript keeps no picture of a shared screen.

### Live mode

Live is the same box by voice, hands free: you talk, and Lares does it on your computer as you go.
It needs the desktop app on a Mac or Windows and a way to hear you: the Mac's own speech recognition,
the Whisper that comes with a Docker install, or a voice provider that transcribes. No bot takes part and nothing is written to a chat.

**It talks back.** With a voice connected in **Settings → Voice**, Mercury answers right
away, says what it finds while it works, and goes quiet when you speak over it. Say something new to
change what it is doing.

**Start it** with **Live** in the box, or turn on **Live** in **Settings → Computers** and press its
shortcut (**Cmd+Shift+L**, **Ctrl+Shift+L** on Windows). Lares asks once: **Let Lares use this
computer until you stop?** A small pill then stays on top of your other windows, showing whether it
is listening or what it is doing, and **Stop**. It grows only when there is something to read or
tap, and you can drag it. It doesn't take focus, so you stay in the window you were using.

**Talking.** Each request is heard when you pause: soon after a plain command or a finished
sentence, a little later when your last words sound unfinished. A new request stops the work in hand, and talking
over a spoken reply stops it. Replies are spoken when a voice is connected and shown otherwise.

**What asks first** is the same as in the box. Speech never answers **Approve** or **Skip**.

**Taking over.** While it works, move the mouse or type and it stops at once; say what you want next
to go on. **Esc** stops the work, **Esc** twice ends Live, as do **Stop** and saying "stop". Live
holds the Esc key while it runs, so other apps don't see it.

> [!WARNING]
> A bot with access to your computer can read your files and run programs as you. Only turn it on
> for a computer you would let your bots use unattended.
