import { isConsequentialLabel, liveActionsRisk, screenKeyNeedsConfirm } from "@lares/core";
import type {
  HostScreenAction,
  HostScreenObservation,
  HostScreenStep,
} from "../computers/screens/host-screen.js";

/** Element roles that hold a draft: writing in one changes nothing until something sends it. */
const TEXT_FIELD = /^(?:AX)?(?:textfield|textarea|searchfield|document|edit)\b/i;

/** An element's row in what was last seen of a window: its role and its label. */
export function elementRow(tree: string, element: number): { role: string; label: string } | null {
  const line = tree.split("\n").find((row) => row.includes(`[${element}]`));
  const match = /\[\d+\]\s+(\S+)(.*)$/.exec(line ?? "");
  if (!match) return null;
  const quoted = /"((?:[^"\\]|\\.)*)"/.exec(match[2]!)?.[1];
  return { role: match[1]!, label: quoted ?? "" };
}

/**
 * Whether steps in front of the person need their tap first. Opening an address a model chose
 * after reading the screen can carry what it read to a site, so only one the person named runs.
 */
export function stepsNeedTap(
  steps: readonly HostScreenStep[],
  context: { asked: string; sawScreen: boolean },
): boolean {
  return steps.some((step) => {
    // Space presses the focused button, and what has focus is only known once something was read.
    if (step.kind === "key" && step.key.toLowerCase() === "space" && context.sawScreen) return true;
    if (step.kind === "key") return screenKeyNeedsConfirm(step.key, step.modifiers);
    if (step.kind === "type") return /[\r\n]/.test(step.text);
    if (step.kind === "url" && context.sawScreen) {
      const host = new URL(step.url).hostname.replace(/^www\./, "");
      return !context.asked.toLowerCase().includes(host);
    }
    return false;
  });
}

/** Sorts actions on a window: run them, ask the person, or let a model judge what they do. */
export function actionsRisk(
  actions: readonly HostScreenAction[],
  observation: HostScreenObservation | undefined,
): "run" | "ask" | "judge" {
  if (!observation) return "ask";
  const named = actions.flatMap((action) => {
    if (action.kind === "menu") return action.path;
    const element = "element" in action ? action.element : undefined;
    if (action.kind === "scroll" || element === undefined) return [];
    return [elementRow(observation.tree, element)?.label ?? ""];
  });
  if (named.some(isConsequentialLabel)) return "ask";
  const rest = actions.filter((action) => {
    if (action.kind === "key") return screenKeyNeedsConfirm(action.key, action.modifiers);
    if (action.kind !== "set") return true;
    return !TEXT_FIELD.test(elementRow(observation.tree, action.element)?.role ?? "");
  });
  // Every action counts towards secrets and line breaks; only the rest is worth a judgement.
  const risk = liveActionsRisk(actions, observation.tree);
  if (risk === "confirm") return "ask";
  return risk === "harmless" ||
    !rest.length ||
    liveActionsRisk(rest, observation.tree) === "harmless"
    ? "run"
    : "judge";
}
