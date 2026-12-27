/**
 * The browser's end of a live call: the microphone and the reply travel straight between the
 * browser and the speech service, and the server sets the connection up and controls it.
 */
import { bestEffort } from "@lares/logging/best-effort";

/** Shorter than the server's limit, so a forgotten call hangs up cleanly rather than dropping. */
export const LIVE_IDLE_HANG_UP_MS = 150_000;
const METER_MS = 100;
/** The gap between two words that still counts as the same sentence. */
const SPEECH_HANG_MS = 500;
/** A network change can interrupt a connection for a moment and recover. */
const DISCONNECT_GRACE_MS = 5_000;
const SOUND_LEVEL = 0.02;

/** How loud a stream is now, from 0 to 1; undefined when it cannot be measured. */
type LiveMeter = { level: () => number | undefined; close: () => void };

export interface LiveCallPlatform {
  microphone: () => Promise<MediaStream>;
  peer: () => RTCPeerConnection;
  player: () => HTMLAudioElement;
  meter: (stream: MediaStream) => LiveMeter | undefined;
}

export interface LiveCallLink {
  /** Settles once the two ends can hear each other; rejects when they cannot. */
  ready: Promise<void>;
  setMuted: (muted: boolean) => void;
  /** Stops the microphone at once and settles once the server has ended the call. */
  close: () => Promise<unknown>;
}

interface LiveCallLinkOptions {
  channel: string;
  /** Asks the server to open the call for this offer. */
  start: (offer: string) => Promise<{ answer: string; ref: string }>;
  end: (ref: string) => Promise<unknown>;
  onSpeaking: (speaking: boolean) => void;
  /** Nobody has made a sound for a long time. */
  onIdle: () => void;
  onDropped: () => void;
  /** The bot is working on something asked in the call, so quiet is expected. */
  isWorking: () => boolean;
  platform?: LiveCallPlatform;
}

export function openLiveCall(options: LiveCallLinkOptions): LiveCallLink {
  const platform = options.platform ?? browserPlatform;
  let closing: Promise<unknown> | null = null;
  let muted = false;
  let mic: MediaStream | undefined;
  let peer: RTCPeerConnection | undefined;
  let player: HTMLAudioElement | undefined;
  let starting: Promise<{ answer: string; ref: string }> | undefined;
  let ref: string | undefined;
  let meterTimer: ReturnType<typeof setInterval> | undefined;
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  const meters: LiveMeter[] = [];

  const stop = () => {
    clearInterval(meterTimer);
    clearTimeout(graceTimer);
    globalThis.removeEventListener?.("pagehide", onPageHide);
    for (const meter of meters.splice(0)) meter.close();
    for (const track of mic?.getTracks() ?? []) track.stop();
    if (player) player.srcObject = null;
    peer?.close();
  };

  const endOnServer = (id: string) => bestEffort("end the live call", options.end(id));

  const close = (): Promise<unknown> => {
    if (closing) return closing;
    stop();
    // Sent in this turn when the call is known, so it still leaves as the page closes.
    closing = ref
      ? endOnServer(ref)
      : (starting?.then(
          (opened) => endOnServer(opened.ref),
          () => undefined,
        ) ?? Promise.resolve());
    return closing;
  };
  const dropped = () => {
    if (closing) return;
    void close();
    options.onDropped();
  };
  // A page brought back afterwards shows a call that is no longer connected, so it says so.
  const onPageHide = () => dropped();

  const applyMute = () => {
    for (const track of mic?.getAudioTracks() ?? []) track.enabled = !muted;
  };

  const watchLevels = (own: LiveMeter | undefined, reply: LiveMeter | undefined) => {
    let speaking = false;
    let replyAt = 0;
    let soundAt = Date.now();
    meterTimer = setInterval(() => {
      const now = Date.now();
      const heard = own?.level();
      const said = reply?.level();
      if (said !== undefined && said > SOUND_LEVEL) replyAt = now;
      if (now - replyAt < SPEECH_HANG_MS !== speaking) {
        speaking = !speaking;
        options.onSpeaking(speaking);
      }
      // Without a working meter the server's own idle limit is the only one.
      if (heard === undefined || heard > SOUND_LEVEL || speaking || options.isWorking()) {
        soundAt = now;
      } else if (now - soundAt >= LIVE_IDLE_HANG_UP_MS) {
        soundAt = now;
        options.onIdle();
      }
    }, METER_MS);
  };

  const connect = async () => {
    mic = await platform.microphone();
    if (closing) return stop();
    applyMute();
    peer = platform.peer();
    player = platform.player();
    const own = platform.meter(mic);
    if (own) meters.push(own);
    peer.ontrack = (event) => {
      const stream = event.streams[0];
      if (!stream || closing || !player) return;
      player.srcObject = stream;
      void bestEffort("play the live reply", player.play());
      const reply = platform.meter(stream);
      if (reply) meters.push(reply);
      clearInterval(meterTimer);
      watchLevels(own, reply);
    };
    for (const track of mic.getAudioTracks()) peer.addTrack(track, mic);
    const channel = peer.createDataChannel(options.channel);
    channel.onclose = dropped;
    peer.onconnectionstatechange = () => {
      clearTimeout(graceTimer);
      const connection = peer?.connectionState;
      if (connection === "failed" || connection === "closed") dropped();
      else if (connection === "disconnected") graceTimer = setTimeout(dropped, DISCONNECT_GRACE_MS);
    };
    globalThis.addEventListener?.("pagehide", onPageHide);
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    if (closing) return;
    starting = options.start(offer.sdp ?? "");
    const opened = await starting;
    ref = opened.ref;
    if (closing) return;
    await peer.setRemoteDescription({ type: "answer", sdp: opened.answer });
  };

  return {
    ready: connect().catch(async (error: unknown) => {
      await close();
      throw error;
    }),
    setMuted: (next) => {
      muted = next;
      applyMute();
    },
    close,
  };
}

const browserPlatform: LiveCallPlatform = {
  microphone: () =>
    navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    }),
  peer: () => new RTCPeerConnection(),
  player: () => {
    const audio = new Audio();
    audio.autoplay = true;
    return audio;
  },
  meter: (stream) => {
    const Context =
      globalThis.AudioContext ??
      (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Context) return undefined;
    const context = new Context();
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(stream).connect(analyser);
    void bestEffort("start the live call meter", context.resume());
    const samples = new Uint8Array(analyser.fftSize);
    return {
      level: () => {
        if (context.state !== "running") return undefined;
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) sum += ((sample - 128) / 128) ** 2;
        return Math.sqrt(sum / samples.length);
      },
      close: () => void bestEffort("close the live call meter", context.close()),
    };
  },
};
