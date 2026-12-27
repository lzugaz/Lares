import {
  isConsequentialLabel,
  liveActionsRisk,
  liveElementRow,
  namesKnownSite,
  screenKeyNeedsConfirm,
} from "@lares/core";
import type {
  HostScreenAction,
  HostScreenObservation,
  HostScreenStep,
} from "../computers/screens/host-screen.js";

/** Element roles that hold a draft: writing in one changes nothing until something sends it. */
const TEXT_FIELD = /^(?:AX)?(?:textfield|textarea|searchfield|document|edit)\b/i;

/** Fields a click only puts the cursor in, which writing in them does too. */
const CURSOR_FIELD = /^(?:AX)?(?:textfield|textarea|searchfield|edit)$/i;

/** An element's row in what was last seen of a window: its role and its label. */
export function elementRow(tree: string, element: number): { role: string; label: string } | null {
  const match = /\[\d+\]\s+(\S+)(.*)$/.exec(liveElementRow(tree, element) ?? "");
  if (!match) return null;
  const quoted = /"((?:[^"\\]|\\.)*)"/.exec(match[2]!)?.[1];
  return { role: match[1]!, label: quoted ?? "" };
}

/** Whether the person wrote this very site: "netflix.com" does not name "flix.com". */
function namesSite(asked: string, host: string): boolean {
  const site = host.replace(/[^a-z0-9-]/g, "\\$&");
  return new RegExp(`(?<![a-z0-9.-])(?:www\\.)?${site}(?![a-z0-9-]|\\.[a-z0-9])`, "i").test(asked);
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
      const { hostname } = new URL(step.url);
      return (
        !namesKnownSite(context.asked, hostname) &&
        !namesSite(context.asked, hostname.replace(/^www\./, ""))
      );
    }
    return false;
  });
}

/** A field whose Return only looks something up. An address bar is not one: it can send. */
const SEARCH_FIELD = /\bsearch\b(?!.*\b(?:address|url)\b)/i;

/** Leaves out Return pressed right after a search field was clicked or filled in. */
function withoutSearching(actions: readonly HostScreenAction[], tree: string) {
  let searching = false;
  return actions.filter((action) => {
    if (action.kind === "key" && /^(?:return|enter)$/i.test(action.key))
      return !(searching && !action.modifiers?.length && action.element === undefined);
    if (action.kind === "wait") return true;
    const row =
      "element" in action && action.element !== undefined ? elementRow(tree, action.element) : null;
    if (action.kind !== "type" || action.element !== undefined)
      searching = Boolean(
        row &&
          (TEXT_FIELD.test(row.role) || /^combobox$/i.test(row.role)) &&
          SEARCH_FIELD.test(row.label) &&
          !/\baddress\b/i.test(row.label),
      );
    return true;
  });
}

/** Sorts actions on a window: run them, ask the person, or let a model judge what they do. */
export function actionsRisk(
  given: readonly HostScreenAction[],
  observation: HostScreenObservation | undefined,
): "run" | "ask" | "judge" {
  if (!observation) return "ask";
  const actions = withoutSearching(given, observation.tree);
  const named = actions.flatMap((action) => {
    if (action.kind === "menu") return action.path;
    const element = "element" in action ? action.element : undefined;
    if (action.kind === "scroll" || action.kind === "mark" || element === undefined) return [];
    return [elementRow(observation.tree, element)?.label ?? ""];
  });
  if (named.some(isConsequentialLabel)) return "ask";
  const rest = actions.filter((action) => {
    if (action.kind === "key") return screenKeyNeedsConfirm(action.key, action.modifiers);
    if (action.kind === "click" && action.element !== undefined && action.button !== "right")
      return !CURSOR_FIELD.test(elementRow(observation.tree, action.element)?.role ?? "");
    if (action.kind !== "set" && (action.kind !== "type" || action.element === undefined))
      return true;
    return !TEXT_FIELD.test(elementRow(observation.tree, action.element!)?.role ?? "");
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
