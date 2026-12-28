/**
 * Turns a plain request such as "open Chrome and open a new tab" into steps, with no model call.
 * Being wrong is worse than being slow, so a request routes only when every part of it is plainly
 * one of these commands; anything else returns null and goes to the model. The rules are English
 * on purpose: another language matches nothing here and is understood by the model instead.
 *
 * Adapted from an MIT-licensed command router; see NOTICE.
 */

type ScreenKeyModifier = "cmd" | "shift" | "option" | "ctrl";

export type ScreenCommandStep =
  /** An app by the name it is installed under; the computer resolves it, never a path. */
  | { kind: "open"; app: string }
  /** `currentTab` goes there in the tab in use; without it the page gets a tab of its own. */
  | { kind: "url"; url: string; browser?: string; currentTab?: boolean }
  | {
      kind: "key";
      key: string;
      modifiers?: ScreenKeyModifier[];
      times?: number;
      /** A tab command: "open" opens a browser when none is, "only" says there is none. */
      inBrowser?: "open" | "only";
    }
  | { kind: "type"; text: string }
  | { kind: "scroll"; direction: "up" | "down" | "left" | "right"; amount: number }
  | { kind: "window"; action: "close" | "minimize" };

interface ScreenCommand {
  steps: ScreenCommandStep[];
  /** A step could send, delete or quit something, so the person confirms it first. */
  confirm: boolean;
}

type Routed = { steps: ScreenCommandStep[]; confirm?: boolean };

const MAX_COMMAND_CHARS = 500;
const MAX_STEPS = 8;
const DEFAULT_SCROLL = 3;
const MAX_REPEAT = 10;

const PREFIX =
  /^(?:(?:please|pls|ok(?:ay)?|now|just|can you|could you|would you|will you|um+|uh+|hey|hi|mercury|so|well|al ?right|go ahead and|(?:i want|i need|i'd like) you to)[,.]?\s+)+/i;
const SUFFIX = /(?:[,]?\s+(?:please|for me|right now|now|thanks|thank you))+$/i;
const TRAILING = /[\s.!?,;]+$/;
const THEN = /\s*(?:,?\s*\b(?:and\s+then|then|after\s+that)\b|;)\s*/i;
const AND = /(\s*,?\s+and\s+|\s*,\s+)/i;

const NUMBERS: Record<string, number> = {
  once: 1,
  twice: 2,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

const BROWSERS: Record<string, string> = {
  chrome: "Google Chrome",
  "google chrome": "Google Chrome",
  safari: "Safari",
  firefox: "Firefox",
  edge: "Microsoft Edge",
  "microsoft edge": "Microsoft Edge",
  brave: "Brave",
  arc: "Arc",
};
const BROWSER_NAME = "google\\s+chrome|chrome|safari|firefox|microsoft\\s+edge|edge|brave|arc";

/** Websites people name as if they were apps. */
const SITES: Record<string, string> = {
  youtube: "https://www.youtube.com/",
  gmail: "https://mail.google.com/",
  google: "https://www.google.com/",
  wikipedia: "https://www.wikipedia.org/",
  github: "https://github.com/",
  linkedin: "https://www.linkedin.com/",
  twitter: "https://x.com/",
  netflix: "https://www.netflix.com/",
  instagram: "https://www.instagram.com/",
  facebook: "https://www.facebook.com/",
  reddit: "https://www.reddit.com/",
  amazon: "https://www.amazon.com/",
  "google drive": "https://drive.google.com/",
  "google docs": "https://docs.google.com/",
  "google sheets": "https://sheets.google.com/",
  "google calendar": "https://calendar.google.com/",
  "google maps": "https://maps.google.com/",
  "hacker news": "https://news.ycombinator.com/",
  "stack overflow": "https://stackoverflow.com/",
};

/** Endings that are also file types (.md, .py, .sh, .zip) are left out: they name files here. */
const WEB_ADDRESS =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|org|net|edu|gov|io|ai|dev|app|co|me|tv|info|uk|us|ca|de|fr|es|it|nl|eu|in|au|jp|br|ch|se|no|dk|fi|be|at|ie|nz|kr|mx|za)(?:\/[^\s"'<>\\]*)?$/i;

const OPEN = /^(open\s+up|open|launch|start\s+up|start|switch\s+to|bring\s+up)\s+(.+)$/i;
const VISIT = /^(?:go\s+to|go\s+on|take\s+me\s+to|visit|navigate\s+to|browse\s+to)\s+(.+)$/i;
const IN_BROWSER = new RegExp(
  `^(.+?),?\\s+(?:in|on|using|with)\\s+(?:a\\s+|the\\s+)?(${BROWSER_NAME})(?:\\s+browser)?$`,
  "i",
);
const NEW_PLACE = /^(.+?),?\s+in\s+(?:a\s+|another\s+)?new\s+(?:browser\s+)?(?:tab|window)$/i;
const APP_NAME = /^[\p{L}\p{N}][\p{L}\p{N} .&'’+()-]{0,59}$/u;
/** Words that mean the rest is not an app's name: "open my last file", "open a chat with Sam". */
const NOT_AN_APP = new Set(
  (
    "a an my this that these those it them new another tab tabs file files document page link " +
    "account conversation message next previous last first and or then with in on from for to of " +
    "about line section dialog sidebar all every same other his her their our your"
  ).split(" "),
);

const TYPE = /^(?:type\s+in|type\s+out|type)\s+([\s\S]+)$/i;
const QUOTED = /^["“]([\s\S]+)["”]$/;
/** Asks for writing, or for something only the person knows, rather than dictating the words. */
const COMPOSE =
  /^(?:an?|the|my|your|his|her|their|our|some|something|anything|whatever|this|that|it|these|those)\b|\babout\b/i;
const TYPE_TARGET =
  /\s(?:into|in|on|to|under|below|after|before|next\s+to)\s+(?:the|an?|this|my|that)\s/i;

const PRESS =
  /^(?:press|hit|tap)\s+(?:the\s+)?(.+?)(?:\s+(?:key|keys))?(?:\s+(once|twice|(?:\w+)\s+times))?$/i;
const MODIFIERS: Record<string, ScreenKeyModifier> = {
  command: "cmd",
  cmd: "cmd",
  control: "ctrl",
  ctrl: "ctrl",
  option: "option",
  alt: "option",
  shift: "shift",
};
const KEYS: Record<string, string> = {
  enter: "return",
  return: "return",
  escape: "escape",
  esc: "escape",
  tab: "tab",
  space: "space",
  spacebar: "space",
  "space bar": "space",
  backspace: "backspace",
  delete: "delete",
  up: "up",
  down: "down",
  left: "left",
  right: "right",
  "up arrow": "up",
  "down arrow": "down",
  "left arrow": "left",
  "right arrow": "right",
  home: "home",
  end: "end",
  "page up": "pageup",
  "page down": "pagedown",
};
/** Keys that only move around. Any other bare key, or an unlisted combination, is confirmed. */
const QUIET_KEYS = new Set(
  "escape tab space up down left right home end pageup pagedown".split(" "),
);

const ASK_FOR = "(?:(?:open(?:\\s+up)?|make|create|give)(?:\\s+me)?\\s+)";
/** Commands for a browser's tabs: what may open a browser, and what needs one already open. */
const TAB_SHORTCUTS: [phrase: string, key: string, inBrowser: "open" | "only"][] = [
  [`${ASK_FOR}?(?:a\\s+|another\\s+)?new\\s+(?:browser\\s+)?tab`, "mod+t", "open"],
  [`${ASK_FOR}(?:a|another)\\s+(?:browser\\s+)?tab`, "mod+t", "open"],
  ["close\\s+(?:the\\s+|this\\s+|that\\s+)?(?:current\\s+|browser\\s+)?tab", "mod+w", "only"],
  [
    "(?:re-?open|restore)\\s+(?:the\\s+|my\\s+)?(?:last\\s+)?(?:closed\\s+)?tab|undo\\s+close\\s+tab",
    "mod+shift+t",
    "only",
  ],
  ["(?:(?:go|switch)\\s+to\\s+(?:the\\s+)?)?next\\s+tab", "ctrl+tab", "only"],
  ["(?:(?:go|switch)\\s+to\\s+(?:the\\s+)?)?previous\\s+tab", "ctrl+shift+tab", "only"],
  ["(?:reload|refresh)(?:\\s+(?:the|this)\\s+(?:page|tab))?", "mod+r", "only"],
];
/** "A new Chrome tab" names the browser between the words for the tab. */
const NAMED_TAB = new RegExp(`^(.*\\bnew\\s+)(${BROWSER_NAME})(?:\\s+browser)?\\s+tab(.*)$`, "i");

const SCROLL = /^scroll(?:\s+the\s+(?:page|window))?\s+(up|down|left|right)(?:\s+(.+))?$/i;
const SCROLL_END =
  /^(?:scroll|go|jump)\s+(?:all\s+the\s+way\s+)?to\s+the\s+(?:very\s+)?(top|bottom)(?:\s+of\s+the\s+page)?$/i;

const IT = "(?:\\s+(?:it|that|this|them|the\\s+(?:text|selection)))?";
type Combo = { key: string; modifiers: ScreenKeyModifier[] };
/** `mod` is Command on a Mac and Control elsewhere. */
const SHORTCUTS: { phrase: RegExp; mac: string; other: string; inBrowser?: "open" | "only" }[] = [
  ...(
    [
      ["select\\s+(?:all|everything)", "mod+a"],
      [`copy${IT}`, "mod+c"],
      [`cut${IT}`, "mod+x"],
      [`paste${IT}(?:\\s+here)?`, "mod+v"],
      [`undo${IT}`, "mod+z"],
      [`redo${IT}`, "mod+shift+z", "ctrl+y"],
      ["save(?:\\s+(?:it|this|(?:the|this)\\s+(?:file|document)|(?:my\\s+)?changes))?", "mod+s"],
      ["(?:open\\s+(?:up\\s+)?)?(?:a\\s+|another\\s+)?new\\s+window", "mod+n"],
      ["zoom\\s+in", "mod+="],
      ["zoom\\s+out", "mod+-"],
      ["go\\s+back(?:\\s+(?:a|one)\\s+page)?", "cmd+[", "option+left"],
      ["go\\s+forward(?:\\s+(?:a|one)\\s+page)?", "cmd+]", "option+right"],
    ] satisfies [string, string, string?][]
  ).map(([phrase, mac, other]) => ({ phrase, mac, other: other ?? mac })),
  ...TAB_SHORTCUTS.map(([phrase, key, inBrowser]) => ({
    phrase,
    mac: key,
    other: key,
    inBrowser,
  })),
].map((shortcut) => ({
  ...shortcut,
  phrase: new RegExp(`^(?:${shortcut.phrase})$`, "i"),
  mac: shortcut.mac.replace("mod", "cmd"),
  other: shortcut.other.replace("mod", "ctrl"),
}));

function combo(text: string): Combo {
  const parts = text.split("+");
  return { key: parts.at(-1)!, modifiers: parts.slice(0, -1) as ScreenKeyModifier[] };
}

function keyStep({ key, modifiers }: Combo, times = 1): ScreenCommandStep {
  return {
    kind: "key",
    key,
    ...(modifiers.length ? { modifiers } : {}),
    ...(times > 1 ? { times } : {}),
  };
}

function sameCombo(a: Combo, b: Combo) {
  return (
    a.key === b.key &&
    a.modifiers.length === b.modifiers.length &&
    a.modifiers.every((modifier) => b.modifiers.includes(modifier))
  );
}

/** Whether a key press the person or a model named should be confirmed before it is sent. */
export function screenKeyNeedsConfirm(
  key: string,
  modifiers: readonly ScreenKeyModifier[] = [],
): boolean {
  const pressed = { key: key.toLowerCase(), modifiers: [...modifiers] };
  if (!modifiers.length) return !QUIET_KEYS.has(pressed.key) && !/^[a-z0-9]$/.test(pressed.key);
  return !SHORTCUTS.some(
    (shortcut) =>
      sameCombo(combo(shortcut.mac), pressed) || sameCombo(combo(shortcut.other), pressed),
  );
}

/** A web address a person typed or a model chose, as https, or null when it is anything else. */
export function screenWebAddress(value: string): string | null {
  const text = value.trim();
  if (text.length > 2_000) return null;
  const explicit = /^https?:\/\//i.test(text);
  if (!explicit && !WEB_ADDRESS.test(text)) return null;
  if (!URL.canParse(explicit ? text : `https://${text}`)) return null;
  const url = new URL(explicit ? text : `https://${text}`);
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  // An address with a sign-in inside it can hide where it leads.
  return url.username || url.password ? null : url.href;
}

function squash(text: string) {
  return text.trim().replaceAll(/\s+/g, " ");
}

function clean(text: string) {
  return squash(squash(text).replace(PREFIX, "").replace(TRAILING, "").replace(SUFFIX, ""));
}

/** What `clean` takes off the end, which text being typed may need back. */
function ending(text: string) {
  const whole = squash(text).replace(PREFIX, "");
  return whole.slice(whole.indexOf(clean(text)) + clean(text).length);
}

function scroll(text: string, mac: boolean): Routed | null {
  const end = SCROLL_END.exec(text)?.[1]?.toLowerCase();
  if (end)
    return {
      steps: [
        keyStep(
          combo(
            mac
              ? end === "top"
                ? "cmd+up"
                : "cmd+down"
              : end === "top"
                ? "ctrl+home"
                : "ctrl+end",
          ),
        ),
      ],
    };
  const match = SCROLL.exec(text);
  if (!match) return null;
  const amount = scrollAmount(match[2]);
  if (amount === null) return null;
  const direction = match[1]!.toLowerCase() as "up" | "down" | "left" | "right";
  return { steps: [{ kind: "scroll", direction, amount }] };
}

function scrollAmount(text: string | undefined): number | null {
  if (!text) return DEFAULT_SCROLL;
  const said = text.toLowerCase();
  if (/^(?:some\s+)?more$|^again$/.test(said)) return DEFAULT_SCROLL;
  if (/^(?:a\s+)?(?:lot|bunch)$/.test(said)) return 10;
  if (/^(?:a\s+)?(?:bit|little(?:\s+bit)?)$|^slightly$/.test(said)) return 1;
  const count = /^(?:by\s+)?(\w+)(?:\s+(?:times|lines|steps))?$/.exec(said)?.[1];
  const amount = count === undefined ? undefined : number(count);
  return amount ? Math.min(amount, 20) : null;
}

function number(word: string): number | undefined {
  return /^\d{1,2}$/.test(word) ? Number(word) : NUMBERS[word];
}

/** Typed word for word: "?" and "!" belong to the text, one closing "." or "," to the sentence. */
function type(text: string, ended: string): Routed | null {
  const body = TYPE.exec(text)?.[1]?.trim();
  if (!body) return null;
  const quoted = QUOTED.exec(body)?.[1];
  if (quoted) return { steps: [{ kind: "type", text: quoted }] };
  // "Type see you now": whether the last words are to be typed is for the model to tell.
  if (/\w/.test(ended)) return null;
  if (COMPOSE.test(body) || TYPE_TARGET.test(` ${body} `)) return null;
  const kept = ended.trim();
  return { steps: [{ kind: "type", text: /^[.,;]?$/.test(kept) ? body : body + kept }] };
}

function press(text: string): Routed | null {
  const match = PRESS.exec(text);
  if (!match) return null;
  const said = match[1]!.toLowerCase();
  const words = said.split(/\s*\+\s*|\s+(?:and\s+|plus\s+)?/).filter(Boolean);
  const modifiers: ScreenKeyModifier[] = [];
  while (words[0] !== undefined && MODIFIERS[words[0]]) {
    const modifier = MODIFIERS[words.shift()!]!;
    if (!modifiers.includes(modifier)) modifiers.push(modifier);
  }
  const rest = words.join(" ");
  const key = KEYS[rest] ?? (/^(?:[a-z0-9]|f(?:[1-9]|1[0-2]))$/.test(rest) ? rest : undefined);
  if (!key) return null;
  const count = match[2]?.toLowerCase().replace(/\s+times$/, "");
  const times = count ? number(count) : 1;
  if (!times || times > MAX_REPEAT) return null;
  return {
    steps: [keyStep({ key, modifiers }, times)],
    confirm: screenKeyNeedsConfirm(key, modifiers),
  };
}

function browserNamed(name: string): string | undefined {
  return BROWSERS[squash(name).toLowerCase()];
}

function site(name: string): string | null {
  const said = name
    .toLowerCase()
    .replace(/^(?:my|the)\s+/, "")
    .replace(/\s+(?:website|web\s*site|site|home\s*page)$/, "");
  return SITES[said] ?? screenWebAddress(name);
}

function open(text: string): Routed | null {
  const match = OPEN.exec(text);
  const visit = VISIT.exec(text)?.[1];
  let target = (match?.[2] ?? visit)?.replace(/^(?:the\s+)/i, "").trim();
  if (!target) return null;
  const newPlace = NEW_PLACE.exec(target)?.[1];
  target = newPlace ?? target;
  const page = (url: string, browser?: string): Routed => ({
    steps: [
      {
        kind: "url",
        url,
        ...(browser ? { browser } : {}),
        ...(newPlace ? {} : { currentTab: true }),
      },
    ],
  });
  const verb = squash(match?.[1] ?? "").toLowerCase();
  const inBrowser = IN_BROWSER.exec(target);
  if (inBrowser && !verb.startsWith("switch")) {
    const url = site(inBrowser[1]!);
    return url ? page(url, browserNamed(inBrowser[2]!)!) : null;
  }
  const url = verb.startsWith("switch") ? null : site(target);
  if (url) return page(url);
  // Only a page can be asked for in a new tab.
  if (!match || newPlace) return null;
  const name = target.replace(/\s+(?:app|application|program)$/i, "");
  const browser = browserNamed(name.replace(/\s+browser$/i, ""));
  if (browser) return { steps: [{ kind: "open", app: browser }] };
  // "Start music" may ask to play some, and "start the timer" is not an app.
  if (verb.startsWith("start")) return null;
  // "readme.md" is a file.
  if (/\.\w{1,5}$/.test(name)) return null;
  if (name.toLowerCase() === "file explorer") return { steps: [{ kind: "open", app: name }] };
  const words = name.toLowerCase().split(" ");
  if (words.length > 5 || !APP_NAME.test(name) || words.some((word) => NOT_AN_APP.has(word)))
    return null;
  return { steps: [{ kind: "open", app: name }] };
}

function shortcutStep(found: (typeof SHORTCUTS)[number], mac: boolean): ScreenCommandStep {
  const step = keyStep(combo(mac ? found.mac : found.other));
  return found.inBrowser && step.kind === "key" ? { ...step, inBrowser: found.inBrowser } : step;
}

function shortcut(text: string, mac: boolean): Routed | null {
  const named = NAMED_TAB.exec(text);
  if (named) return shortcut(`${named[1]}tab${named[3]} in ${named[2]}`, mac);
  if (/^close\s+(?:the\s+|this\s+)?(?:current\s+)?window$/i.test(text))
    return { steps: [{ kind: "window", action: "close" }] };
  if (/^minimi[sz]e(?:\s+(?:it|(?:the|this)\s+window))?$/i.test(text))
    return { steps: [{ kind: "window", action: "minimize" }] };
  const found = SHORTCUTS.find((entry) => entry.phrase.test(text));
  if (found) return { steps: [shortcutStep(found, mac)] };
  // "Open a new tab in Chrome" is two steps said as one.
  const inBrowser = IN_BROWSER.exec(text);
  const inner = inBrowser && SHORTCUTS.find((entry) => entry.phrase.test(inBrowser[1]!));
  return inner
    ? {
        steps: [{ kind: "open", app: browserNamed(inBrowser[2]!)! }, shortcutStep(inner, mac)],
      }
    : null;
}

function one(said: string, mac: boolean): Routed | null {
  const text = clean(said);
  return (
    type(text, ending(said)) ??
    scroll(text, mac) ??
    shortcut(text, mac) ??
    press(text) ??
    open(text)
  );
}

/** Every part must route on its own. Text being typed keeps its "and" unless a key press follows. */
function parts(text: string, ended: string, mac: boolean): Routed[] | null {
  const pieces = text.split(THEN).flatMap((clause) => {
    const [first, ...rest] = clause.split(AND);
    const joined = [first!];
    // The split keeps its separators, so text that is typed keeps the words it was given.
    for (let index = 0; index < rest.length; index += 2) {
      const [separator, piece] = [rest[index]!, rest[index + 1]!];
      if (TYPE.test(joined.at(-1)!) && !/^(?:press|hit)\s/i.test(piece))
        joined[joined.length - 1] += `${separator}${piece}`;
      else joined.push(piece);
    }
    return joined;
  });
  if (pieces.length < 2) return null;
  if (TYPE.test(clean(pieces.at(-1)!))) pieces[pieces.length - 1] += ended;
  const routed: Routed[] = [];
  for (const piece of pieces) {
    const result = one(piece, mac);
    if (!result) return null;
    routed.push(result);
  }
  return routed;
}

function isNewTab(step: ScreenCommandStep | undefined, mac: boolean) {
  return (
    step?.kind === "key" &&
    sameCombo({ key: step.key, modifiers: step.modifiers ?? [] }, combo(mac ? "cmd+t" : "ctrl+t"))
  );
}

/** "Open Chrome, open a new tab and go to example.com" is one page opened in Chrome. */
function joinPages(steps: ScreenCommandStep[], mac: boolean): ScreenCommandStep[] {
  const joined: ScreenCommandStep[] = [];
  /** The app an earlier step named, if it is not a browser: its own tabs are meant. */
  let other = false;
  for (let step of steps) {
    if (step.kind === "open") other = !Object.values(BROWSERS).includes(step.app);
    else if (step.kind === "url") other = false;
    else if (other && step.kind === "key" && step.inBrowser) {
      const { inBrowser: _, ...plain } = step;
      step = plain;
    }
    if (step.kind === "url") {
      if (isNewTab(joined.at(-1), mac)) {
        joined.pop();
        const { currentTab: _, ...fresh } = step;
        step = fresh;
      }
      const before = joined.at(-1);
      if (
        before?.kind === "open" &&
        !step.browser &&
        Object.values(BROWSERS).includes(before.app)
      ) {
        joined.pop();
        joined.push({ ...step, browser: before.app });
        continue;
      }
    }
    joined.push(step);
  }
  return joined;
}

/** The steps a request plainly names, or null when a model should read it. */
export function matchScreenCommand(
  request: string,
  platform: "darwin" | "win32",
): ScreenCommand | null {
  // A line break is pasted or dictated text, never a command.
  if (request.length > MAX_COMMAND_CHARS || /[\r\n]/.test(request.trim())) return null;
  const mac = platform === "darwin";
  const text = clean(request);
  if (!text) return null;
  const single = () => {
    const routed = one(request, mac);
    return routed && [routed];
  };
  const whole = parts(text, ending(request), mac) ?? single();
  if (!whole) return null;
  const steps = joinPages(
    whole.flatMap((routed) => routed.steps),
    mac,
  );
  if (steps.length > MAX_STEPS) return null;
  return { steps, confirm: whole.some((routed) => routed.confirm) };
}

/** Where one spoken instruction can end and the next begin. */
const NEXT = /\s*(?:,?\s*\b(?:and\s+then|then|after\s+that)\b|;)\s*|\s*,?\s+and\s+|[,.!]\s+/gi;

/**
 * The part of a longer request that plainly opens something, so it can start at once while a
 * model reads the rest: "open YouTube" of "open YouTube and click the first video".
 */
export function leadingScreenCommand(
  request: string,
  platform: "darwin" | "win32",
): { steps: ScreenCommandStep[]; said: string; rest: string } | null {
  if (request.length > MAX_COMMAND_CHARS || /[\r\n]/.test(request.trim())) return null;
  for (const match of [...request.matchAll(NEXT)].reverse()) {
    const said = request.slice(0, match.index);
    const rest = request.slice(match.index + match[0].length).trim();
    if (!rest) continue;
    const command = matchScreenCommand(said, platform);
    if (!command || command.confirm) continue;
    const opens = ({ kind }: ScreenCommandStep) => kind === "open" || kind === "url";
    if (
      command.steps.every((step) => opens(step) || step.kind === "key") &&
      opens(command.steps[0]!)
    )
      return { steps: command.steps, said, rest };
  }
  return null;
}

/** A request without what is only said around it: "please", "um", a full stop. */
export const cleanScreenRequest = clean;

/** Puts pages into the browser opened for them. */
export function joinScreenPages(steps: ScreenCommandStep[], platform: "darwin" | "win32") {
  return joinPages(steps, platform === "darwin");
}

/** A request cut where one instruction may end, each piece with the words that joined it on. */
export function splitScreenRequest(request: string): { before: string; text: string }[] | null {
  if (request.length > MAX_COMMAND_CHARS || /[\r\n]/.test(request.trim())) return null;
  const pieces: { before: string; text: string }[] = [];
  let from = 0;
  let before = "";
  for (const match of request.matchAll(NEXT)) {
    if (match.index > from) pieces.push({ before, text: request.slice(from, match.index) });
    before = match[0];
    from = match.index + match[0].length;
  }
  if (from < request.length) pieces.push({ before, text: request.slice(from) });
  return pieces;
}

/** What is left of a finished request once its opening words were already acted on, if they are. */
export function afterLeadingCommand(request: string, said: string): string | null {
  const words = said.match(/[\p{L}\p{N}]+/gu) ?? [];
  let at = 0;
  for (const word of words) {
    const next = /[\p{L}\p{N}]+/gu;
    next.lastIndex = at;
    const found = next.exec(request);
    if (found?.[0].toLowerCase() !== word.toLowerCase()) return null;
    at = next.lastIndex;
  }
  return request
    .slice(at)
    .replace(/^[\s,.;!]*(?:(?:and\s+then|and|then|after\s+that)\b[\s,]*)?/i, "")
    .trim();
}

/** Whether a request names a well-known site in words, "on YouTube", whose own host this is. */
export function namesKnownSite(asked: string, host: string): boolean {
  return Object.entries(SITES).some(
    ([name, url]) => new URL(url).hostname === host && new RegExp(`\\b${name}\\b`, "i").test(asked),
  );
}
