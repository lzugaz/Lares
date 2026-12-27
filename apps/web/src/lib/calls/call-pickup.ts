import { playCallSound } from "./call-sound-player.js";
import { CONNECT_SOUND, RINGBACK } from "./call-tones.js";

/** Even an instant pickup rings once, so the call reads as a call and not a glitch. */
const MIN_RING_MS = 700;

/**
 * Rings until the call can talk: at least the ringback's first notes, and until the browser has
 * granted the microphone, so its permission prompt shows during the ringing
 * instead of interrupting the first turn. A refused or missing microphone still
 * picks up; listening reports the error on the card.
 */
export async function pickUp(signal: AbortSignal, options: { ring?: boolean } = {}): Promise<void> {
  if (signal.aborted) return;
  // An incoming call the user just answered has nothing to ring for: only the microphone.
  if (options.ring === false) {
    await microphoneReady();
  } else {
    const stop = playCallSound(RINGBACK, { loop: true });
    signal.addEventListener("abort", stop, { once: true });
    try {
      await Promise.all([delay(MIN_RING_MS, signal), microphoneReady()]);
    } finally {
      signal.removeEventListener("abort", stop);
      stop();
    }
  }
  if (signal.aborted) return;
  playCallSound(CONNECT_SOUND);
  // The microphone opens after this, so it does not hear the sound.
  await delay(CONNECT_SOUND.period * 1000, signal);
}

async function microphoneReady(): Promise<void> {
  const media = globalThis.navigator?.mediaDevices;
  if (!media?.getUserMedia) return;
  try {
    const stream = await media.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) track.stop();
  } catch {
    // Listening asks again and surfaces the failure.
  }
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}
