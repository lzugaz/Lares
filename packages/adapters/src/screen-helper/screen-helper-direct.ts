import type { ScreenHelperEvent, ScreenHelperStep } from "@lares/contracts";
import type { ScreenRequestPart } from "@lares/core";
import { abortableDelay } from "@lares/core";
import type {
  HostScreenAction,
  HostScreenActResult,
  HostScreenApps,
  HostScreenFailure,
  HostScreenObservation,
  HostScreenRunResult,
  HostScreenStep,
} from "../computers/screens/host-screen.js";
import type { Computer } from "./screen-helper-computer.js";
import { ScreenUnread, stopped } from "./screen-helper-computer.js";
import { findLabel, findPick, findTerminal } from "./screen-helper-find.js";
import { actionsRisk } from "./screen-helper-gate.js";
import { shownActions, shownStep } from "./screen-helper-steps.js";

const EDITOR = /^(?:visual studio code|vs ?code|code|code - insiders|vscodium|cursor|windsurf)$/i;
const TERMINAL =
  /^(?:windows ?terminal|terminal|iterm2?|(?:windows )?powershell|pwsh|cmd|command prompt|warp|ghostty|alacritty|wezterm(?:-gui)?)$/i;

/** How long what was named gets to turn up: on a page still loading, or in a window as it is. */
const LOADING_MS = 5_000;
const SETTLED_MS = 1_500;
const LOOK_AGAIN_MS = 150;

interface DirectWork {
  computer: Computer;
  confirm: (steps: ScreenHelperStep[]) => Promise<void>;
  emit: (event: ScreenHelperEvent) => void;
  signal: AbortSignal;
  platform: "darwin" | "win32";
  /** The person's rules ask before every action. */
  asks: boolean;
}

type DirectResult =
  | { finished: true; unchecked?: boolean }
  | { finished: false; did: ScreenHelperStep[]; front?: string; missing?: string[] };

type Part<K extends ScreenRequestPart["kind"]> = Extract<ScreenRequestPart, { kind: K }>;

async function inFront(computer: Computer): Promise<string | undefined> {
  const apps = await computer<HostScreenApps | HostScreenFailure>({ method: "screenApps" });
  if ("error" in apps) throw stopped(apps);
  return apps.windows[0]?.app;
}

/** Commands run without a model only where it is certain which terminal they go to. */
export async function canDoDirectly(
  parts: readonly ScreenRequestPart[],
  computer: Computer,
): Promise<boolean> {
  const at = parts.findIndex((part) => part.kind === "terminal");
  if (at < 0) return true;
  const before = parts.slice(0, at).flatMap((part) => (part.kind === "steps" ? part.steps : []));
  const opened = before.findLast((step) => step.kind === "open" || step.kind === "url");
  const app = opened ? (opened.kind === "open" ? opened.app : "") : await inFront(computer);
  return Boolean(app && (EDITOR.test(app) || TERMINAL.test(app)));
}

/**
 * Does a request that needs no model, finding what the person named in the window itself. It
 * stops, changing nothing more, at the first thing it can't be certain of.
 */
export async function doDirectly(
  parts: readonly ScreenRequestPart[],
  work: DirectWork,
): Promise<DirectResult> {
  const { computer, confirm, emit, signal } = work;
  const did: ScreenHelperStep[] = [];
  let front: string | undefined;
  let changed = false;
  /** Whether nothing says the last part did anything. */
  let unchecked = false;

  const typed = (part: Part<"terminal">): HostScreenAction => ({
    kind: "type",
    text: part.commands.map((command) => `${command}\n`).join(""),
  });
  const planned = parts.flatMap((part) =>
    part.kind === "steps"
      ? part.steps.map((step) => shownStep({ ...step }))
      : part.kind === "terminal"
        ? shownActions("Terminal", [typed(part)], undefined)
        : [],
  );
  const asksAll =
    work.asks ||
    parts.some((part) => part.kind === "terminal" || (part.kind === "steps" && part.confirm));
  if (asksAll && planned.length) await confirm(planned);

  function show(steps: ScreenHelperStep[]) {
    for (const step of steps) emit({ type: "step", step });
  }

  /** Reads the window in front until `find` is certain of something, or time is up. */
  async function seek<T>(find: (tree: string) => T | null, loading = changed) {
    const until = Date.now() + (loading ? LOADING_MS : SETTLED_MS);
    for (;;) {
      const observation = await computer<HostScreenObservation>({
        method: "screenObserve",
        app: front!,
        image: false,
        front: true,
      }).catch((error) => {
        if (error instanceof ScreenUnread) return null;
        throw error;
      });
      const found = observation && find(observation.tree);
      if (found !== null) return { found, observation: observation! };
      if (Date.now() >= until) return null;
      await abortableDelay(LOOK_AGAIN_MS, signal);
    }
  }

  async function act(actions: HostScreenAction[]) {
    try {
      const result = await computer<HostScreenActResult>({
        method: "screenAct",
        app: front!,
        actions,
        front: true,
      });
      changed = true;
      return !result.error;
    } catch (error) {
      if (error instanceof ScreenUnread) return false;
      throw error;
    }
  }

  async function click(part: Part<"click"> | Part<"pick">) {
    const seen = await seek(
      (tree) => (part.kind === "click" ? findLabel(tree, part.label) : findPick(tree, part)),
      // A list of videos or results is still coming in when it is asked for right after opening.
      changed || part.kind === "pick",
    );
    if (!seen) return false;
    const actions: HostScreenAction[] = [{ kind: "click", element: seen.found }];
    const shown = shownActions(front!, actions, seen.observation.tree);
    // The person named this very thing, so only what sends, buys or deletes asks. A video or
    // result picked by its place only opens a page.
    if (work.asks || (part.kind === "click" && actionsRisk(actions, seen.observation) === "ask"))
      await confirm(shown);
    show(shown);
    const done = await act(actions);
    if (done) did.push(...shown);
    return done;
  }

  async function runCommands(part: Part<"terminal">) {
    const actions = [typed(part)];
    const shown = shownActions(front!, actions, undefined);
    show(shown);
    if (EDITOR.test(front!)) {
      // Seen once first, since an editor still starting drops the shortcut.
      if (!(await seek((tree) => (tree ? true : null)))) return false;
      // Through the command palette, since the shortcut's own key differs between keyboards.
      const palette = [work.platform === "darwin" ? "cmd" : "ctrl", "shift"] as const;
      const opened = await act([
        { kind: "key", key: "p", modifiers: [...palette] },
        { kind: "wait", ms: 300 },
        { kind: "type", text: "Terminal: Create New Terminal" },
        { kind: "wait", ms: 400 },
        { kind: "key", key: "return" },
      ]);
      if (!opened) return false;
      const terminal = await seek(findTerminal);
      if (!terminal) return false;
      actions[0] = { ...typed(part), element: terminal.found } as HostScreenAction;
    }
    const done = await act(actions);
    if (done) did.push(...shown);
    return done;
  }

  for (const [index, part] of parts.entries()) {
    if (part.kind === "steps") {
      const steps = part.steps.map((step): HostScreenStep => ({ ...step }));
      const shown = steps.map(shownStep);
      show(shown);
      const result = await computer<HostScreenRunResult>({
        method: "screenRun",
        steps,
        ...(index < parts.length - 1 ? { report: true } : {}),
      });
      if ("missing" in result) return { finished: false, did, front, missing: result.missing };
      if ("error" in result) throw stopped(result);
      did.push(...shown);
      front = result.front;
      changed = true;
      unchecked = result.unchecked === true;
      continue;
    }
    front ??= await inFront(computer);
    if (!front) return { finished: false, did };
    if (!(part.kind === "terminal" ? await runCommands(part) : await click(part)))
      return { finished: false, did, front };
    // Typed commands run out of sight; a click was found on the screen first.
    unchecked = part.kind === "terminal";
  }
  return { finished: true, ...(unchecked ? { unchecked } : {}) };
}
