/** Level below which a microphone is silent, however quiet the room is. */
const MIN_THRESHOLD = 0.015;
/** A louder room than this cannot raise the bar past a normal speaking voice. */
const MAX_THRESHOLD = 0.05;
/** While a reply plays, only a voice clearly over what echo cancellation leaves behind counts. */
const INTERRUPT_MIN_THRESHOLD = 0.045;
const INTERRUPT_MAX_THRESHOLD = 0.09;
/** Voice must stand this many readings in a row to cut a reply off; a click or cough does not. */
const INTERRUPT_READINGS = 4;

/**
 * Tells speech from room noise on a microphone's level (RMS, 0 to 1), following the room's noise
 * floor so a quiet microphone is still heard and a loud room does not hold a turn open.
 */
export function createVoiceActivity() {
  let floor = MIN_THRESHOLD / 3;
  let loud = 0;
  return {
    /**
     * One reading. `speaking` is whether it holds a voice; `interrupts` whether that voice has
     * stood long enough, loud enough, to cut off a reply that is playing.
     */
    hear(level: number, playing = false): { speaking: boolean; interrupts: boolean } {
      const threshold = playing
        ? Math.min(INTERRUPT_MAX_THRESHOLD, Math.max(INTERRUPT_MIN_THRESHOLD, floor * 4))
        : Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, floor * 3));
      const speaking = level > threshold;
      loud = speaking ? loud + 1 : 0;
      // Speech itself never raises the floor; a quieter room lowers it at once.
      if (!speaking) floor = level < floor ? level : floor * 0.95 + level * 0.05;
      return { speaking, interrupts: loud >= INTERRUPT_READINGS };
    },
  };
}

/** Words that leave a sentence unfinished, so a pause after them is a breath. */
const CONTINUES =
  /(?:[,;:、，-]|(?<![\p{L}\p{N}])(?:and|but|or|so|because|the|a|an|to|um+|uh+))$/iu;
const FINISHED = /[.!?。！？]["'”’)\]]*$/u;

/**
 * How long a quiet gap ends the caller's turn. A finished sentence ends it soonest; a trailing
 * "and" or "um", or only a moment of voice so far, waits longer.
 */
export function endOfTurnSilenceMs({
  text = "",
  voicedMs,
}: {
  text?: string;
  voicedMs?: number;
}): number {
  const said = text.trim();
  if (CONTINUES.test(said)) return 1_200;
  if (FINISHED.test(said)) return 550;
  return voicedMs !== undefined && voicedMs < 600 ? 950 : 750;
}
