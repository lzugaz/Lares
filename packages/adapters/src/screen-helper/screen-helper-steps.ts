import type { ScreenHelperStep } from "@lares/contracts";
import type { HostScreenAction, HostScreenStep } from "../computers/screens/host-screen.js";
import { elementRow } from "./screen-helper-gate.js";

const SHOWN_TEXT = 200;

const clip = (text: string) => (text.length > SHOWN_TEXT ? `${text.slice(0, SHOWN_TEXT)}…` : text);
const combo = (key: string, modifiers: readonly string[] = [], times = 1) =>
  `${[...modifiers, key].join("+")}${times > 1 ? ` ×${times}` : ""}`;

/** What the person is told a step does, before or while it runs. */
export function shownStep(step: HostScreenStep): ScreenHelperStep {
  switch (step.kind) {
    case "open":
      return { kind: "open", app: step.app };
    case "url":
      return {
        kind: "url",
        detail: clip(step.url),
        ...(step.browser ? { app: step.browser } : {}),
      };
    case "key":
      return { kind: "key", detail: combo(step.key, step.modifiers, step.times) };
    case "type":
      return { kind: "type", detail: clip(step.text) };
    case "scroll":
      return { kind: "scroll", detail: step.direction };
    case "window":
      return { kind: step.action };
  }
}

export function shownActions(
  app: string,
  actions: readonly HostScreenAction[],
  tree: string | undefined,
): ScreenHelperStep[] {
  const label = (element: number | undefined) =>
    (element !== undefined && tree && elementRow(tree, element)?.label) || undefined;
  return actions.flatMap((action): ScreenHelperStep[] => {
    switch (action.kind) {
      case "click":
        return [{ kind: "click", app, detail: label(action.element) }];
      case "set":
        return [{ kind: "set", app, detail: clip(action.value) }];
      case "type":
        return [{ kind: "type", app, detail: clip(action.text) }];
      case "key":
        return [{ kind: "key", app, detail: combo(action.key, action.modifiers) }];
      case "scroll":
        return [{ kind: "scroll", app, detail: action.direction }];
      case "drag":
        return [{ kind: "drag", app }];
      case "mark":
        return [{ kind: "point", app, detail: action.label }];
      case "menu":
        return [{ kind: "menu", app, detail: clip(action.path.join(" › ")) }];
      default:
        return [];
    }
  });
}
