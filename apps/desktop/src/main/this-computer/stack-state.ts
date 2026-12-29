// How the setup window's view of This computer changes with each thing that happens.
import type { DesktopLocalStackState } from "@lares/contracts";

export const STACK_OUTPUT_LINES = 20;

export type LocalStackEvent =
  | { type: "check-start" }
  | { type: "docker-missing"; message: string }
  | {
      type: "docker-not-running";
      message: string;
      dockerDesktop?: DesktopLocalStackState["dockerDesktop"];
    }
  | { type: "docker-restart"; message: string }
  | { type: "prepare" }
  | { type: "pull-start" }
  | { type: "up-start" }
  | { type: "wait-start" }
  | { type: "output"; line: string }
  | { type: "download"; name: string; bytes: number; total: number }
  | { type: "ready" }
  | {
      type: "failed";
      message: string;
      output?: string[];
      dockerDesktop?: DesktopLocalStackState["dockerDesktop"];
    };

export function initialStackState(imageTag: string): DesktopLocalStackState {
  return { phase: "idle", message: null, output: [], layerBytes: {}, layerTotals: {}, imageTag };
}

/** `COMPOSE_PROGRESS=plain` reports a layer's downloaded size and never its total. */
const PULL_PROGRESS = /^\s*(\S+)\s+Downloading\s+([\d.]+)\s*([kKMG]?B)\b/;
const BYTE_UNITS: Record<string, number> = { B: 1, kB: 1e3, MB: 1e6, GB: 1e9 };

/** Layers report a growing size, so the largest value seen for a layer is what it has pulled. */
function reduceLayerBytes(layerBytes: Record<string, number>, line: string) {
  const match = PULL_PROGRESS.exec(line);
  if (match === null) return layerBytes;
  const layer = match[1] ?? "";
  const unit = match[3] === "KB" ? "kB" : (match[3] ?? "");
  const bytes = Number(match[2]) * (BYTE_UNITS[unit] ?? 0);
  if (!Number.isFinite(bytes) || bytes <= (layerBytes[layer] ?? 0)) return layerBytes;
  return { ...layerBytes, [layer]: bytes };
}

export function reduceStackState(
  state: DesktopLocalStackState,
  event: LocalStackEvent,
): DesktopLocalStackState {
  if (event.type === "check-start") {
    return {
      ...state,
      phase: "checking-docker",
      message: null,
      output: [],
      layerBytes: {},
      layerTotals: {},
      dockerDesktop: null,
    };
  }
  // Terminal phases only leave through the next check-start.
  if (state.phase === "ready" || state.phase === "failed") return state;
  switch (event.type) {
    case "docker-missing":
      return { ...state, phase: "docker-missing", message: event.message };
    case "docker-not-running":
      return {
        ...state,
        phase: "docker-not-running",
        message: event.message,
        dockerDesktop: event.dockerDesktop ?? null,
      };
    case "docker-restart":
      return { ...state, phase: "checking-docker", message: event.message };
    case "prepare":
      return { ...state, phase: "preparing", message: null };
    case "pull-start":
      return { ...state, phase: "pulling", message: null };
    case "up-start":
      return { ...state, phase: "starting", message: null };
    case "wait-start":
      return { ...state, phase: "waiting-healthy", message: null };
    case "output":
      if (
        state.phase !== "pulling" &&
        state.phase !== "starting" &&
        state.phase !== "waiting-healthy"
      ) {
        return state;
      }
      return {
        ...state,
        output: [...state.output, event.line].slice(-STACK_OUTPUT_LINES),
        layerBytes: reduceLayerBytes(state.layerBytes, event.line),
      };
    case "download":
      if (
        state.phase !== "pulling" ||
        (event.bytes <= (state.layerBytes[event.name] ?? 0) &&
          event.total === state.layerTotals[event.name])
      ) {
        return state;
      }
      return {
        ...state,
        layerBytes: {
          ...state.layerBytes,
          [event.name]: Math.max(event.bytes, state.layerBytes[event.name] ?? 0),
        },
        layerTotals: { ...state.layerTotals, [event.name]: event.total },
      };
    case "ready":
      return { ...state, phase: "ready", message: null };
    case "failed":
      return {
        ...state,
        phase: "failed",
        message: event.message,
        dockerDesktop: event.dockerDesktop ?? null,
        output: [...state.output, ...(event.output ?? [])].slice(-STACK_OUTPUT_LINES),
      };
  }
}
