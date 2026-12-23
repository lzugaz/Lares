# Voice and calls

Talk to your bots instead of typing, have them read replies aloud, or call them.

## Set up a voice provider

Lares speaks with [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) by default: an open
(Apache 2.0), 82-million-parameter voice that runs on your own computer, with no account or key.
It listens with [Whisper](https://github.com/openai/whisper) small (MIT, multilingual), also on
your own computer. The Docker stack and the Mac app each run both servers for you, reachable only
from this computer, so hold-to-talk, calls and voice notes work with nothing leaving it. The
first transcription downloads Whisper's model (about 500 MB, once) and waits for it; the model
then stays loaded, using about 0.5 GB of memory. Nothing else is used unless you connect it.

To use another voice, open **Settings → Voice**, pick a **Connect …** provider and add its
**API key**. To go back, disconnect it, or choose **Kokoro**:

- **ElevenLabs**, **OpenAI**, **Fish Audio** and **xAI** can speak and transcribe. If xAI is
  connected in **Models**, with a SuperGrok or X Premium sign-in or a key, leave the **API key**
  empty to use that connection.
- **OpenRouter** speaks and transcribes with models from many providers. If OpenRouter is
  connected in **Models**, leave the **API key** empty to use that connection. **Speech model**
  suggests the models OpenRouter lists, and each model has its own voices. A model that returns
  only raw audio is converted to WAV, so it still plays. Speech is billed on your OpenRouter
  account; Lares does not track that spend.
- **Cartesia** speaks only; Whisper on your computer transcribes for it.
- **Self-hosted** uses your own OpenAI-compatible speech server, such as Kokoro or Whisper. Enter its
  **Server URL**. If another server transcribes, enter it as **Transcription server URL**, with its own
  **Transcription API key** if it needs one.
- **Kokoro** is the built-in voice. **Turn on** lets you choose among its voices, such as Heart
  (the default), Bella or Michael.
- **macOS** uses the voices installed on the Mac running your server, with no key. It appears only
  when the server runs on a Mac.

Then choose a **Voice**, and use **Hear a sample** to check it. **Speech model** and
**Transcription model** let you pick the provider's models.

Voice settings apply to every [space](./spaces.md). A space can customize them in its settings.

## Talk instead of typing

On web and desktop, hold the microphone in the composer and speak; release to send. Slide up to
lock recording so you don't have to keep holding.

On mobile, tap the microphone to dictate into the message box. Tap **Stop dictating** to finish,
then review or send the text.

## Hear replies

- To hear one reply, choose **Speak this reply** on the message.
- To hear every reply from a bot, open its settings, expand **Advanced**, and turn on
  **Read replies aloud**. The **Voice** next to it overrides your default voice for that bot.

## Call a bot

On web and desktop, choose **Call** at the top of the chat. On mobile, open a one-to-one bot chat
and tap the waveform **Call** button beside the empty message box. **Send** appears there instead
when there's something to send. During a call you can
**Mute**, open the **Transcript**, minimize the call and keep using the app, or **Hang up**. The
transcript stays in the chat afterwards.

Talk the way you would to a person. The bot answers once you pause, and speaking over it stops it.
On web and desktop, talking over a reply needs a microphone with echo cancellation, which browsers
turn on by default; with headphones it is at its most reliable. Approvals are never
given by voice: answer them on screen.

Each call is one card in the chat, with its length and transcript. It counts while you are on it.

Calls you start, hold-to-talk and read-aloud are always available once a voice works; there is
nothing to turn on.

**Share screen** shows the bot your screen during a call; see
[Share your screen in a call](./computer.md#share-your-screen-in-a-call).

To switch languages during a call, turn on **Detect call language automatically** in
**Settings → Voice**. This setting applies on this device, to a call in progress from your next
turn. It uses the transcription provider (Whisper on your computer unless one is connected) instead of
the device or browser recognizer, and asks before sharing audio. Supported languages and any charges depend on the provider.

Bots can call you too: ask "call me at 5 to go over the day", or a bot may call when you've missed
the same reminder several times. You'll see that the bot is calling you; answer or **Decline**. A
missed call shows **Call back** in the chat.

To stop bots from ringing you, turn off **Bots can call me** in **Settings → Voice**. It is on by
default. You can still call them. A server operator can turn bot calls off for everyone with
`PHONE_CALLS_ENABLED=false`, which hides the switch.

## Get a notification, text or call when a bot needs you

A bot can reach you when it needs you and the chat may not be open: an approval, a question, or a
finished job. The default is free phone notifications through [ntfy](https://ntfy.sh), an
open-source service with free iOS and Android apps. Twilio is an optional paid channel for real
texts and calls.

### Phone notifications (free)

1. In **Settings → Voice**, keep **Phone notifications (free)** and choose **Set up notifications**.
   Lares makes you a long random topic. Install the ntfy app and subscribe by scanning the QR code
   or opening the link. Anyone who knows the topic name can read what is sent to it, so keep it
   private. Lares never logs it.
2. Choose **Send test**, then enter the six digits that arrive in the app.
3. Set **Call or text me when a bot needs me** to **Notify** or **Urgent alert**.

ntfy cannot place a phone call. **Urgent alert** sends the highest priority, which can sound through
Do Not Disturb if you allow it in the ntfy app. The API must reach `https://ntfy.sh` over HTTPS. To
use your own server, choose **Use my own ntfy server** and enter its public https address and, if
it is protected, an access token (stored encrypted like Twilio credentials). The API only reaches
public addresses.

### Twilio (paid)

1. In **Settings → Voice**, choose **Text messages and calls (Twilio, paid)** and enter your Twilio **account SID**, **auth
   token** and a Twilio number to send from, then your own phone number, with country codes
   (`+15551234567`). The auth token is stored encrypted and never shown again.
2. Choose **Text me a code**, then enter the six digits sent to your phone. Nothing can be sent
   to a number until it is verified.
3. Set **Call or text me when a bot needs me** to **Text** or **Call**.

With that on, you are texted or called when a bot asks for your approval or an answer, and bots
get a `contact_owner` tool for other times, including something urgent found during a routine. The text only says that a bot needs you, never what it
wants to do. Bots can reach only your verified number, never one they choose, and each of you can
be contacted at most six times an hour (Twilio charges per message and minute). Turn the setting
**Off** or **Disconnect** to stop.

Calls that ring the app itself (a bot's **Call** card, with a native call screen) are separate:
they follow **Bots can call me**, and ringing a phone needs the mobile app. Pushes to the app go
through Expo's push service, so a self-built app needs its own push credentials (see
[Mobile push notifications](./self-host-clients.md)). Texting and calling your phone number does
not depend on the app.

## Have a bot phone a business

When phone calls are enabled on your server, a bot can phone US and Canadian businesses on your
behalf: navigating menus, waiting on hold and speaking through your voice connection. Every call
asks for your approval first and shows a live transcript card in the chat where you can message
the bot while it's on the line. See [Phone calls](./self-host-phone-calls.md) for server setup.

## On mobile

Choose **Device voice** in a bot's settings to have the phone read its replies. Automatic call
language still uses the configured provider to transcribe your microphone audio.

During calls, the microphone stays closed while the bot speaks and reopens after a short pause to
avoid picking up the reply from the speaker. When the app is in English, on-device speech
recognition follows the phone's preferred language. To use Portuguese recognition on a phone
set to English, choose **Português (Brasil)** in **Settings → General → Language**.

On Android, a call keeps going with the screen off.

On Apple Watch, you can speak to a bot from any chat, or assign the **Talk to Bot** shortcut to
the Action button on Apple Watch Ultra to open a chosen bot and start listening.

## Join a meeting

Open **Meetings** in a bot chat to send the bot to Zoom, Google Meet, or a Microsoft Teams work meeting and get a speaker-labeled transcript. See [Meetings](./meetings.md) to join a call, find the transcript, and ask about it.
