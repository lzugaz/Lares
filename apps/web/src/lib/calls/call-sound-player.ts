import { bestEffort } from "@lares/logging/best-effort";
import type { CallSound } from "./call-tones.js";
import { renderCallSound } from "./call-tones.js";

/** Long enough that stopping does not click, short enough to sound immediate. */
const STOP_FADE_S = 0.02;

const NOTHING = () => undefined;

/** Plays a sound once, or again and again until the returned stop is called. */
export function playCallSound(sound: CallSound, options: { loop?: boolean } = {}): () => void {
  const Context =
    globalThis.AudioContext ??
    (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) return NOTHING;
  let context: AudioContext;
  try {
    context = new Context();
  } catch {
    return NOTHING;
  }
  const samples = renderCallSound(sound, context.sampleRate);
  const buffer = context.createBuffer(1, samples.length, context.sampleRate);
  buffer.getChannelData(0).set(samples);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = options.loop ?? false;
  const gain = context.createGain();
  source.connect(gain);
  gain.connect(context.destination);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    void bestEffort("close a call sound", context.close());
  };
  source.onended = close;
  source.start();
  let stopped = false;
  return () => {
    if (stopped || closed) return;
    stopped = true;
    const now = context.currentTime;
    // A context the browser never started has a still clock: close it at once.
    if (context.state === "suspended") return close();
    gain.gain.setValueAtTime(1, now);
    gain.gain.linearRampToValueAtTime(0, now + STOP_FADE_S);
    source.stop(now + STOP_FADE_S);
  };
}
