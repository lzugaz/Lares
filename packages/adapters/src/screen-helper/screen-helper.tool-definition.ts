import type { ConnectorTool } from "@lares/adapter-kit";
import {
  HOST_SCREEN_MAX_ACTIONS,
  HOST_SCREEN_MAX_STEPS,
} from "../computers/screens/host-screen.js";

export const SCREEN_HELPER_STEPS_TOOL = "do_steps";
export const SCREEN_HELPER_LOOK_TOOL = "look";
export const SCREEN_HELPER_ACT_TOOL = "act";
export const SCREEN_HELPER_USE_COMPUTER_TOOL = "use_computer";

const modifiers = {
  type: "array",
  items: { type: "string", enum: ["cmd", "shift", "option", "ctrl"] },
};
const direction = { type: "string", enum: ["up", "down", "left", "right"] };
/** Saves the model call that would only say it is done. */
const last = {
  type: "boolean",
  description: "True when this finishes the request and there is nothing to tell the person.",
};
const appName = { type: "string", minLength: 1, maxLength: 200 };

export const SCREEN_HELPER_TOOLS: ConnectorTool[] = [
  {
    name: SCREEN_HELPER_STEPS_TOOL,
    description:
      "Run steps in order in the window in front: open (app: an installed app's exact name; brings it forward), url (url, optional browser), key (key such as t, tab, escape, down; modifiers; times), type (text, into the focused field), scroll (direction, amount), window (action close or minimize).",
    inputSchema: {
      type: "object",
      properties: {
        steps: {
          type: "array",
          minItems: 1,
          maxItems: HOST_SCREEN_MAX_STEPS,
          items: {
            type: "object",
            properties: {
              kind: { type: "string", enum: ["open", "url", "key", "type", "scroll", "window"] },
              app: appName,
              url: { type: "string" },
              browser: appName,
              key: { type: "string" },
              modifiers,
              times: { type: "integer", minimum: 1, maximum: 10 },
              text: { type: "string" },
              direction,
              amount: { type: "integer", minimum: 1, maximum: 20 },
              action: { type: "string", enum: ["close", "minimize"] },
            },
            required: ["kind"],
          },
        },
        last,
      },
      required: ["steps"],
    },
  },
  {
    name: SCREEN_HELPER_LOOK_TOOL,
    description:
      "Read an open app's window as numbered rows ([N]). query keeps only matching rows. picture adds a screenshot; ask for it only when the rows don't show what you need.",
    inputSchema: {
      type: "object",
      properties: {
        app: appName,
        query: { type: "string", maxLength: 200 },
        picture: { type: "boolean" },
      },
      required: ["app"],
    },
    readOnly: true,
  },
  {
    name: SCREEN_HELPER_ACT_TOOL,
    description:
      'Act on elements of a window you looked at, and get its new rows back. Ordered actions: click (element), set (element, value: a field\'s whole text or a pop-up\'s choice), key (key, modifiers), scroll (direction, amount, element), menu (path from the menu bar, like ["File","New"]), wait (ms).',
    inputSchema: {
      type: "object",
      properties: {
        app: appName,
        actions: {
          type: "array",
          minItems: 1,
          maxItems: HOST_SCREEN_MAX_ACTIONS,
          items: {
            type: "object",
            properties: {
              kind: { type: "string", enum: ["click", "set", "key", "scroll", "menu", "wait"] },
              element: { type: "integer", minimum: 0 },
              value: { type: "string" },
              key: { type: "string" },
              modifiers,
              direction,
              amount: { type: "integer", minimum: 1, maximum: 20 },
              path: { type: "array", items: { type: "string" } },
              ms: { type: "integer", minimum: 0, maximum: 5000 },
            },
            required: ["kind"],
          },
        },
        last,
      },
      required: ["app", "actions"],
    },
  },
];

export const SCREEN_HELPER_QUESTION_TOOLS: ConnectorTool[] = [
  {
    name: SCREEN_HELPER_USE_COMPUTER_TOOL,
    description:
      "Call when the person asks for something to be done on their computer rather than a question.",
    inputSchema: { type: "object", properties: {} },
  },
];
