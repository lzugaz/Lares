import path from "node:path";
import type { DesktopAskScreenSettings } from "@lares/contracts";
import { readPrivateFile, writePrivateFile } from "../setup/setup-store.js";

export const DEFAULT_ASK_SCREEN_ACCELERATOR = "CommandOrControl+Shift+Space";
export const DEFAULT_ASK_SCREEN_SETTINGS: DesktopAskScreenSettings = {
  enabled: false,
  accelerator: DEFAULT_ASK_SCREEN_ACCELERATOR,
};

const ASK_SCREEN_FILE = "ask-screen.json";
const MAX_BYTES = 1024;

const MODIFIERS = new Set([
  "command",
  "cmd",
  "control",
  "ctrl",
  "commandorcontrol",
  "cmdorctrl",
  "alt",
  "option",
  "altgr",
  "shift",
  "super",
  "meta",
]);
/** A shortcut that does not need Shift or Super alone would swallow ordinary typing. */
const STRONG_MODIFIERS = new Set([
  "command",
  "cmd",
  "control",
  "ctrl",
  "commandorcontrol",
  "cmdorctrl",
  "alt",
  "option",
  "altgr",
]);
const KEY =
  /^(?:[a-z0-9]|f(?:[1-9]|1\d|2[0-4])|space|tab|backspace|delete|insert|return|enter|up|down|left|right|home|end|pageup|pagedown|escape|esc|plus|[-=;,./`'[\]\\])$/i;

/**
 * Whether this is a global shortcut Lares will register: at least one of Command, Control or
 * Alt, exactly one key, and nothing else.
 */
export function isValidAskScreenAccelerator(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 64) return false;
  const parts = value.split("+");
  // "Control++" and "Shift+Plus" both name the plus key; only the spelled-out form is accepted.
  if (parts.some((part) => part.length === 0)) return false;
  const keys = parts.filter((part) => !MODIFIERS.has(part.toLowerCase()));
  const modifiers = parts.filter((part) => MODIFIERS.has(part.toLowerCase()));
  return (
    keys.length === 1 &&
    KEY.test(keys[0] ?? "") &&
    new Set(modifiers.map((part) => part.toLowerCase())).size === modifiers.length &&
    modifiers.some((part) => STRONG_MODIFIERS.has(part.toLowerCase()))
  );
}

/** Settings from a page or a file; anything malformed is not trusted, and off by default. */
export function parseAskScreenSettings(value: unknown): DesktopAskScreenSettings | null {
  if (typeof value !== "object" || value === null) return null;
  const { enabled, accelerator } = value as Record<string, unknown>;
  if (typeof enabled !== "boolean" || !isValidAskScreenAccelerator(accelerator)) return null;
  return { enabled, accelerator };
}

export async function readAskScreenSettings(dir: string): Promise<DesktopAskScreenSettings> {
  const raw = await readPrivateFile(path.join(dir, ASK_SCREEN_FILE), MAX_BYTES);
  if (!raw) return DEFAULT_ASK_SCREEN_SETTINGS;
  try {
    return parseAskScreenSettings(JSON.parse(raw)) ?? DEFAULT_ASK_SCREEN_SETTINGS;
  } catch {
    return DEFAULT_ASK_SCREEN_SETTINGS;
  }
}

export async function writeAskScreenSettings(
  dir: string,
  settings: DesktopAskScreenSettings,
): Promise<void> {
  await writePrivateFile(path.join(dir, ASK_SCREEN_FILE), `${JSON.stringify(settings)}\n`);
}
