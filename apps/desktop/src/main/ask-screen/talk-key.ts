/** Held at least this long, letting go of the shortcut sends what was said. */
export const TALK_HOLD_MS = 500;
/** A key still down after this long is taken to be stuck, and nothing is sent. */
export const TALK_MAX_MS = 120_000;
/** A key repeat that arrives just after letting go must not open the box over what was sent. */
export const TALK_REPEAT_MS = 250;
const POLL_MS = 30;

/** The codes of one key of a shortcut: a modifier has one on each side of the keyboard. */
type Key = readonly number[];

const WINDOWS_KEYS: Record<string, Key> = {
  command: [0x5b, 0x5c],
  cmd: [0x5b, 0x5c],
  super: [0x5b, 0x5c],
  meta: [0x5b, 0x5c],
  control: [0x11],
  ctrl: [0x11],
  commandorcontrol: [0x11],
  cmdorctrl: [0x11],
  alt: [0x12],
  option: [0x12],
  altgr: [0xa5],
  shift: [0x10],
  space: [0x20],
  tab: [0x09],
  backspace: [0x08],
  delete: [0x2e],
  insert: [0x2d],
  return: [0x0d],
  enter: [0x0d],
  escape: [0x1b],
  esc: [0x1b],
  left: [0x25],
  up: [0x26],
  right: [0x27],
  down: [0x28],
  pageup: [0x21],
  pagedown: [0x22],
  end: [0x23],
  home: [0x24],
  plus: [0xbb],
  "=": [0xbb],
  "-": [0xbd],
  ";": [0xba],
  ",": [0xbc],
  ".": [0xbe],
  "/": [0xbf],
  "`": [0xc0],
  "[": [0xdb],
  "\\": [0xdc],
  "]": [0xdd],
  "'": [0xde],
};

/** macOS virtual key codes, which name positions on a US keyboard. */
const MAC_COMMAND = [55, 54];
const MAC_OPTION = [58, 61];
const MAC_CONTROL = [59, 62];
const MAC_KEYS: Record<string, Key> = {
  command: MAC_COMMAND,
  cmd: MAC_COMMAND,
  commandorcontrol: MAC_COMMAND,
  cmdorctrl: MAC_COMMAND,
  super: MAC_COMMAND,
  meta: MAC_COMMAND,
  control: MAC_CONTROL,
  ctrl: MAC_CONTROL,
  alt: MAC_OPTION,
  option: MAC_OPTION,
  altgr: [61],
  shift: [56, 60],
  space: [49],
  tab: [48],
  backspace: [51],
  delete: [117],
  insert: [114],
  return: [36],
  enter: [36, 76],
  escape: [53],
  esc: [53],
  left: [123],
  right: [124],
  down: [125],
  up: [126],
  home: [115],
  end: [119],
  pageup: [116],
  pagedown: [121],
  plus: [24],
};
const MAC_CHARACTERS: Record<string, number> = Object.fromEntries(
  [..."asdfhgzxcv", "", ..."bqweryt123465=97-80]ou[ip", "", ..."lj'k;\\,/nm."].flatMap(
    (character, code) => (character ? [[character, code]] : []),
  ),
);
MAC_CHARACTERS["`"] = 50;
const MAC_FUNCTION_KEYS = [
  122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111, 105, 107, 113, 106, 64, 79, 80, 90,
];

function keyCodes(name: string, platform: NodeJS.Platform): Key | undefined {
  const lower = name.toLowerCase();
  const fKey = /^f(\d+)$/.exec(lower);
  if (platform === "win32") {
    if (fKey) return [0x6f + Number(fKey[1])];
    if (/^[a-z0-9]$/.test(lower)) return [lower.toUpperCase().charCodeAt(0)];
    return WINDOWS_KEYS[lower];
  }
  if (platform !== "darwin") return undefined;
  const code = fKey ? MAC_FUNCTION_KEYS[Number(fKey[1]) - 1] : MAC_CHARACTERS[lower];
  return code === undefined ? MAC_KEYS[lower] : [code];
}

/** The keys of an Electron accelerator, or null when any of them cannot be asked about. */
export function acceleratorKeys(accelerator: string, platform: NodeJS.Platform): Key[] | null {
  const keys = accelerator.split("+").map((name) => keyCodes(name, platform));
  return keys.every((key) => key !== undefined) ? keys : null;
}

/**
 * Tells a tap of the shortcut from a hold. A global shortcut only reports the press, so from then
 * until release the shortcut's own keys are asked about, and no other key ever is.
 */
export function createTalkKey(options: {
  platform: NodeJS.Platform;
  /** Whether a key is down. Undefined where that cannot be told. */
  isDown: ((code: number) => boolean) | undefined;
  /** The keys are up again; `send` when they were held long enough to have been talking. */
  onRelease: (send: boolean) => void;
  now?: () => number;
}) {
  const { platform, isDown, onRelease } = options;
  const now = options.now ?? Date.now;
  let timer: NodeJS.Timeout | undefined;
  let stuck: Key[] | null = null;
  let sentAt = Number.NEGATIVE_INFINITY;

  const down = (key: Key) => key.some((code) => isDown?.(code));

  function end(send: boolean) {
    if (!timer) return;
    clearInterval(timer);
    timer = undefined;
    if (send) sentAt = now();
    onRelease(send);
  }

  function watch(keys: Key[]) {
    const since = now();
    timer = setInterval(() => {
      const held = now() - since;
      try {
        // Letting go is letting go of all of them: nothing runs while a modifier is still down.
        if (!keys.some(down)) return end(held >= TALK_HOLD_MS);
      } catch {
        return end(false);
      }
      if (held < TALK_MAX_MS) return;
      stuck = keys;
      end(false);
    }, POLL_MS);
  }

  return {
    supported: isDown !== undefined,
    holding: () => timer !== undefined,
    /** The shortcut fired. False for a key repeat, which must leave the box as it is. */
    press(accelerator: string): boolean {
      if (!isDown) return true;
      if (timer || now() - sentAt < TALK_REPEAT_MS) return false;
      try {
        if (stuck?.every(down)) return false;
        stuck = null;
        // Keys that already read as up were tapped, or cannot be read: there is nothing to watch.
        const keys = acceleratorKeys(accelerator, platform)?.filter(down);
        if (keys?.length) watch(keys);
      } catch {
        // The box opens as it does without a talk key.
      }
      return true;
    },
    /** The shortcut is going away: nothing said is sent. */
    cancel: () => end(false),
  };
}
