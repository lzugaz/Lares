# Videos

Send a bot a video from your computer or your phone.

- **Computer:** drag it onto the chat, paste it, or use the attach button. The camera button beside
  it records one: **Record**, **Stop**, watch it back, then **Send** or **Discard**. **Record
  screen** records a screen with your microphone instead. The camera is on only while the recorder is
  open, and the microphone only while recording. A recording stops by itself at 5 minutes.
- **iPhone and Android:** **+** → **Photo library** picks one; **+** → **Record video** records one in
  the system camera. The microphone is only used while you record.

MP4, MOV, WebM and 3GP, up to 64 MiB and 5 minutes. A larger `MAX_UPLOAD_SIZE_MB` raises the size
for videos too. An iPhone makes a smaller copy while you pick or record. Android makes one before
sending when the file is over 16 MiB. A computer sends the file as it is.

## What the bot gets

The server takes up to 10 still pictures spread over the clip, more where the picture changes, and
transcribes the words with the time each part starts, with your own computer's speech model. Nothing
goes to an outside service for this; the pictures and words then go to the model you chose, like any
message. A later turn gets at most 4 of the pictures, and after three of your messages the video is
only named. With a computer, the bot can open the file again and take pictures of a part of it.

A model that cannot see pictures gets the words only, and is told to say it has not seen the video.

| Where the server runs                            | Pictures                | Words                     |
| ------------------------------------------------ | ----------------------- | ------------------------- |
| Docker (server, Windows, Linux, Mac with Docker) | Yes                     | Yes                       |
| Mac without Docker                               | With `ffmpeg` installed | Yes, for MP4, MOV and 3GP |

Pictures need `ffmpeg`. The server image has it; the Mac app without Docker does not bring one, so
its bots hear a video and cannot see it until `ffmpeg` is installed, for example with Homebrew.

In the chat a video plays where your device can play it: MP4 and MOV almost everywhere (an HEVC
video needs a device that decodes it), WebM on computers and Android. A 3GP file, or one that cannot
play, can be saved or shared.

Videos sent to a bot from a chat app such as Telegram keep the usual `MAX_UPLOAD_SIZE_MB` limit.
