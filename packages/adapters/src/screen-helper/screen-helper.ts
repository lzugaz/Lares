import { randomUUID } from "node:crypto";
import type {
  AgentRunRequest,
  AgentRuntime,
  AgentRuntimeEvent,
  RealtimeFanout,
} from "@lares/adapter-kit";
import type {
  ScreenHelperEvent,
  ScreenHelperInput,
  ScreenHelperProblem,
  ScreenHelperStep,
} from "@lares/contracts";
import { AI_CONSENT_REQUIRED } from "@lares/contracts";
import type { ActionApprovalRule } from "@lares/core";
import {
  leadingScreenCommand,
  MISSING_MODEL_RUN_ERROR,
  matchScreenCommand,
  PrivacyModeError,
  resolveActionApprovalDetail,
  screenWebAddress,
} from "@lares/core";
import type { PrismaClient } from "@lares/db";
import { listApprovalRules, memberHasModelAccess, recordUsage } from "@lares/db";
import { getLogger } from "@lares/logging";
import { z } from "zod";
import { internalAgentToolResult, terminatingToolResult } from "../approvals/approval-effect.js";
import { HOST_COMPUTER_DEVICE_ID } from "../computers/host/host-computer-device.js";
import type { HostComputerRequest } from "../computers/host/host-computer-protocol.js";
import {
  hasScreenControl,
  USER_COMPUTER_ACT_TOOL,
  USER_COMPUTER_OBSERVE_TOOL,
  userComputerAppName,
} from "../computers/host/user-computer-tools.js";
import type { UserDeviceGateway } from "../computers/host/user-device-protocol.js";
import type {
  HostScreenActResult,
  HostScreenApps,
  HostScreenFailure,
  HostScreenObservation,
  HostScreenRunResult,
  HostScreenStep,
} from "../computers/screens/host-screen.js";
import {
  HOST_SCREEN_MAX_ACTIONS,
  HOST_SCREEN_MAX_STEPS,
  hostScreenAction,
  hostScreenStep,
} from "../computers/screens/host-screen.js";
import {
  DISCONNECTED_MESSAGE,
  UserDeviceOfflineError,
} from "../devices/transport/desktop-forwarding.js";
import { liveActionPasses } from "../live/live-judge.js";
import { HostedModelCreditsRequiredError } from "../models/credits/model-credit-observer.js";
import { modelAcceptsImageInput } from "../models/model-vision.js";
import {
  SCREEN_HELPER_BAD_STEPS,
  SCREEN_HELPER_LOOK_FIRST,
  SCREEN_HELPER_QUESTION_INSTRUCTIONS,
  screenHelperEarlier,
  screenHelperInstructions,
  screenHelperMissingApps,
  screenHelperRequest,
} from "./screen-helper.prompt.js";
import {
  SCREEN_HELPER_ACT_TOOL,
  SCREEN_HELPER_LOOK_TOOL,
  SCREEN_HELPER_QUESTION_TOOLS,
  SCREEN_HELPER_STEPS_TOOL,
  SCREEN_HELPER_TOOLS,
  SCREEN_HELPER_USE_COMPUTER_TOOL,
} from "./screen-helper.tool-definition.js";
import { askInHelper } from "./screen-helper-ask.js";
import { actionsRisk, stepsNeedTap } from "./screen-helper-gate.js";
import { shownActions, shownStep } from "./screen-helper-steps.js";

/** Requests to the computer carry this in place of a bot: no bot takes part. */
const HELPER_ID = "screen-helper";
const MAX_TOOL_CALLS = 20;
const MAX_REPLY_TOKENS = 2_048;
/** Names the model is given; a longer list is mostly things nobody asks for. */
const MAX_LISTED_APPS = 150;
/** Rows sent along with a request; a fuller window is read when the model asks for it. */
const MAX_WINDOW_CHARS = 16_000;
/** A request that starts by using what is on screen needs the window read whatever comes next. */
const USES_WINDOW =
  /^(?:(?:please|now|and|then|ok(?:ay)?|can you|could you)[,\s]+)*(?:click|tap|press|select|choose|pick|play|tick|check|fill|highlight|drag|double|right)\b/i;

export interface ScreenHelperDeps {
  prisma: PrismaClient;
  devices?: Pick<UserDeviceGateway, "connected" | "request">;
  runtime: AgentRuntime;
  realtime: RealtimeFanout;
  /** The model the person chose for themselves; no bot is involved. */
  resolveModel: (scope: { userId: string; spaceId: string }) => Promise<AgentRunRequest["model"]>;
  billingEnabled?: boolean;
}

type Scope = { userId: string; spaceId: string };

/** Ends a request with a problem the box has words, and often a button, for. */
class HelperStopped extends Error {
  constructor(
    readonly problem: ScreenHelperProblem,
    readonly detail?: string,
  ) {
    super(problem);
  }
}
class HelperDeclined extends Error {}
/** One window could not be read or used; the model is told and may go on another way. */
class ScreenUnread extends Error {}

/** A tool's answer when it finished the request and the model has nothing to add. */
const FINISHED = Symbol("finished");

const FROM_COMPUTER: Record<string, ScreenHelperProblem> = {
  permission: "permission",
  locked: "locked",
  setup: "setup",
  "no-window": "no_window",
  "no-field": "no_field",
  "not-opened": "not_opened",
};

function stopped(failure: HostScreenFailure): HelperStopped {
  const problem = failure.problem && FROM_COMPUTER[failure.problem];
  return new HelperStopped(problem ?? "failed", problem ? undefined : failure.error);
}

/** Events in the order they happen, from work that keeps running while they are read. */
function eventStream() {
  const events: ScreenHelperEvent[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  return {
    push(event: ScreenHelperEvent) {
      events.push(event);
      wake?.();
    },
    end() {
      ended = true;
      wake?.();
    },
    async *read(): AsyncGenerator<ScreenHelperEvent> {
      for (;;) {
        const next = events.shift();
        if (next) yield next;
        else if (ended) return;
        else
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
      }
    },
  };
}

/**
 * Does one request on the person's own computer, away from every bot and chat. A plain command
 * runs at once with no model; anything else goes to the person's own model with a few screen
 * tools. What could send, buy, delete or change something waits for their tap.
 */
export async function* runScreenHelper(
  deps: ScreenHelperDeps,
  scope: Scope,
  input: ScreenHelperInput,
  outer?: AbortSignal,
): AsyncGenerator<ScreenHelperEvent> {
  const stop = new AbortController();
  const signal = outer ? AbortSignal.any([outer, stop.signal]) : stop.signal;
  const events = eventStream();
  void (async () => {
    try {
      events.push(await doRequest(deps, scope, input, events.push, signal));
    } catch (error) {
      if (!signal.aborted) events.push(outcomeOf(error));
    } finally {
      events.end();
    }
  })();
  try {
    yield* events.read();
  } finally {
    // The reader went away: whatever is still running on the computer stops with it.
    stop.abort();
  }
}

function outcomeOf(error: unknown): ScreenHelperEvent {
  if (error instanceof HelperDeclined) return { type: "done", declined: true };
  if (error instanceof HelperStopped)
    return {
      type: "failed",
      problem: error.problem,
      ...(error.detail ? { detail: error.detail } : {}),
    };
  getLogger().warn("screen_helper.failed", { error });
  return { type: "failed", problem: "failed" };
}

type Emit = (event: ScreenHelperEvent) => void;

async function doRequest(
  deps: ScreenHelperDeps,
  scope: Scope,
  input: ScreenHelperInput,
  emit: Emit,
  signal: AbortSignal,
): Promise<ScreenHelperEvent> {
  const deviceId = input.deviceId ?? HOST_COMPUTER_DEVICE_ID;
  const [device, asks] = await Promise.all([
    deps.devices?.connected(scope.userId, deviceId),
    approvalFor(deps.prisma, scope),
  ]);
  const usable = device?.deviceId === deviceId && hasScreenControl(device.platform);
  const platform = device?.platform === "darwin" ? "darwin" : "win32";
  // Steps already taken are never repeated blindly, so work that goes on is the model's.
  const plain = input.continuing ? null : matchScreenCommand(input.text, platform);
  if (!usable || !deps.devices) {
    // A question about the picture needs no control of the computer.
    if (plain || !input.picture) throw new HelperStopped("computer");
    return answerQuestion(deps, scope, input, emit, signal);
  }
  const computer = connection(deps.devices, scope.userId, deviceId, signal);
  const confirm = async (steps: ScreenHelperStep[]) => {
    const allowed = await askInHelper(
      deps.realtime,
      scope.userId,
      (askId) => emit({ type: "ask", askId, steps }),
      signal,
    );
    if (!allowed) throw new HelperDeclined();
  };
  if (plain) {
    const steps = plain.steps.map((step): HostScreenStep => ({ ...step }));
    if (asks || plain.confirm) await confirm(steps.map(shownStep));
    for (const step of steps) emit({ type: "step", step: shownStep(step) });
    const result = await computer<HostScreenRunResult>({ method: "screenRun", steps });
    if ("error" in result) throw stopped(result);
    if (!("missing" in result)) return { type: "done" };
    // The name may be short for something installed, which the model can tell from the list.
    return useComputer(deps, scope, input, {
      computer,
      confirm,
      emit,
      signal,
      platform,
      asks,
    }).catch((error) => {
      if (error instanceof HelperStopped && error.problem === "model")
        throw new HelperStopped("not_installed", result.missing.join(", "));
      throw error;
    });
  }
  return useComputer(deps, scope, input, { computer, confirm, emit, signal, platform, asks });
}

/** The person's own rules for screen tools hold here too: a block refuses, "ask first" asks. */
async function approvalFor(prisma: PrismaClient, scope: Scope): Promise<boolean> {
  const rules = (await listApprovalRules(prisma, scope)) as ActionApprovalRule[];
  const decisions = [USER_COMPUTER_ACT_TOOL, USER_COMPUTER_OBSERVE_TOOL].map(
    (toolName) => resolveActionApprovalDetail({ toolName, rules }).decision,
  );
  if (decisions.includes("deny")) throw new HelperStopped("blocked");
  return decisions.includes("ask");
}

type ScreenRequest = HostComputerRequest extends infer Request
  ? Request extends { method: "screenRun" | "screenApps" | "screenObserve" | "screenAct" }
    ? Omit<Request, "botId" | "runId">
    : never
  : never;
type Computer = <T>(request: ScreenRequest) => Promise<T>;

function connection(
  devices: Pick<UserDeviceGateway, "request">,
  userId: string,
  deviceId: string,
  signal: AbortSignal,
): Computer {
  return async <T>(request: ScreenRequest) => {
    let result: { value: T } | undefined;
    const full = { ...request, botId: HELPER_ID } as HostComputerRequest;
    try {
      for await (const value of devices.request<T>(userId, full, signal, deviceId))
        result = { value };
    } catch (error) {
      signal.throwIfAborted();
      const message = error instanceof Error ? error.message : "";
      if (error instanceof UserDeviceOfflineError || message === DISCONNECTED_MESSAGE)
        throw new HelperStopped("computer");
      if (request.method === "screenObserve" || request.method === "screenAct")
        throw new ScreenUnread(message);
      // It was connected a moment ago, so this is a desktop app from before these requests.
      getLogger().warn("screen_helper.computer_refused", { error });
      throw new HelperStopped("update");
    }
    if (!result) throw new HelperStopped("computer");
    return result.value;
  };
}

async function modelFor(deps: ScreenHelperDeps, scope: Scope): Promise<AgentRunRequest["model"]> {
  if (deps.billingEnabled && !(await memberHasModelAccess(deps.prisma, scope)))
    throw new HelperStopped("model_access");
  try {
    const model = await deps.resolveModel(scope);
    return {
      ...model,
      thinkingLevel: "off",
      maxTokens: Math.min(model.maxTokens ?? MAX_REPLY_TOKENS, MAX_REPLY_TOKENS),
    };
  } catch (error) {
    if (error instanceof PrivacyModeError) throw new HelperStopped("privacy");
    if (error instanceof HostedModelCreditsRequiredError) throw new HelperStopped("model_access");
    const message = error instanceof Error ? error.message : "";
    if (message === MISSING_MODEL_RUN_ERROR) throw new HelperStopped("model");
    if (message === AI_CONSENT_REQUIRED) throw new HelperStopped("model_consent");
    getLogger().warn("screen_helper.model_unavailable", { error });
    throw new HelperStopped("model_failed");
  }
}

function usageRecorder(deps: ScreenHelperDeps, scope: Scope, id: string) {
  return async (event: Extract<AgentRuntimeEvent, { type: "usage" }>) => {
    await recordUsage(deps.prisma, event, { ...scope, operationId: id, operationKind: "answer" });
  };
}

/** One turn on the person's model. A stop thrown by a tool ends it at once. */
async function runModel(
  deps: ScreenHelperDeps,
  scope: Scope,
  input: ScreenHelperInput,
  turn: Pick<AgentRunRequest, "instructions" | "tools" | "model" | "currentTurnImages"> & {
    id: string;
    prompt?: string;
    execute: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  },
  emit: Emit,
  outer: AbortSignal,
): Promise<ScreenHelperEvent> {
  const { id, prompt, execute, ...request } = turn;
  const halt = new AbortController();
  const signal = AbortSignal.any([outer, halt.signal]);
  const onUsage = usageRecorder(deps, scope, id);
  let reason: unknown;
  let finished = false;
  let text = "";
  try {
    for await (const event of deps.runtime.run(
      {
        ...request,
        botId: HELPER_ID,
        threadId: id,
        runId: id,
        prompt: prompt ?? input.text,
        history: (input.earlier ?? []).flatMap((turn) => [
          { role: "user" as const, content: screenHelperEarlier(turn) },
          ...(turn.answered ? [{ role: "assistant" as const, content: turn.answered }] : []),
        ]),
        wrapUpAfterToolCalls: MAX_TOOL_CALLS,
        allowSilentEmpty: true,
        usageOperationKind: "answer",
        onUsage,
        executeTool: async (name, args) => {
          try {
            const result = await execute(name, args);
            if (result !== FINISHED) return result;
            finished = true;
            return terminatingToolResult("done", {});
          } catch (error) {
            if (error instanceof HelperStopped || error instanceof HelperDeclined) {
              reason = error;
              halt.abort();
            }
            throw error;
          }
        },
      },
      { ...scope, operationId: id, traceId: id, signal },
    )) {
      if (event.type === "usage" && !event.accounted) await onUsage(event);
      if (event.type === "turn") text = "";
      if (event.type === "text") {
        text += event.text;
        emit({ type: "text", text });
      }
      if (event.type === "done" && event.text) text = event.text;
    }
  } catch (error) {
    outer.throwIfAborted();
    if (reason) throw reason;
    getLogger().warn("screen_helper.model_failed", { error });
    throw new HelperStopped("model_failed");
  }
  if (reason) throw reason;
  outer.throwIfAborted();
  if (finished) return { type: "done" };
  return { type: "done", ...(text.trim() ? { text: text.trim() } : {}) };
}

async function answerQuestion(
  deps: ScreenHelperDeps,
  scope: Scope,
  input: ScreenHelperInput,
  emit: Emit,
  signal: AbortSignal,
) {
  const model = await modelFor(deps, scope);
  if (!modelAcceptsImageInput(model.provider, model.id, model.acceptsImages))
    throw new HelperStopped("no_pictures");
  return runModel(
    deps,
    scope,
    input,
    {
      id: `${HELPER_ID}:${randomUUID()}`,
      model,
      instructions: SCREEN_HELPER_QUESTION_INSTRUCTIONS,
      tools: SCREEN_HELPER_QUESTION_TOOLS,
      currentTurnImages: [
        {
          name: "window",
          mimeType: "image/jpeg",
          data: Uint8Array.from(Buffer.from(input.picture!, "base64")),
        },
      ],
      execute: async (name) => {
        if (name === SCREEN_HELPER_USE_COMPUTER_TOOL) throw new HelperStopped("computer");
        return { error: `There is no tool named ${name}.` };
      },
    },
    emit,
    signal,
  );
}

const lookArgs = z.object({
  app: z.string().optional().catch(undefined),
  query: z.string().trim().min(1).max(200).optional().catch(undefined),
  picture: z.boolean().optional().catch(undefined),
});
const lastArg = z.boolean().optional().catch(undefined);
const actArgs = z.object({
  last: lastArg,
  app: z.string().optional().catch(undefined),
  actions: z.array(hostScreenAction).min(1).max(HOST_SCREEN_MAX_ACTIONS),
});
/** Models write addresses the way people do, so they are read the same way. */
const stepsArgs = z.object({
  last: lastArg,
  steps: z
    .array(
      z.preprocess((value) => {
        if (typeof value !== "object" || value === null) return value;
        const step = value as Record<string, unknown>;
        if (step.kind === "url" && typeof step.url === "string")
          return { ...step, url: screenWebAddress(step.url) };
        return step.kind === "scroll" ? { amount: 3, ...step } : step;
      }, hostScreenStep),
    )
    .min(1)
    .max(HOST_SCREEN_MAX_STEPS),
});

async function useComputer(
  deps: ScreenHelperDeps,
  scope: Scope,
  input: ScreenHelperInput,
  work: {
    computer: Computer;
    confirm: (steps: ScreenHelperStep[]) => Promise<void>;
    emit: Emit;
    signal: AbortSignal;
    platform: "darwin" | "win32";
    /** The person's rules ask before every action. */
    asks: boolean;
  },
): Promise<ScreenHelperEvent> {
  const { computer, confirm, emit, signal } = work;
  // What plainly opens something starts now, while the model is still being found.
  const lead =
    work.asks || input.continuing ? null : leadingScreenCommand(input.text, work.platform);
  const [model, opened] = await Promise.all([modelFor(deps, scope), openLead()]);
  const apps = await computer<HostScreenApps | HostScreenFailure>({ method: "screenApps" });
  if ("error" in apps) throw stopped(apps);
  /** The app the last steps left in front, which a look or an action means unless it names one. */
  let frontApp = opened?.front ?? apps.windows[0]?.app;
  const id = `${HELPER_ID}:${randomUUID()}`;
  const acceptsImages = modelAcceptsImageInput(model.provider, model.id, model.acceptsImages);
  // The latest look at each app, which is what element numbers and the gate go by.
  const seen = new Map<string, HostScreenObservation>();

  /** Null when nothing opened: the model then reads the whole request itself. */
  async function openLead() {
    if (!lead) return null;
    const steps = lead.steps.map((step): HostScreenStep => ({ ...step }));
    for (const step of steps) emit({ type: "step", step: shownStep(step) });
    const result = await computer<HostScreenRunResult>({
      method: "screenRun",
      steps,
      report: true,
    });
    if ("missing" in result) return null;
    if ("error" in result) throw stopped(result);
    return { front: result.front, did: steps.map(shownStep) };
  }

  /** The window in front as rows, for a request that will need them. */
  async function frontWindow(): Promise<HostScreenObservation | null> {
    if (!frontApp) return null;
    try {
      const observation = await computer<HostScreenObservation>({
        method: "screenObserve",
        app: frontApp,
        image: false,
        front: true,
      });
      remember(frontApp, observation);
      return { ...observation, image: undefined };
    } catch (error) {
      if (error instanceof ScreenUnread) return null;
      throw error;
    }
  }

  function remember(app: string, observation: HostScreenObservation) {
    seen.set(app.toLowerCase(), observation);
    // The computer may know it by its program's name, and the model uses either.
    seen.set(observation.app.toLowerCase(), observation);
  }

  function windowResult(app: string, observation: HostScreenObservation, note: string) {
    remember(app, observation);
    const image = acceptsImages ? observation.image : undefined;
    const details = { app: observation.app, title: observation.title };
    return internalAgentToolResult({
      kind: "agent_tool_result" as const,
      content: [
        { type: "text" as const, text: `${note}${JSON.stringify(details)}\n${observation.tree}` },
        ...(image ? [{ type: "image" as const, data: image.data, mimeType: image.mimeType }] : []),
      ],
      details,
    });
  }

  async function doSteps(args: Record<string, unknown>) {
    const parsed = stepsArgs.safeParse(args);
    if (!parsed.success)
      return { error: `${SCREEN_HELPER_BAD_STEPS}${z.prettifyError(parsed.error)}` };
    const { steps, last } = parsed.data;
    if (work.asks || stepsNeedTap(steps, { asked: input.text, sawScreen: seen.size > 0 }))
      await confirm(steps.map(shownStep));
    for (const step of steps) emit({ type: "step", step: shownStep(step) });
    const result = await computer<HostScreenRunResult>({
      method: "screenRun",
      steps,
      ...(last ? {} : { report: true }),
    });
    if ("missing" in result) return { error: screenHelperMissingApps(result.missing) };
    if ("error" in result && result.problem !== "no-field" && result.problem !== "no-window")
      throw stopped(result);
    if ("error" in result) return result;
    if (last) return FINISHED;
    frontApp = result.front ?? frontApp;
    const opens = steps.some((step) => step.kind === "open" || step.kind === "url");
    const window = opens && result.front ? await frontWindow() : null;
    return window && result.front
      ? windowResult(result.front, window, `completed ${result.completed}; now in front:\n`)
      : result;
  }

  async function look(args: Record<string, unknown>) {
    const parsed = lookArgs.safeParse(args);
    const app = parsed.success ? userComputerAppName(parsed.data.app ?? frontApp ?? "") : "";
    if (!parsed.success || !app) return { error: SCREEN_HELPER_LOOK_FIRST };
    const { query, picture } = parsed.data;
    emit({ type: "step", step: { kind: "look", app } });
    const observation = await computer<HostScreenObservation>({
      method: "screenObserve",
      app,
      image: picture === true && acceptsImages,
      front: true,
      ...(query ? { query } : {}),
    });
    // The Mac driver always takes one; it is dropped unless asked for.
    return windowResult(app, picture ? observation : { ...observation, image: undefined }, "");
  }

  async function act(args: Record<string, unknown>) {
    const parsed = actArgs.safeParse(args);
    if (!parsed.success)
      return { error: `${SCREEN_HELPER_BAD_STEPS}${z.prettifyError(parsed.error)}` };
    const { actions, last } = parsed.data;
    const app = userComputerAppName(parsed.data.app ?? frontApp ?? "");
    const observation = seen.get(app.toLowerCase());
    if (!app || !observation) return { error: SCREEN_HELPER_LOOK_FIRST };
    const shown = shownActions(app, actions, observation.tree);
    const risk = work.asks ? "ask" : actionsRisk(actions, observation);
    const runs =
      risk === "run" ||
      (risk === "judge" &&
        (await liveActionPasses(
          { runtime: deps.runtime, model, acceptsImages, onUsage: usageRecorder(deps, scope, id) },
          {
            app,
            actions,
            observation,
            secrets: [],
            scope: { ...scope, runId: id, botId: HELPER_ID, threadId: id },
            signal,
          },
        )));
    if (!runs) await confirm(shown);
    for (const step of shown) emit({ type: "step", step });
    const result = await computer<HostScreenActResult>({
      method: "screenAct",
      app,
      actions,
      front: true,
    });
    if (last && !result.error) return FINISHED;
    const note = `completed ${result.completed} of ${actions.length}${
      result.error ? `; stopped: ${result.error}` : ""
    }\n`;
    return result.observation
      ? windowResult(app, { ...result.observation, image: undefined }, note)
      : { result: note };
  }

  const window = opened || USES_WINDOW.test(input.text) ? await frontWindow() : null;
  const rows = window && window.tree.length <= MAX_WINDOW_CHARS ? window : null;
  return runModel(
    deps,
    scope,
    input,
    {
      id,
      model,
      prompt: screenHelperRequest({
        asked: input.text,
        done: opened?.did,
        continuing: input.continuing,
        ...(rows
          ? { window: `${JSON.stringify({ app: rows.app, title: rows.title })}\n${rows.tree}` }
          : {}),
      }),
      tools: SCREEN_HELPER_TOOLS,
      instructions: screenHelperInstructions({
        platform: work.platform,
        front: frontApp,
        // Names only: a window's title is written by whatever page or file is open in it.
        windows: [...new Set(apps.windows.map((window) => window.app))].slice(0, 30),
        installed: apps.installed.slice(0, MAX_LISTED_APPS),
      }),
      execute: async (name, args) => {
        try {
          if (name === SCREEN_HELPER_STEPS_TOOL) return await doSteps(args);
          if (name === SCREEN_HELPER_LOOK_TOOL) return await look(args);
          if (name === SCREEN_HELPER_ACT_TOOL) return await act(args);
        } catch (error) {
          if (error instanceof ScreenUnread) return { error: error.message };
          throw error;
        }
        return { error: `There is no tool named ${name}.` };
      },
    },
    emit,
    signal,
  );
}
