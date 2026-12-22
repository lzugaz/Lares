const KEY_NAMES: Record<string, string> = {
  Space: "Space",
  Enter: "Return",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Equal: "=",
  Minus: "-",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
};

function keyName(code: string): string | null {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1] ?? null;
  const digit = /^Digit(\d)$/.exec(code);
  if (digit) return digit[1] ?? null;
  if (/^F(?:[1-9]|1\d|2[0-4])$/.test(code)) return code;
  return KEY_NAMES[code] ?? null;
}

/**
 * The Electron accelerator for a key press, or null while only modifiers are down or the key is
 * one a shortcut cannot use. A shortcut needs Command, Control or Alt beside its key, so one
 * that would swallow ordinary typing is never offered.
 */
export function acceleratorFromKeyEvent(
  event: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
  platform: string,
): string | null {
  const key = keyName(event.code);
  if (!key) return null;
  const mac = platform === "darwin";
  const parts = [
    ...(event.metaKey ? [mac ? "Command" : "Super"] : []),
    ...(event.ctrlKey ? ["Control"] : []),
    ...(event.altKey ? ["Alt"] : []),
    ...(event.shiftKey ? ["Shift"] : []),
  ];
  const strong = (mac && event.metaKey) || event.ctrlKey || event.altKey;
  return strong ? [...parts, key].join("+") : null;
}

const MAC_SYMBOLS: Record<string, string> = {
  Command: "⌘",
  CommandOrControl: "⌘",
  Control: "⌃",
  Alt: "⌥",
  Shift: "⇧",
};

/** How a person reads a shortcut on this platform: ⌘⇧Space on a Mac, Ctrl+Shift+Space elsewhere. */
export function formatAccelerator(accelerator: string, platform: string): string {
  const parts = accelerator.split("+");
  if (platform === "darwin") return parts.map((part) => MAC_SYMBOLS[part] ?? part).join("");
  return parts
    .map((part) => (part === "CommandOrControl" ? "Ctrl" : part === "Control" ? "Ctrl" : part))
    .join("+");
}
