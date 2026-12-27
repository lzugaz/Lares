/**
 * What a call under way sounds like besides its voice: a faint tap while the answer is still
 * coming, and a short close. It also times each turn, without its words.
 */
import { playCallSound } from "./call-sound-player.js";
import { state, subscribe } from "./call-store.js";
import { END_SOUND, WAITING_SOUND } from "./call-tones.js";

/** With the repeat below, a caller never waits three seconds in silence. */
const WAIT_FIRST_MS = 2_000;
const WAIT_AGAIN_MS = 2_500;

let timer: ReturnType<typeof setTimeout> | undefined;
let waiting = false;
let connected = false;
/** When the caller's turn ended, until its reply is heard. */
let turnEndedAt: number | null = null;

function tap(delay: number) {
  timer = setTimeout(() => {
    playCallSound(WAITING_SOUND);
    tap(WAIT_AGAIN_MS);
  }, delay);
}

subscribe(() => {
  if (!state) {
    if (connected) playCallSound(END_SOUND);
    turnEndedAt = null;
  }
  connected = state !== null && state.connectedAt !== null;
  const next =
    connected &&
    !state?.live &&
    (state?.phase === "thinking" || (state?.phase === "listening" && state.transcribing));
  if (next && !waiting) {
    turnEndedAt ??= Date.now();
    tap(WAIT_FIRST_MS);
  } else if (!next && waiting) {
    clearTimeout(timer);
  }
  waiting = next;
  if (state?.phase === "speaking" && turnEndedAt !== null) {
    console.info("call.reply_heard", { waitMs: Date.now() - turnEndedAt });
    turnEndedAt = null;
  }
});
