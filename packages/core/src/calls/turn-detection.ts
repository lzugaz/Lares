/** Level below which a microphone is silent, however quiet the room is. */
const MIN_THRESHOLD = 0.015;
/** A louder room than this cannot raise the bar past a normal speaking voice. */
const MAX_THRESHOLD = 0.05;
/** While a reply plays, only a voice clearly over what echo cancellation leaves behind counts. */
const INTERRUPT_MIN_THRESHOLD = 0.045;
const INTERRUPT_MAX_THRESHOLD = 0.09;
/** For a caller whose microphone is known to be quiet, the bar may come down this far. */
const INTERRUPT_QUIET_THRESHOLD = 0.03;
/** How much of the caller's usual level counts as them speaking over a reply. */
const INTERRUPT_VOICE_SHARE = 0.6;
/** Voice must stand this many readings in a row to cut a reply off; a click or cough does not. */
const INTERRUPT_READINGS = 4;

/** The least that counts as the person speaking over a reply, given how loud they usually are. */
function interruptFloorFor(usualLevel?: number): number {
  return usualLevel === undefined
    ? INTERRUPT_MIN_THRESHOLD
    : Math.min(
        INTERRUPT_MIN_THRESHOLD,
        Math.max(INTERRUPT_QUIET_THRESHOLD, usualLevel * INTERRUPT_VOICE_SHARE),
      );
}

/**
 * Tells speech from room noise on a microphone's level (RMS, 0 to 1), following the room's noise
 * floor so a quiet microphone is still heard and a loud room does not hold a turn open.
 * `callerLevel` is how loud the caller was in earlier turns, so a quiet one can still cut in.
 */
export function createVoiceActivity(callerLevel?: number) {
  const interruptFloor = interruptFloorFor(callerLevel);
  let floor = MIN_THRESHOLD / 3;
  let loud = 0;
  return {
    /**
     * One reading. `speaking` is whether it holds a voice; `interrupts` whether that voice has
     * stood long enough, loud enough, to cut off a reply that is playing.
     */
    hear(level: number, playing = false): { speaking: boolean; interrupts: boolean } {
      const threshold = playing
        ? Math.min(INTERRUPT_MAX_THRESHOLD, Math.max(interruptFloor, floor * 4))
        : Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, floor * 3));
      const speaking = level > threshold;
      loud = speaking ? loud + 1 : 0;
      // Speech itself never raises the floor; a quieter room lowers it at once.
      if (!speaking) floor = level < floor ? level : floor * 0.95 + level * 0.05;
      return { speaking, interrupts: loud >= INTERRUPT_READINGS };
    },
  };
}

/**
 * How much of their own loudness a voice keeps in its quieter moments. Anything under it is someone
 * further away, a television or the room.
 */
const NEAR_VOICE_SHARE = 0.35;
/** The share of the person's usual loudness that starts a turn. */
const NEAR_START_SHARE = 0.55;
/** How a voice's loudness fades per reading, so one loud word does not hide the ones after it. */
const NEAR_VOICE_DECAY = 0.985;
/** Readings without a dip that make a sound a hum: speech dips between words. */
const HUM_READINGS = 30;

/** Below this there is no voice: a microphone without gain gives quiet speech as little as 0.003. */
const NEAR_MIN_THRESHOLD = 0.002;
/** The most the first reading may set the room at, as the person may already be speaking. */
const NEAR_FIRST_FLOOR = 0.004;

/**
 * Tells the voice at the microphone from other people talking further away, by loudness. It needs
 * a microphone without automatic gain, which turns distant voices up while nobody is near.
 * `usualLevel` is how loud the person was before, so a voice well below it starts nothing.
 */
export function createNearVoiceActivity(usualLevel = 0) {
  const interruptFloor = interruptFloorFor(usualLevel || undefined);
  const start = Math.min(MAX_THRESHOLD, usualLevel * NEAR_START_SHARE);
  const recent: number[] = [];
  let floor: number | undefined;
  let voice = 0;
  let loud = 0;
  return {
    hear(level: number, playing = false): { speaking: boolean; interrupts: boolean } {
      floor ??= Math.min(level, NEAR_FIRST_FLOOR);
      // What a playing reply leaves in the microphone is neither the person nor the room.
      if (playing) {
        const speaking =
          level > Math.min(INTERRUPT_MAX_THRESHOLD, Math.max(interruptFloor, floor * 4));
        loud = speaking ? loud + 1 : 0;
        return { speaking, interrupts: loud >= INTERRUPT_READINGS };
      }
      loud = 0;
      // Measured against the room's own noise, so a quiet microphone is heard in a quiet room.
      const room = Math.min(MAX_THRESHOLD, Math.max(NEAR_MIN_THRESHOLD, floor * 3));
      const speaking = level > Math.max(room, voice ? voice * NEAR_VOICE_SHARE : start);
      if (speaking) voice = Math.max(level, voice * NEAR_VOICE_DECAY);
      else floor = level < floor ? level : floor * 0.95 + level * 0.05;
      recent.push(level);
      if (recent.length > HUM_READINGS) recent.shift();
      // A fan that starts mid-turn is over the floor it is held to, so it is found by its evenness.
      if (recent.length === HUM_READINGS) floor = Math.max(floor, Math.min(...recent));
      return { speaking, interrupts: false };
    },
  };
}

/** Words and marks that leave a sentence unfinished, so a pause after them is a breath. */
const CONTINUES =
  /(?:[,;:、，…-]|\.{2,}|(?<![\p{L}\p{N}])(?:and|but|or|so|because|the|a|an|to|um+|uh+))$/iu;
const FINISHED = /[.!?。！？]["'”’)\]]*$/u;
const FALSE_STOP = /(?<=(?<![\p{L}\p{N}])(?:and|but|or|so|because|the|a|an|to|um+|uh+))\.$/iu;

/** A transcriber closes whatever it is given with a full stop, even a sentence left at "and". */
export function withoutFalseStop(text: string): string {
  return text.trim().replace(FALSE_STOP, "");
}

/**
 * How long a quiet gap ends the caller's turn. A finished sentence ends it soonest; a trailing
 * "and" or "um", or only a moment of voice so far, waits longer.
 */
export function endOfTurnSilenceMs({
  text = "",
  voicedMs,
  unsureMs,
}: {
  text?: string;
  voicedMs?: number;
  /** The gap where the words don't say whether they are finished. */
  unsureMs?: number;
}): number {
  const said = text.trim();
  if (CONTINUES.test(said)) return 1_200;
  if (FINISHED.test(said)) return 550;
  if (unsureMs !== undefined) return unsureMs;
  return voicedMs !== undefined && voicedMs < 600 ? 950 : 750;
}

/** A set quiet gap, or one that follows the words heard so far, "" while none are known. */
export type QuietGap = number | ((text: string) => number);

export function quietFor(gap: QuietGap | undefined, text: string): number | undefined {
  return typeof gap === "function" ? gap(text) : gap;
}
