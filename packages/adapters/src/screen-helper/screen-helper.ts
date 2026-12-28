import { randomUUID } from "node:crypto";
import type { AgentRunRequest } from "@lares/adapter-kit";
import type {
  ScreenHelperEvent,
  ScreenHelperInput,
  ScreenHelperProblem,
  ScreenHelperStep,
} from "@lares/contracts";
import { leadingScreenCommand, matchScreenRequest, screenWebAddress } from "@lares/core";
import { getLogger } from "@lares/logging";
import { z } from "zod";
import { internalAgentToolResult, terminatingToolResult } from "../approvals/approval-effect.js";
import { HOST_COMPUTER_DEVICE_ID } from "../computers/host/host-computer-device.js";
import type { HostComputerRequest } from "../computers/host/host-computer-protocol.js";
import { hasScreenControl, userComputerAppName } from "../computers/host/user-computer-tools.js";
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
import { liveActionPasses } from "../live/live-judge.js";
import { modelAcceptsImageInput } from "../models/model-vision.js";
import {
  SCREEN_HELPER_BAD_STEPS,
  SCREEN_HELPER_LOOK_FIRST,
  SCREEN_HELPER_QUESTION_INSTRUCTIONS,
  screenHelperAlreadyRan,
  screenHelperEarlier,
  screenHelperInstructions,
  screenHelperMissingApps,
  screenHelperRequest,
  screenHelperRowChanges,
} from "./screen-helper.prompt.js";
import {
  SCREEN_HELPER_ACT_TOOL,
  SCREEN_HELPER_LOOK_TOOL,
  SCREEN_HELPER_QUESTION_TOOLS,
  SCREEN_HELPER_QUICK_TOOLS,
  SCREEN_HELPER_STEPS_TOOL,
  SCREEN_HELPER_TAKE_TIME,
  SCREEN_HELPER_TOOLS,
  SCREEN_HELPER_USE_COMPUTER_TOOL,
} from "./screen-helper.tool-definition.js";
import { askInHelper } from "./screen-helper-ask.js";
import type { Computer } from "./screen-helper-computer.js";
import {
  connection,
  HELPER_ID,
  HelperDeclined,
  HelperStopped,
  ScreenUnread,
  stopped,
} from "./screen-helper-computer.js";
import { canDoDirectly, doDirectly } from "./screen-helper-direct.js";
import { beginsWith, createEarlySteps } from "./screen-helper-early.js";
import { actionsRisk, stepsNeedTap } from "./screen-helper-gate.js";
import type { Scope, ScreenHelperDeps } from "./screen-helper-model.js";
import {
  approvalFor,
  modelFor,
  quickModel,
  thinkingModel,
  usageRecorder,
} from "./screen-helper-model.js";
import { createShownRows } from "./screen-helper-rows.js";
import { shownActions, shownStep } from "./screen-helper-steps.js";

/** Enough for a long task; Esc, the mouse or a word ends one sooner. */
const MAX_TOOL_CALLS = 80;
/** Keeps a long task quick and affordable: past this, windows read long ago are dropped. */
const CONTEXT_TOKENS = 64_000;
/** Rows sent along with a request; a fuller window is read when the model asks for it. */
const MAX_WINDOW_CHARS = 16_000;
/** A request that starts by using what is on screen needs the window read whatever comes next. */
const USES_WINDOW =
  /^(?:(?:please|now|and|then|ok(?:ay)?|can you|could you)[,\s]+)*(?:click|tap|press|select|choose|pick|play|tick|check|fill|highlight|drag|double|right)\b/i;

/** A tool's answer when it finished the request and the model has nothing to add. */
const FINISHED = Symbol("finished");

/** The model asked to think this one through; it starts over with thinking on and its notes. */
class TakeTime extends Error {
  constructor(readonly notes: string) {
    super("take time");
  }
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
  const plain = input.continuing ? null : matchScreenRequest(input.text, platform);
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
  const work = { computer, confirm, emit, signal, platform, asks } as const;
  if (!plain || !(await canDoDirectly(plain, computer)))
    return useComputer(deps, scope, input, work);
  const result = await doDirectly(plain, work);
  if (result.finished) return { type: "done", ...(result.unchecked ? { unchecked: true } : {}) };
  // What was named isn't plainly there, so the model works out what was meant and goes on.
  return useComputer(deps, scope, input, { ...work, done: result }).catch((error) => {
    if (error instanceof HelperStopped && error.problem === "model" && result.missing)
      throw new HelperStopped("not_installed", result.missing.join(", "));
    throw error;
  });
}

/** One turn on the person's model. A stop thrown by a tool ends it at once. */
async function runModel(
  deps: ScreenHelperDeps,
  scope: Scope,
  input: ScreenHelperInput,
  turn: Pick<
    AgentRunRequest,
    "instructions" | "tools" | "model" | "currentTurnImages" | "onToolArguments"
  > & {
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
  let turns = 0;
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
        contextBudgetTokens: CONTEXT_TOKENS,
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
            if (
              error instanceof HelperStopped ||
              error instanceof HelperDeclined ||
              error instanceof TakeTime
            ) {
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
      if (event.type === "turn") {
        turns += 1;
        text = "";
      }
      if (event.type === "text") {
        text += event.text;
        emit({ type: "text", text });
      }
      // The run's own text holds every turn's; the last turn's is the answer.
      if (event.type === "done" && event.text && !turns) text ||= event.text;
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
  const model = quickModel(await modelFor(deps, scope));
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
const stepArg = z.preprocess((value) => {
  if (typeof value !== "object" || value === null) return value;
  const step = value as Record<string, unknown>;
  if (step.kind === "url" && typeof step.url === "string")
    return {
      ...step,
      url: screenWebAddress(step.url),
      // A new tab only where one was asked for, as a key press before this step.
      currentTab: step.currentTab ?? true,
    };
  return step.kind === "scroll" ? { amount: 3, ...step } : step;
}, hostScreenStep);
const stepsArgs = z.object({
  last: lastArg,
  steps: z.array(stepArg).min(1).max(HOST_SCREEN_MAX_STEPS),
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
    /** What was already done for this request without the model. */
    done?: { did: ScreenHelperStep[]; front?: string };
  },
): Promise<ScreenHelperEvent> {
  const { computer, confirm, signal } = work;
  /** Everything done so far, for a task that starts over with thinking on. */
  const did: ScreenHelperStep[] = [];
  const emit: Emit = (event) => {
    if (event.type === "step" && event.step.kind !== "look") did.push(event.step);
    work.emit(event);
  };
  // What plainly opens something starts now, while the model is still being found.
  const lead =
    work.asks || input.continuing || work.done
      ? null
      : leadingScreenCommand(input.text, work.platform);
  const [opened, chosen, apps] = await Promise.all([
    openLead(),
    modelFor(deps, scope),
    computer<HostScreenApps | HostScreenFailure>({ method: "screenApps" }),
  ]);
  const model = quickModel(chosen);
  if ("error" in apps) throw stopped(apps);
  const { installed } = apps;
  // Names only: a window's title is written by whatever page or file is open in it.
  const openApps = [
    ...new Set([
      // It may have opened after the windows were listed.
      ...(opened?.front ? [opened.front] : []),
      ...apps.windows.map((window) => window.app),
    ]),
  ].slice(0, 30);
  /** The app the last steps left in front, which a look or an action means unless it names one. */
  let frontApp = opened?.front ?? apps.windows[0]?.app;
  const id = `${HELPER_ID}:${randomUUID()}`;
  const acceptsImages = modelAcceptsImageInput(model.provider, model.id, model.acceptsImages);
  // The latest look at each app, which is what element numbers and the gate go by.
  const seen = new Map<string, HostScreenObservation>();
  /** What the model read last of each window. */
  let shownRows = createShownRows();
  let early = earlySteps();

  /** Null when nothing opened: the model then reads the whole request itself. */
  async function openLead() {
    if (work.done?.did.length) return work.done;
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
      // Read ahead of need: what the request then asks for may not use the window at all.
      const blocked = error instanceof HelperStopped && error.problem === "screen_blocked";
      if (error instanceof ScreenUnread || blocked) return null;
      throw error;
    }
  }

  function remember(app: string, observation: HostScreenObservation) {
    seen.set(app.toLowerCase(), observation);
    // The computer may know it by its program's name, and the model uses either.
    seen.set(observation.app.toLowerCase(), observation);
  }

  /** Runs what is already certain of a do_steps call while the model writes the rest of it. */
  function earlySteps() {
    return createEarlySteps({
      accept(written) {
        if (work.asks) return null;
        const step = stepArg.safeParse(written);
        if (!step.success) return null;
        const context = { asked: input.text, sawScreen: seen.size > 0 };
        return stepsNeedTap([step.data], context) ? null : step.data;
      },
      async run(step) {
        const before = did.length;
        emit({ type: "step", step: shownStep(step) });
        const result = await computer<HostScreenRunResult>({
          method: "screenRun",
          steps: [step],
          report: true,
        });
        if ("missing" in result || "error" in result) did.length = before;
        else frontApp = result.front ?? frontApp;
        return result;
      },
    });
  }

  function windowResult(
    app: string,
    observation: HostScreenObservation,
    note: string,
    reading: "whole" | "changes" | "part" = "whole",
  ) {
    remember(app, observation);
    const image = acceptsImages ? observation.image : undefined;
    const details = { app: observation.app, title: observation.title };
    const changes = reading === "changes" ? shownRows.changes(observation) : null;
    if (reading === "part") shownRows.forget(observation.app);
    else if (!changes) shownRows.whole(observation);
    const rows = changes ? screenHelperRowChanges(changes) : observation.tree;
    return internalAgentToolResult({
      kind: "agent_tool_result" as const,
      content: [
        { type: "text" as const, text: `${note}${JSON.stringify(details)}\n${rows}` },
        ...(image ? [{ type: "image" as const, data: image.data, mimeType: image.mimeType }] : []),
      ],
      details,
    });
  }

  async function doSteps(args: Record<string, unknown>) {
    const begun = await early.take();
    const ran = begun.steps.length;
    const parsed = stepsArgs.safeParse(args);
    const again = () => ({ error: screenHelperAlreadyRan(begun.steps.map(shownStep)) });
    if (!parsed.success)
      return ran
        ? again()
        : { error: `${SCREEN_HELPER_BAD_STEPS}${z.prettifyError(parsed.error)}` };
    const { steps, last } = parsed.data;
    if (!beginsWith(steps, begun.steps)) return again();
    const rest = steps.slice(ran);
    // A step that failed for a reply that was lost gets this call's own try.
    const failed = begun.halted ? undefined : begun.failed;
    const result = failed ?? (await runRest(rest, last));
    if ("missing" in result) return { error: screenHelperMissingApps(result.missing, ran) };
    if ("error" in result && result.problem !== "no-field" && result.problem !== "no-window")
      throw stopped(result);
    const completed = ran + result.completed;
    if ("error" in result) return { ...result, completed };
    if (last) return FINISHED;
    const front = result.front ?? begun.front;
    frontApp = front ?? frontApp;
    const opens = steps.some((step) => step.kind === "open" || step.kind === "url");
    const window = opens && front ? await frontWindow() : null;
    return window && front
      ? windowResult(front, window, `completed ${completed}; now in front:\n`)
      : { ...result, completed };
  }

  /** The steps of a finished call that did not run while it was being written. */
  async function runRest(
    steps: HostScreenStep[],
    last: boolean | undefined,
  ): Promise<HostScreenRunResult> {
    if (!steps.length) return { completed: 0 };
    if (work.asks || stepsNeedTap(steps, { asked: input.text, sawScreen: seen.size > 0 }))
      await confirm(steps.map(shownStep));
    const before = did.length;
    for (const step of steps) emit({ type: "step", step: shownStep(step) });
    const result = await computer<HostScreenRunResult>({
      method: "screenRun",
      steps,
      ...(last ? {} : { report: true }),
    });
    // What did not work is still to be done, should the task start over.
    if ("missing" in result || "error" in result) did.length = before;
    return result;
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
    return windowResult(
      app,
      picture ? observation : { ...observation, image: undefined },
      "",
      query ? "part" : "whole",
    );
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
    const before = did.length;
    for (const step of shown) emit({ type: "step", step });
    const result = await computer<HostScreenActResult>({
      method: "screenAct",
      app,
      actions,
      front: true,
      // Nobody reads the window after the last action, so the person need not wait for it.
      ...(last ? { observe: false } : {}),
    });
    if (last && !result.error) return FINISHED;
    if (result.error) did.length = Math.min(did.length, before + result.completed);
    const note = `completed ${result.completed} of ${actions.length}${
      result.error ? `; stopped: ${result.error}` : ""
    }\n`;
    return result.observation
      ? windowResult(app, { ...result.observation, image: undefined }, note, "changes")
      : { result: note };
  }

  async function attempt(hard?: TakeTime): Promise<ScreenHelperEvent> {
    const reads = hard || opened || USES_WINDOW.test(input.text);
    const window = reads ? await frontWindow() : null;
    const rows = window && window.tree.length <= MAX_WINDOW_CHARS ? window : null;
    // A task that starts over has read nothing yet, and finishes nothing the last try began.
    shownRows = createShownRows();
    if (rows) shownRows.whole(rows);
    const steps = earlySteps();
    early = steps;
    return runModel(
      deps,
      scope,
      input,
      {
        id: hard ? `${HELPER_ID}:${randomUUID()}` : id,
        model: hard ? thinkingModel(chosen) : model,
        prompt: screenHelperRequest({
          asked: input.text,
          done: hard ? [...(work.done?.did ?? []), ...did] : opened?.did,
          notes: hard?.notes,
          continuing: input.continuing,
          front: frontApp,
          open: openApps,
          ...(rows
            ? { window: `${JSON.stringify({ app: rows.app, title: rows.title })}\n${rows.tree}` }
            : {}),
        }),
        tools: hard ? SCREEN_HELPER_TOOLS : SCREEN_HELPER_QUICK_TOOLS,
        instructions: screenHelperInstructions({
          platform: work.platform,
          installed,
          hard: Boolean(hard),
        }),
        onToolArguments: ({ reply, name, json }) =>
          steps.written({ reply, json: name === SCREEN_HELPER_STEPS_TOOL ? json : "" }),
        execute: async (name, args) => {
          try {
            if (name === SCREEN_HELPER_STEPS_TOOL) return await doSteps(args);
            // Steps left over from a reply that was lost: the model does not know they ran.
            const left = await early.take();
            if (left.steps.length)
              return { error: screenHelperAlreadyRan(left.steps.map(shownStep)) };
            if (name === SCREEN_HELPER_LOOK_TOOL) return await look(args);
            if (name === SCREEN_HELPER_ACT_TOOL) return await act(args);
          } catch (error) {
            if (error instanceof ScreenUnread) return { error: error.message };
            throw error;
          }
          if (name === SCREEN_HELPER_TAKE_TIME.name && !hard)
            throw new TakeTime(typeof args.notes === "string" ? args.notes : "");
          return { error: `There is no tool named ${name}.` };
        },
      },
      emit,
      signal,
    ).finally(steps.stop);
  }

  return attempt().catch((error) => {
    if (error instanceof TakeTime) return attempt(error);
    throw error;
  });
}
