# Meetings

Send a Lares bot to Zoom, Google Meet, or a Microsoft Teams work meeting. After the call, you can ask the bot what was discussed and download a speaker-labeled transcript.

## Without a meeting service: Google Meet from the bot's computer

When the server has no meeting service configured, a bot joins Google Meet from the browser on its own computer. Nothing is paid and no sound leaves your server.

1. Under **Meetings**, confirm permission, paste the link and select **Join meeting**. Or send the link to the bot in your own chat and ask it to join; it shows what will happen and waits for your approval.
2. Let it in. It asks to join as a guest named after the bot with “(Lares notes)”, with no camera or microphone, and writes one line in the meeting chat saying who it takes notes for.
3. When the call ends, it posts a summary and to-dos in the chat. Ask about the call there.

It leaves when you ask, when it is removed, when everyone else has gone, when nobody lets it in within 10 minutes, and after 3 hours. It never signs in and never works around a sign-in, CAPTCHA or waiting room: a meeting that only admits signed-in people cannot be joined, and the chat says why.

Limits: the transcript does not say who spoke. It needs a bot computer with a display, such as the one Docker runs; it does not work on a bot that runs directly on your own Mac or PC. One meeting per bot at a time.

## Send a bot to a meeting

1. Open a direct chat with the bot. On web or desktop, select **Meetings** in the chat header.

2. Get permission to record and share the transcript with the Space. Paste the attendee link into **Meeting link** and select **Join meeting**.
3. Admit the bot from the waiting room and grant capture permission if the meeting platform prompts you.

On Lares's hosted service, participants see the Lares logo and the bot's name on its camera tile. The bot leaves automatically after everyone else leaves. Select **Leave meeting** in Lares to remove it sooner.

## Ask about the call and find the transcript

When the call ends, the bot can acknowledge it in chat while it waits for the transcript. Once the transcript is ready, ask the bot in the same chat. For example, ask “What did we decide?” or “Who is following up on the demo?”

Everyone in the Space can open the shared text file in **Artifacts**, filtered by the bot. The person who sent the bot can also open **Meetings** → **View transcript** or delete the original transcript and its file there. To publish an older private transcript, open it and select **Share transcript with Space**.

## Schedule a bot from your calendar

If **Auto-join** is available under **Meetings**, connect Google Calendar and select a meeting or its recurring series. Admit the bot if the meeting platform prompts you.

For your own deployment, see [Meeting bot setup](./self-host-meetings.md).
