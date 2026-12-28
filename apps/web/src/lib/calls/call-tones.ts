/**
 * The sounds of a call as note data, and the synthesiser that turns them into samples. Every
 * note starts and ends at zero and every sound ends in silence, so a loop has no click.
 */

/** One overtone: its multiple of the note, its strength, and how long it takes to die away. */
type Partial = { ratio: number; level: number; decay: number };
type Instrument = { attack: number; partials: readonly Partial[] };
/** `at` and `length` are in seconds; `note` is a MIDI note number. */
type Note = { at: number; note: number; length: number; level?: number };

export type CallSound = {
  instrument: Instrument;
  notes: readonly Note[];
  /** Seconds from one repeat to the next, the quiet gap included. */
  period: number;
  /** The loudest sample, in dB below full scale. */
  peakDb: number;
};

/** A soft wooden mallet. */
const WOOD: Instrument = {
  attack: 0.014,
  partials: [
    { ratio: 1, level: 1, decay: 0.34 },
    { ratio: 2, level: 0.16, decay: 0.16 },
    { ratio: 3.93, level: 0.07, decay: 0.05 },
  ],
};
/** A small glass bell. */
const GLASS: Instrument = {
  attack: 0.03,
  partials: [
    { ratio: 1, level: 1, decay: 0.6 },
    { ratio: 2.004, level: 0.22, decay: 0.35 },
    { ratio: 3.01, level: 0.06, decay: 0.2 },
  ],
};
/** A warm, slow electric piano. */
const FELT: Instrument = {
  attack: 0.09,
  partials: [
    { ratio: 1, level: 1, decay: 0.8 },
    { ratio: 1.003, level: 0.5, decay: 0.8 },
    { ratio: 2, level: 0.18, decay: 0.4 },
    { ratio: 3, level: 0.05, decay: 0.25 },
  ],
};

const RING_PEAK_DB = -9;

const RINGS = {
  /** A rising wooden figure that settles back. */
  hearth: {
    instrument: WOOD,
    notes: [
      { at: 0, note: 62, length: 0.9 },
      { at: 0.17, note: 69, length: 0.9 },
      { at: 0.34, note: 74, length: 0.9 },
      { at: 0.62, note: 78, length: 1, level: 0.8 },
      { at: 0.96, note: 76, length: 1.1, level: 0.7 },
    ],
    period: 3,
    peakDb: RING_PEAK_DB,
  },
  /** Two rolled glass chords. */
  glass: {
    instrument: GLASS,
    notes: [
      { at: 0, note: 77, length: 1.4 },
      { at: 0.09, note: 81, length: 1.4, level: 0.7 },
      { at: 0.18, note: 84, length: 1.4, level: 0.5 },
      { at: 0.72, note: 76, length: 1.6 },
      { at: 0.81, note: 79, length: 1.6, level: 0.7 },
      { at: 0.9, note: 84, length: 1.6, level: 0.5 },
    ],
    period: 3,
    peakDb: RING_PEAK_DB,
  },
  /** Two slow swells, low and calm. */
  felt: {
    instrument: FELT,
    notes: [
      { at: 0, note: 55, length: 1.1, level: 0.8 },
      { at: 0, note: 62, length: 1.1, level: 0.7 },
      { at: 0.05, note: 71, length: 1.05, level: 0.5 },
      { at: 0.9, note: 57, length: 1.6, level: 0.8 },
      { at: 0.9, note: 64, length: 1.6, level: 0.7 },
      { at: 0.95, note: 73, length: 1.55, level: 0.5 },
    ],
    period: 3,
    peakDb: RING_PEAK_DB,
  },
} satisfies Record<string, CallSound>;

/** The ring for a bot calling. Change this line to swap it. */
export const INCOMING_RING: CallSound = RINGS.hearth;

/** What the caller hears while it rings: the ring's opening notes, quieter and further apart. */
export const RINGBACK: CallSound = {
  instrument: INCOMING_RING.instrument,
  notes: INCOMING_RING.notes.slice(0, 3),
  period: 3.6,
  peakDb: -19,
};

export const CONNECT_SOUND: CallSound = {
  instrument: WOOD,
  notes: [
    { at: 0, note: 74, length: 0.14 },
    { at: 0.07, note: 81, length: 0.15 },
  ],
  period: 0.23,
  peakDb: -16,
};

export const END_SOUND: CallSound = {
  instrument: WOOD,
  notes: [
    { at: 0, note: 74, length: 0.25 },
    { at: 0.12, note: 67, length: 0.3 },
  ],
  period: 0.43,
  peakDb: -16,
};

/** A faint tap while the bot is still getting its answer, under the level that counts as speech. */
export const WAITING_SOUND: CallSound = {
  instrument: WOOD,
  notes: [
    { at: 0, note: 69, length: 0.3 },
    { at: 0.2, note: 74, length: 0.3, level: 0.6 },
  ],
  period: 0.5,
  peakDb: -27,
};

/** How long each note takes to reach zero at its end. */
const RELEASE_S = 0.08;

/** One period of a sound, from -1 to 1. */
export function renderCallSound(sound: CallSound, sampleRate: number): Float32Array<ArrayBuffer> {
  const samples = new Float32Array(Math.round(sound.period * sampleRate));
  const { attack, partials } = sound.instrument;
  for (const { at, note, length, level = 1 } of sound.notes) {
    const hz = 440 * 2 ** ((note - 69) / 12);
    const start = Math.round(at * sampleRate);
    const end = Math.min(samples.length, Math.round((at + length) * sampleRate));
    const release = Math.min(RELEASE_S, length / 3);
    for (let index = start; index < end; index += 1) {
      const time = (index - start) / sampleRate;
      const left = (end - 1 - index) / sampleRate;
      const envelope = ease(time / attack) * ease(left / release);
      let value = 0;
      for (const partial of partials) {
        value +=
          partial.level *
          Math.exp(-time / partial.decay) *
          Math.sin(2 * Math.PI * hz * partial.ratio * time);
      }
      samples[index] = (samples[index] ?? 0) + level * envelope * value;
    }
  }
  const loudest = samples.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0);
  const scale = loudest ? 10 ** (sound.peakDb / 20) / loudest : 0;
  return samples.map((value) => value * scale);
}

/** A raised-cosine ramp from 0 to 1. */
function ease(amount: number): number {
  return amount >= 1 ? 1 : (1 - Math.cos(Math.PI * Math.max(0, amount))) / 2;
}
