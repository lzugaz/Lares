import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AdapterContext, ComputerRef, SandboxProvider } from "@lares/adapter-kit";
import * as z from "zod";
import { shellQuote } from "../../../computers/screens/computer-support.js";

/** The recorder's files, shipped in the server's source tree and copied to the computer. */
const SOURCE_DIR = path.join("packages", "adapters", "src", "providers", "meeting", "browser");
const FILES = ["meet_bot.py", "meet_sound.js", "google_meet.js"] as const;
/** Under the computer's home, and left out of its saved workspace. */
const HOME_DIR = ".lares-meetings";
/** A 30-second chunk is under 1 MB; this is far more. */
const MAX_CHUNK_BYTES = 8 * 1024 * 1024;
const COMMAND_TIMEOUT_MS = 20_000;

const statusSchema = z.object({
  state: z.enum(["joining", "waiting", "joined", "ended", "failed"]),
  reason: z.string().nullish(),
  beat: z.number().int(),
  chunks: z.number().int().nonnegative(),
});
export type RecorderStatus = z.infer<typeof statusSchema>;

function recorderFile(name: (typeof FILES)[number]) {
  // Source, tests and the bundled server all sit somewhere below the repository root.
  for (let dir = path.dirname(fileURLToPath(import.meta.url)); ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, SOURCE_DIR, "computer", name);
    if (existsSync(candidate)) return readFileSync(candidate);
    if (path.dirname(dir) === dir) throw new Error(`${SOURCE_DIR} is missing`);
  }
}

/** The recorder on a bot computer, reached with the computer's ordinary files and commands. */
export class MeetingRecorder {
  constructor(private readonly sandbox: SandboxProvider) {}

  /** False when this computer lacks what a meeting needs, such as a browser or a display server. */
  async start(
    computer: ComputerRef,
    id: string,
    meeting: { url: string; name: string; notice: string },
    context: AdapterContext,
  ) {
    const dir = `${HOME_DIR}/${id}`;
    for (const file of FILES) {
      await this.sandbox.writeFile(
        computer,
        { path: `${dir}/${file}`, content: recorderFile(file) },
        context,
      );
    }
    const args = [
      `--dir "$PWD"/${shellQuote(dir)}`,
      `--url ${shellQuote(meetUrl(meeting.url))}`,
      `--name ${shellQuote(meeting.name)}`,
      `--notice ${shellQuote(meeting.notice)}`,
      `--page ${shellQuote(`${dir}/google_meet.js`)}`,
      `--sound ${shellQuote(`${dir}/meet_sound.js`)}`,
    ].join(" ");
    const { code } = await this.run(
      computer,
      [
        "for tool in Xvfb lares-browser python3 setsid; do command -v $tool >/dev/null || exit 3; done",
        "[ -f /usr/local/lib/lares/page_secrets.py ] || exit 3",
        `touch ${shellQuote(`${dir}/alive`)}`,
        `setsid nohup python3 -I ${shellQuote(`${dir}/meet_bot.py`)} ${args} >${shellQuote(`${dir}/bot.log`)} 2>&1 </dev/null &`,
      ].join("\n"),
      context,
    );
    if (code === 3) return false;
    if (code !== 0) throw new Error(`meeting recorder did not start (${code})`);
    return true;
  }

  /** Tells the recorder the server is still there, and to leave when `stop` is set. */
  async heartbeat(computer: ComputerRef, id: string, stop: boolean, context: AdapterContext) {
    const dir = shellQuote(`${HOME_DIR}/${id}`);
    await this.run(
      computer,
      `[ -d ${dir} ] && touch ${dir}/alive${stop ? ` ${dir}/stop` : ""} || true`,
      context,
    );
  }

  async status(computer: ComputerRef, id: string, context: AdapterContext) {
    const { stdout } = await this.run(
      computer,
      `cat ${shellQuote(`${HOME_DIR}/${id}/status.json`)} 2>/dev/null || true`,
      context,
    );
    return stdout.trim() ? statusSchema.parse(JSON.parse(stdout)) : undefined;
  }

  chunk(computer: ComputerRef, id: string, index: number, context: AdapterContext) {
    return this.sandbox.readFile(computer, chunkPath(id, index), context, {
      maxBytes: MAX_CHUNK_BYTES,
    });
  }

  async removeChunk(computer: ComputerRef, id: string, index: number, context: AdapterContext) {
    await this.run(computer, `rm -f -- ${shellQuote(chunkPath(id, index))}`, context);
  }

  async remove(computer: ComputerRef, id: string, context: AdapterContext) {
    await this.run(computer, `rm -rf -- ${shellQuote(`${HOME_DIR}/${id}`)}`, context);
  }

  private async run(computer: ComputerRef, script: string, context: AdapterContext) {
    let stdout = "";
    let code = 1;
    for await (const event of this.sandbox.execute(
      computer,
      { argv: ["sh", "-c", script], timeoutMs: COMMAND_TIMEOUT_MS },
      context,
    )) {
      if (event.type === "stdout") stdout += event.data;
      if (event.type === "exit") code = event.code;
    }
    return { stdout, code };
  }
}

const chunkPath = (id: string, index: number) =>
  `${HOME_DIR}/${id}/chunk-${String(index).padStart(5, "0")}.wav`;

/** Asks Meet for English wording, which the page script reads. */
function meetUrl(input: string) {
  const url = new URL(input);
  url.searchParams.set("hl", "en");
  return url.toString();
}
