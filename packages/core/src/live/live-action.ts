/** The parts of a screen action that decide whether it may run under a Live grant. */
interface LiveAction {
  kind: string;
  key?: string;
  modifiers?: readonly string[];
  text?: string;
  value?: string;
  element?: number;
}

const NAVIGATION_KEYS = new Set([
  "escape",
  "tab",
  "up",
  "down",
  "left",
  "right",
  "pageup",
  "pagedown",
  "home",
  "end",
]);

/** Accessibility roles that hold a password, as the screen drivers name them. */
const SECRET_FIELD = /securetextfield|password/i;

/**
 * The row of an observed window that an element number names, `[12] …`. Only the number a row
 * starts with counts: a page can put "[12]" in its own text to be taken for another element.
 */
export function liveElementRow(tree: string, element: number): string | undefined {
  const row = new RegExp(`^\\s*(?:- )?\\[${element}\\]`);
  return tree.split("\n").find((line) => row.test(line));
}

/**
 * Sorts a call's actions before any model is asked. `harmless` only moves around the window,
 * `confirm` always takes the person's tap, and everything else is judged on what it would do.
 */
export function liveActionsRisk(
  actions: readonly LiveAction[],
  tree: string | undefined,
): "harmless" | "confirm" | "judge" {
  let harmless = true;
  for (const action of actions) {
    if (action.kind === "wait" || action.kind === "scroll" || action.kind === "mark") continue;
    if (
      action.kind === "key" &&
      !action.modifiers?.length &&
      NAVIGATION_KEYS.has(action.key?.toLowerCase() ?? "")
    )
      continue;
    harmless = false;
    if (action.kind !== "type" && action.kind !== "set") continue;
    // A line break in typed text submits a form, sends a message or runs a command.
    if (/[\r\n]/.test(action.text ?? action.value ?? "")) return "confirm";
    const row =
      tree && action.element !== undefined ? liveElementRow(tree, action.element) : undefined;
    if (row && SECRET_FIELD.test(row)) return "confirm";
  }
  return harmless ? "harmless" : "judge";
}
