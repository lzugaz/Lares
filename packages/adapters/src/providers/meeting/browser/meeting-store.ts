import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { MeetingTurn } from "@lares/contracts";
import { MeetingTurnSchema } from "@lares/contracts";
import { getLogger } from "@lares/logging";
import type { SpokenPart, TranscribeWav } from "../../../media/video/video-words.js";
import { videoWords } from "../../../media/video/video-words.js";

/** Matches the recorder's --chunk-seconds default. */
const CHUNK_SECONDS = 30;
const TRANSCRIBE_TIMEOUT_MS = 10 * 60_000;
/** One piece that fails this often is left out, once another piece showed the transcriber works. */
const PIECE_ATTEMPTS = 3;
/** The sound is one mix of everyone else, so turns carry no names. */
const SPEAKER = "Meeting";

export interface MeetingState {
  createdAt: number;
  url: string;
  name: string;
  onBehalfOf?: string;
  launched?: number;
  launchFailed?: string;
  status?: "waiting" | "joined";
  beat?: number;
  beatAt: number;
  readAt?: number;
  /** Chunks fetched from the computer so far. */
  collected: number;
  final?: { state: "ended" | "failed"; reason?: string; at: number };
}

/**
 * One folder per meeting in the server's data directory, which every server process shares. Sound
 * is deleted as soon as it is transcribed, and the folder once the transcript is in the database.
 */
export class MeetingStore {
  private readonly working = new Map<string, Promise<void>>();
  private readonly failures = new Map<string, number>();

  constructor(private readonly dataDir: string) {}

  async create(
    id: string,
    meeting: Pick<MeetingState, "createdAt" | "url" | "name" | "onBehalfOf">,
  ) {
    if (await this.read(id)) return;
    await mkdir(this.dir(id), { recursive: true, mode: 0o700 });
    await this.write(id, { ...meeting, beatAt: meeting.createdAt, collected: 0 });
  }

  async read(id: string): Promise<MeetingState | undefined> {
    const text = await readIfThere(path.join(this.dir(id), "state.json"));
    return text === undefined ? undefined : (JSON.parse(text.toString()) as MeetingState);
  }

  async write(id: string, state: MeetingState) {
    await writeWhole(path.join(this.dir(id), "state.json"), JSON.stringify(state));
  }

  /** A file of its own, so asking to leave never races a write of the state. */
  async requestStop(id: string) {
    await writeFile(path.join(this.dir(id), "stop"), "");
  }

  async stopRequested(id: string) {
    return (await readIfThere(path.join(this.dir(id), "stop"))) !== undefined;
  }

  async saveSound(id: string, index: number, sound: Uint8Array) {
    await writeWhole(path.join(this.dir(id), `${chunkName(index)}.wav`), sound);
  }

  /**
   * Transcribes collected sound that is waiting. Answers at once: "pending" while there is sound
   * left, then "silent" or "done". Work goes on behind the caller.
   */
  async transcribe(id: string, transcribe: TranscribeWav | undefined) {
    const names = await this.names(id);
    if (names.some((name) => name.endsWith(".wav"))) {
      if (transcribe && !this.working.has(id)) {
        const work = this.drain(id, transcribe)
          .catch((error: unknown) => {
            getLogger().warn("meeting.transcription_failed", { "meeting.id": id, error });
          })
          .finally(() => this.working.delete(id));
        this.working.set(id, work);
      }
      return "pending" as const;
    }
    return (await this.turns(id)).length ? ("done" as const) : ("silent" as const);
  }

  /** Resolves once transcription started by this process has settled. */
  async settled(id: string) {
    await this.working.get(id);
  }

  async turns(id: string): Promise<MeetingTurn[]> {
    const turns: MeetingTurn[] = [];
    for (const name of (await this.names(id)).filter((entry) => entry.endsWith(".turns")).sort()) {
      const text = await readFile(path.join(this.dir(id), name), "utf8");
      turns.push(...MeetingTurnSchema.array().parse(JSON.parse(text)));
    }
    return turns;
  }

  async remove(id: string) {
    await rm(this.dir(id), { recursive: true, force: true });
  }

  private async drain(id: string, transcribe: TranscribeWav) {
    const context = {
      operationId: "meeting.transcribe",
      traceId: "meeting.transcribe",
      spaceId: "",
      userId: "",
      signal: AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS),
    };
    const sounds = (await this.names(id)).filter((name) => name.endsWith(".wav")).sort();
    for (const name of sounds) {
      const file = path.join(this.dir(id), name);
      const sound = await readIfThere(file);
      // Another server process transcribed it first.
      if (!sound) continue;
      const index = Number(name.slice("chunk-".length, -".wav".length));
      let parts: SpokenPart[];
      try {
        parts = await videoWords(sound, transcribe, context);
        this.failures.delete(file);
      } catch (error) {
        context.signal.throwIfAborted();
        getLogger().warn("meeting.piece_not_transcribed", { "meeting.id": id, error });
        const failed = (this.failures.get(file) ?? 0) + 1;
        this.failures.set(file, failed);
        // One bad piece must not cost the whole meeting; a transcriber that never worked keeps all.
        const works = (await this.names(id)).some((entry) => entry.endsWith(".turns"));
        if (failed < PIECE_ATTEMPTS || !works) continue;
        this.failures.delete(file);
        parts = [];
      }
      const turns = parts.map(({ seconds, text }) => ({
        speaker: SPEAKER,
        startMs: Math.round((index * CHUNK_SECONDS + seconds) * 1000),
        text,
      }));
      await writeWhole(path.join(this.dir(id), `${chunkName(index)}.turns`), JSON.stringify(turns));
      await rm(file, { force: true });
    }
  }

  private async names(id: string) {
    try {
      return await readdir(this.dir(id));
    } catch (error) {
      if (missing(error)) return [];
      throw error;
    }
  }

  private dir(id: string) {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error("Invalid meeting id");
    return path.join(this.dataDir, "meetings", id);
  }
}

const chunkName = (index: number) => `chunk-${String(index).padStart(5, "0")}`;
const missing = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

async function readIfThere(file: string) {
  try {
    return await readFile(file);
  } catch (error) {
    if (missing(error)) return undefined;
    throw error;
  }
}

async function writeWhole(file: string, content: string | Uint8Array) {
  const part = `${file}.${process.pid}.part`;
  await writeFile(part, content, { mode: 0o600 });
  await rename(part, file);
}
