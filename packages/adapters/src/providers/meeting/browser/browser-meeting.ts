import type {
  AdapterContext,
  AgentHomeStore,
  ComputerRef,
  JobPublisher,
  MeetingJoinRequest,
  MeetingObservation,
  MeetingObservationError,
  MeetingProvider,
  SandboxProvider,
} from "@lares/adapter-kit";
import type { MeetingTurn } from "@lares/contracts";
import type { PrismaClient, ThreadEvents } from "@lares/db";
import { getLogger } from "@lares/logging";
import { touchRunningComputer } from "../../../computers/computer-idle.js";
import {
  acquireComputerExecutionLease,
  provisionComputer,
  releaseComputerExecutionLease,
  screenLeaseIdForRun,
} from "../../../computers/computer-lifecycle.js";
import { memberComputerFor } from "../../../computers/member-computers.js";
import { sandboxKindCapabilities } from "../../../computers/sandbox/sandbox-kind-capabilities.js";
import { toComputerRef } from "../../../computers/screens/computer-support.js";
import type { TranscribeWav } from "../../../media/video/video-words.js";
import type { MeetingState } from "./meeting-store.js";
import { MeetingStore } from "./meeting-store.js";
import type { RecorderStatus } from "./recorder.js";
import { MeetingRecorder } from "./recorder.js";

/** A recorder that could not be started in this long is given up on. */
const LAUNCH_DEADLINE_MS = 6 * 60_000;
/** A recorder that has not moved, or a computer that cannot be read, for this long is gone. */
const SILENT_MS = 2 * 60_000;
const TRANSCRIPTION_DEADLINE_MS = 6 * 60 * 60_000;
const LAUNCH_TIMEOUT_MS = 5 * 60_000;
const BROWSER_MEETING_PROVIDER = "browser";

export interface BrowserMeetingDeps {
  prisma: PrismaClient;
  sandbox: SandboxProvider;
  home: AgentHomeStore;
  jobs: JobPublisher;
  events: ThreadEvents;
  dataDir: string;
  /** Undefined where this install transcribes nothing itself: sound never leaves the server. */
  transcribe?: TranscribeWav;
  recorder?: MeetingRecorder;
  now?: () => number;
}

/**
 * Joins a Google Meet as a guest from the bot computer's own browser. The recorder there writes the
 * call's sound in chunks; this side collects them and transcribes them on the server.
 */
export class BrowserMeetingProvider implements MeetingProvider {
  private readonly store: MeetingStore;
  private readonly recorder: MeetingRecorder;
  private readonly launching = new Map<string, Promise<void>>();

  constructor(private readonly deps: BrowserMeetingDeps) {
    this.store = new MeetingStore(deps.dataDir);
    this.recorder = deps.recorder ?? new MeetingRecorder(deps.sandbox);
  }

  describe() {
    return {
      id: BROWSER_MEETING_PROVIDER,
      contractVersion: "1",
      adapterVersion: "1",
      capabilities: { local: true, platforms: ["google_meet"] as const },
    };
  }

  async unavailable(input: { spaceId: string; userId: string; botId: string }) {
    const bot = await this.deps.prisma.bot.findFirst({
      where: { id: input.botId, spaceId: input.spaceId },
      select: { computer: { select: { kind: true } } },
    });
    const kind = bot?.computer?.kind;
    const capabilities = sandboxKindCapabilities(kind);
    // The person's own machine is never used to sit in a call.
    if (!kind || kind === "none" || capabilities.runsOnUserMachine || capabilities.unavailable) {
      return "computer" as const;
    }
    return this.deps.transcribe ? undefined : ("transcription" as const);
  }

  async join(input: MeetingJoinRequest) {
    const computer = await this.computerFor(input.sessionId);
    const externalId = `${computer.id}:${input.sessionId}`;
    await this.store.create(input.sessionId, {
      createdAt: this.now(),
      url: input.meetingUrl,
      name: input.botName,
      onBehalfOf: input.onBehalfOf,
    });
    return this.observation(externalId, { status: "joining" });
  }

  async find(sessionId: string) {
    const state = await this.store.read(sessionId);
    if (!state) return null;
    const computer = await this.computerFor(sessionId);
    return this.observation(`${computer.id}:${sessionId}`, { status: "joining" });
  }

  async get(externalId: string, signal: AbortSignal) {
    const { computerId, sessionId } = parseId(externalId);
    const state = await this.store.read(sessionId);
    if (!state) return this.observation(externalId, { status: "ended" });
    if (!state.final) await this.follow(computerId, sessionId, state, signal);
    if (!state.final) {
      await this.store.write(sessionId, state);
      return this.observation(externalId, { status: state.status ?? "joining" });
    }
    await this.store.write(sessionId, state);
    if (state.final.state === "failed") {
      await this.store.remove(sessionId);
      if (state.final.reason === "cancelled") {
        return this.observation(externalId, { status: "ended" });
      }
      return this.observation(externalId, {
        status: "failed",
        error: failure(state.final.reason),
      });
    }
    const words = await this.store.transcribe(sessionId, this.deps.transcribe);
    if (words === "pending") {
      if (this.now() - state.final.at < TRANSCRIPTION_DEADLINE_MS) {
        return this.observation(externalId, { status: "processing" });
      }
      // What was transcribed in time is still worth having.
      if ((await this.store.turns(sessionId)).length) {
        return this.observation(externalId, { status: "processing", recordingId: sessionId });
      }
      await this.store.remove(sessionId);
      return this.observation(externalId, { status: "failed", error: "transcript" });
    }
    if (words === "silent") {
      await this.store.remove(sessionId);
      return this.observation(externalId, { status: "failed", error: "silent" });
    }
    return this.observation(externalId, { status: "processing", recordingId: sessionId });
  }

  async leave(externalId: string, signal: AbortSignal) {
    const { computerId, sessionId } = parseId(externalId);
    const state = await this.store.read(sessionId);
    if (!state) return undefined;
    await this.store.requestStop(sessionId);
    // Tell the recorder now rather than on the next look.
    if (state.launched && !state.final) {
      const target = await this.running(computerId, sessionId, signal);
      if (target) await this.recorder.heartbeat(target.ref, sessionId, true, target.context);
    }
    // A deleted bot's meeting is followed by nobody, so nothing of it is kept.
    if (!(await this.session(sessionId))) await this.store.remove(sessionId);
    return undefined;
  }

  async requestTranscript(recordingId: string) {
    return { id: recordingId, ready: true };
  }

  async transcriptReady() {
    return true;
  }

  downloadTranscript(transcriptId: string): Promise<MeetingTurn[]> {
    return this.store.turns(transcriptId);
  }

  async deleteRecording(recordingId: string) {
    await this.store.remove(recordingId);
  }

  verifyWebhook() {
    return "invalid" as const;
  }

  /** Moves a meeting that is still going on: starts the recorder, or collects from it. */
  private async follow(
    computerId: string,
    sessionId: string,
    state: MeetingState,
    signal: AbortSignal,
  ) {
    const stop = await this.store.stopRequested(sessionId);
    const now = this.now();
    if (!state.launched) {
      if (stop) {
        state.final = { state: "failed", reason: "cancelled", at: now };
      } else if (state.launchFailed || now - state.createdAt > LAUNCH_DEADLINE_MS) {
        state.final = { state: "failed", reason: state.launchFailed ?? "join", at: now };
      } else {
        this.launch(computerId, sessionId);
      }
      return;
    }
    const lost = (): MeetingState["final"] => ({
      state: state.status === "joined" ? "ended" : "failed",
      reason: "lost",
      at: now,
    });
    try {
      const target = await this.running(computerId, sessionId, signal);
      // A computer that stopped took the browser with it. It is not woken to find that out.
      if (!target) {
        state.final = lost();
        return;
      }
      const { ref, context } = target;
      await touchRunningComputer(this.deps, target.computer);
      await this.recorder.heartbeat(ref, sessionId, stop, context);
      const status = await this.recorder.status(ref, sessionId, context);
      if (status) this.apply(state, status, now);
      for (; state.collected < (status?.chunks ?? 0); state.collected += 1) {
        const sound = await this.recorder.chunk(ref, sessionId, state.collected, context);
        await this.store.saveSound(sessionId, state.collected, sound);
        await this.recorder.removeChunk(ref, sessionId, state.collected, context);
      }
      state.readAt = now;
      if (status && (status.state === "ended" || status.state === "failed")) {
        state.final = { state: status.state, reason: status.reason ?? undefined, at: now };
        await this.recorder.remove(ref, sessionId, context);
      } else if (now - state.beatAt > SILENT_MS) {
        state.final = lost();
      }
    } catch (error) {
      getLogger().warn("meeting.recorder_unreadable", { "meeting.id": sessionId, error });
      if (now - (state.readAt ?? state.launched) > SILENT_MS * 2) state.final = lost();
    }
    // Sound already collected is transcribed while the call goes on, a chunk at a time.
    void this.store.transcribe(sessionId, this.deps.transcribe);
  }

  private apply(state: MeetingState, status: RecorderStatus, now: number) {
    if (status.beat !== state.beat) {
      state.beat = status.beat;
      state.beatAt = now;
    }
    if (status.state === "waiting" || status.state === "joined") state.status = status.state;
  }

  /** Starting a computer can take minutes, so it runs beside the job that asked for it. */
  private launch(computerId: string, sessionId: string) {
    if (this.launching.has(sessionId)) return;
    const launch = this.start(computerId, sessionId)
      .catch((error: unknown) => {
        // Tried again on the next look, until the launch deadline.
        getLogger().warn("meeting.recorder_start_failed", { "meeting.id": sessionId, error });
      })
      .finally(() => this.launching.delete(sessionId));
    this.launching.set(sessionId, launch);
  }

  /** Resolves once a launch started by this process has settled. */
  async settled(sessionId: string) {
    await this.launching.get(sessionId);
  }

  private async start(computerId: string, sessionId: string) {
    const signal = AbortSignal.timeout(LAUNCH_TIMEOUT_MS);
    const computer = await this.deps.prisma.computer.findUniqueOrThrow({
      where: { id: computerId },
    });
    const session = await this.session(sessionId);
    const state = await this.store.read(sessionId);
    if (!session || session.closedAt || !state || state.launched) return;
    const runId = `meeting:${sessionId}`;
    const lease = await acquireComputerExecutionLease(this.deps.prisma, {
      computerId,
      runId,
      botId: session.botId,
    });
    try {
      const context = this.context(session, signal, screenLeaseIdForRun(lease, runId));
      const ref = await provisionComputer(this.deps, computer.id, context, "none");
      const started = await this.recorder.start(
        ref,
        sessionId,
        {
          url: state.url,
          name: state.name,
          notice: notice(state.name, state.onBehalfOf),
        },
        context,
      );
      const now = this.now();
      const current = (await this.store.read(sessionId)) ?? state;
      if (started) Object.assign(current, { launched: now, beatAt: now });
      else current.launchFailed = "computer";
      await this.store.write(sessionId, current);
    } finally {
      await releaseComputerExecutionLease(this.deps.prisma, lease);
    }
  }

  private async running(computerId: string, sessionId: string, signal: AbortSignal) {
    const computer = await this.deps.prisma.computer.findUnique({ where: { id: computerId } });
    if (!computer?.providerRef || computer.state !== "running") return null;
    const session = await this.session(sessionId);
    const context = this.context(
      session ?? { spaceId: computer.spaceId, userId: computer.userId, botId: "" },
      signal,
    );
    const ref: ComputerRef = toComputerRef(computer);
    if (this.deps.sandbox.isRunning && !(await this.deps.sandbox.isRunning(ref, context))) {
      return null;
    }
    return { ref, context, computer: { ...computer, providerRef: computer.providerRef } };
  }

  private session(sessionId: string) {
    return this.deps.prisma.meetingSession.findUnique({
      where: { id: sessionId },
      select: { spaceId: true, userId: true, botId: true, closedAt: true },
    });
  }

  private async computerFor(sessionId: string) {
    const session = await this.session(sessionId);
    const bot = session
      ? await this.deps.prisma.bot.findFirst({
          where: { id: session.botId, spaceId: session.spaceId },
          include: { computer: true },
        })
      : null;
    if (!session || !bot) throw new Error("The meeting's bot is gone.");
    const { computer } = await memberComputerFor(this.deps.prisma, bot, session.userId, {
      create: true,
    });
    if (!computer) throw new Error("The meeting's bot has no computer.");
    return computer;
  }

  private context(
    owner: { spaceId: string; userId: string; botId: string },
    signal: AbortSignal,
    screenLeaseId?: string,
  ): AdapterContext {
    return {
      operationId: "meeting",
      traceId: "meeting",
      spaceId: owner.spaceId,
      userId: owner.userId,
      botId: owner.botId || undefined,
      screenLeaseId,
      signal,
    };
  }

  private observation(externalId: string, rest: Partial<MeetingObservation>): MeetingObservation {
    const { sessionId } = parseId(externalId);
    return { externalId, sessionId, occurredAt: new Date(this.now()), ...rest };
  }

  private now() {
    return this.deps.now?.() ?? Date.now();
  }
}

function parseId(externalId: string) {
  const [computerId = "", sessionId = ""] = externalId.split(":");
  return { computerId, sessionId };
}

function failure(reason: string | undefined): MeetingObservationError {
  const known = ["admission", "signin", "captcha", "refused", "over", "page", "computer"] as const;
  return known.find((value) => value === reason) ?? "join";
}

/** The one line the bot posts in the meeting chat. */
function notice(name: string, onBehalfOf: string | undefined) {
  return `${name} is a bot taking notes of this meeting for ${onBehalfOf?.trim() || "a participant"}.`;
}
