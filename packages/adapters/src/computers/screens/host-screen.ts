import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

/** Said as it is wherever the screen driver was needed and could not be started. */
export const SCREEN_DRIVER_BLOCKED_MESSAGE =
  "Windows stopped screen control from starting on this computer. Security settings such as Smart App Control can block it; ask the user to check them.";
export const HOST_SCREEN_MAX_ACTIONS = 24;
/** Tree text the model reads per window; the driver walks at most this many elements. */
export const HOST_SCREEN_MAX_TREE_CHARS = 40_000;
export const HOST_SCREEN_MAX_ELEMENTS = 400;
/** Long screenshot edge. Larger images cost model tokens without making text easier to read. */
export const HOST_SCREEN_MAX_IMAGE_DIMENSION = 1_568;

const app = z.string().trim().min(1).max(200);
const element = z.number().int().min(0).max(100_000);
const coordinate = z.number().finite().min(0).max(20_000);

export const hostScreenAction = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("click"),
    element: element.optional(),
    x: coordinate.optional(),
    y: coordinate.optional(),
    button: z.enum(["left", "right"]).optional(),
    double: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("type"), text: z.string().max(10_000), element: element.optional() }),
  z.object({ kind: z.literal("set"), element, value: z.string().max(10_000) }),
  z.object({
    kind: z.literal("key"),
    key: z.string().min(1).max(32),
    modifiers: z
      .array(z.enum(["cmd", "shift", "option", "ctrl"]))
      .max(4)
      .optional(),
    element: element.optional(),
  }),
  z.object({
    kind: z.literal("scroll"),
    direction: z.enum(["up", "down", "left", "right"]),
    amount: z.number().int().min(1).max(20).optional(),
    element: element.optional(),
    x: coordinate.optional(),
    y: coordinate.optional(),
  }),
  z.object({
    kind: z.literal("menu"),
    path: z.array(z.string().min(1).max(200)).min(1).max(8),
  }),
  z.object({ kind: z.literal("wait"), ms: z.number().int().min(0).max(5_000) }),
  /** The next two only exist in front of the person, who asked for them. */
  z.object({
    kind: z.literal("drag"),
    x: coordinate,
    y: coordinate,
    toX: coordinate,
    toY: coordinate,
  }),
  /** Draws a mark on the person's screen to show them something; it touches nothing. */
  z.object({
    kind: z.literal("mark"),
    element: element.optional(),
    x: coordinate.optional(),
    y: coordinate.optional(),
    label: z.string().trim().min(1).max(60),
    shape: z.enum(["ring", "arrow"]).optional(),
  }),
]);
export type HostScreenAction = z.infer<typeof hostScreenAction>;

/** One step the person asked for by name, done in the window in front rather than behind it. */
export const hostScreenStep = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("open"), app }),
  z.object({
    kind: z.literal("url"),
    url: z.url({ protocol: /^https?$/ }).max(2_000),
    browser: app.optional(),
    /** In the tab the person is on, rather than a new one. */
    currentTab: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("key"),
    key: z.string().min(1).max(32),
    modifiers: z
      .array(z.enum(["cmd", "shift", "option", "ctrl"]))
      .max(4)
      .optional(),
    times: z.number().int().min(1).max(10).optional(),
    /**
     * A tab command, so it only ever goes to a browser: "open" opens the usual one when none is
     * open, "only" says there is none.
     */
    inBrowser: z.enum(["open", "only"]).optional(),
  }),
  z.object({ kind: z.literal("type"), text: z.string().min(1).max(10_000) }),
  z.object({
    kind: z.literal("scroll"),
    direction: z.enum(["up", "down", "left", "right"]),
    amount: z.number().int().min(1).max(20),
  }),
  z.object({ kind: z.literal("window"), action: z.enum(["close", "minimize"]) }),
]);
export type HostScreenStep = z.infer<typeof hostScreenStep>;
export const HOST_SCREEN_MAX_STEPS = 8;

/**
 * The person asked for this and is watching: their mouse and keyboard may be used, and an app
 * goes by the name it is installed under as well as its program's.
 */
const front = z.boolean().optional();

const pointCoordinate = z.number().int().min(0).max(1_000);

export const hostScreenMethods = {
  screenPoint: {
    x: pointCoordinate,
    y: pointCoordinate,
    label: z.string().trim().min(1).max(60),
    shape: z.enum(["ring", "arrow"]).optional(),
  },
  screenObserve: {
    app,
    query: z.string().trim().min(1).max(200).optional(),
    /** False leaves the picture out where taking one costs time. */
    image: z.boolean().optional(),
    front,
  },
  screenApps: {},
  screenRun: {
    steps: z.array(hostScreenStep).min(1).max(HOST_SCREEN_MAX_STEPS),
    /** Waits for what the last step opened and says which app is in front after it. */
    report: z.boolean().optional(),
  },
  screenAct: {
    app,
    actions: z.array(hostScreenAction).min(1).max(HOST_SCREEN_MAX_ACTIONS),
    front,
    /** False when nobody will read the window afterwards. */
    observe: z.boolean().optional(),
  },
};

/** One app window: what the model sees and the numbered elements it can act on. */
export interface HostScreenObservation {
  app: string;
  title?: string;
  /** Numbered accessibility rows; `[N]` is the element number actions take. */
  tree: string;
  /** Window-local screenshot. Click and scroll coordinates are pixels of this image. */
  image?: { mimeType: "image/png" | "image/jpeg"; data: string; width: number; height: number };
}

export interface HostScreenActResult {
  completed: number;
  /** Why the next action did not complete. Actions after it were not attempted. */
  error?: string;
  observation?: HostScreenObservation;
}

/** What is on this computer: installed apps by name, and open windows front to back. */
export interface HostScreenApps {
  installed: string[];
  windows: { app: string; title?: string }[];
}

/** Why a step could not run, for the person who asked: each has its own way to fix it. */
type HostScreenProblem =
  /** macOS has not allowed screen control. */
  | "permission"
  | "locked"
  /** The screen driver could not be fetched. */
  | "setup"
  /** The system refused to start the screen driver. */
  | "blocked"
  /** The window belongs to a program running as administrator, which takes no input. */
  | "admin"
  | "not-front"
  | "no-browser"
  /** The step was sent and nothing on the screen changed. */
  | "no-effect"
  | "no-window"
  | "no-field"
  | "not-opened";

export interface HostScreenFailure {
  completed: number;
  error: string;
  problem?: HostScreenProblem;
}

export type HostScreenRunResult =
  /** `unchecked`: the last step was sent, and nothing on screen says whether it worked. */
  | { completed: number; front?: string; unchecked?: boolean }
  /** The apps a step named that are not installed. Nothing ran. */
  | { completed: 0; missing: string[] }
  /** Why the next step did not complete. Steps after it were not attempted. */
  | HostScreenFailure;

export type HostScreenScope = {
  botId: string;
  signal: AbortSignal;
  /** Called before each action; throws a HostScreenError once the person has taken over. */
  guard?: (action: HostScreenAction) => void;
};

/** A mark drawn over the person's screen, in thousandths of the display's width and height. */
export interface HostScreenPoint {
  x: number;
  y: number;
  label: string;
  shape?: "ring" | "arrow";
}

/** Draws a mark at a spot on the screen, in the screen driver's own coordinates. */
export type HostScreenMark = (
  at: { x: number; y: number },
  mark: Pick<HostScreenPoint, "label" | "shape">,
) => Promise<void>;

/**
 * Drives apps on the person's own computer without taking their pointer, keyboard focus, or
 * front window, except with `front`. One implementation per platform driver; the server never sees which.
 */
export interface HostScreen {
  observe(
    scope: HostScreenScope,
    app: string,
    options?: { query?: string; image?: boolean; front?: boolean },
  ): Promise<HostScreenObservation>;
  act(
    scope: HostScreenScope,
    app: string,
    actions: readonly HostScreenAction[],
    options?: { front?: boolean; observe?: boolean },
  ): Promise<HostScreenActResult>;
  /** Installed apps and open windows. */
  apps?(scope: HostScreenScope): Promise<HostScreenApps>;
  /**
   * Runs steps in front of the person, who asked for them and is watching: apps come forward and
   * keys go to the window in front.
   */
  run?(
    scope: HostScreenScope,
    steps: readonly HostScreenStep[],
    options?: { report?: boolean },
  ): Promise<HostScreenRunResult>;
  /** Absent where nothing can be drawn over the screen. */
  point?(point: HostScreenPoint): Promise<void>;
  close(): Promise<void>;
}

/** A message written for the bot. It reveals nothing beyond the person's own screen. */
export class HostScreenError extends Error {
  constructor(
    message: string,
    readonly problem?: HostScreenProblem,
  ) {
    super(message.length > 500 ? `${message.slice(0, 500)}…` : message);
    this.name = "HostScreenError";
  }
}

export function hostScreenFailure(error: HostScreenError, completed = 0): HostScreenFailure {
  return {
    completed,
    error: error.message,
    ...(error.problem ? { problem: error.problem } : {}),
  };
}

/** Caps the tree the model reads and says when rows were left out. */
export function boundedHostScreenTree(tree: string, truncated: boolean): string {
  const bounded =
    tree.length > HOST_SCREEN_MAX_TREE_CHARS
      ? `${tree.slice(0, HOST_SCREEN_MAX_TREE_CHARS)}\n…`
      : tree;
  return truncated || bounded.endsWith("…")
    ? `${bounded}\nSome rows were cut off. Observe again with a query to find the rest.`
    : bounded;
}

/**
 * Runs actions in order until one is refused, then looks at the window. Actions that ran stay
 * counted even when that look fails, so the bot never repeats them blindly. Without `look` it is left out unless an
 * action was refused.
 */
export async function actThenObserve(
  signal: AbortSignal,
  actions: readonly HostScreenAction[],
  perform: (action: HostScreenAction) => Promise<void>,
  observe: () => Promise<HostScreenObservation>,
  { guard, look = true }: { guard?: HostScreenScope["guard"]; look?: boolean } = {},
): Promise<HostScreenActResult> {
  let completed = 0;
  let error: string | undefined;
  for (const action of actions) {
    try {
      guard?.(action);
      await perform(action);
    } catch (caught) {
      if (!(caught instanceof HostScreenError)) throw caught;
      error = caught.message;
      break;
    }
    completed += 1;
  }
  if (!look && !error) return { completed };
  // Let the app redraw before the look that shows the result.
  await sleep(300, undefined, { signal });
  try {
    return { completed, ...(error ? { error } : {}), observation: await observe() };
  } catch (caught) {
    if (!(caught instanceof HostScreenError)) throw caught;
    return { completed, error: error ?? caught.message };
  }
}
