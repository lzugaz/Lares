import type { ScreenCommandStep } from "./screen-command.js";
import {
  cleanScreenRequest,
  joinScreenPages,
  matchScreenCommand,
  splitScreenRequest,
} from "./screen-command.js";

/**
 * One part of a request that needs no model to understand. What to click is found in the window
 * by the very words the person used; when that finds nothing certain, a model takes over.
 */
export type ScreenRequestPart =
  | { kind: "steps"; steps: ScreenCommandStep[]; confirm: boolean }
  /** The element that carries exactly this label. */
  | { kind: "click"; label: string }
  /** One of a page's videos or links in the order they come; -1 is the last. */
  | { kind: "pick"; what: "video" | "link"; index: number }
  /** Command lines for the terminal of the app in front. */
  | { kind: "terminal"; commands: string[] };

const SEARCH_SITES: Record<string, (words: string) => string> = {
  youtube: (words) => `https://www.youtube.com/results?search_query=${words}`,
  google: (words) => `https://www.google.com/search?q=${words}`,
  amazon: (words) => `https://www.amazon.com/s?k=${words}`,
  wikipedia: (words) => `https://en.wikipedia.org/w/index.php?search=${words}`,
  github: (words) => `https://github.com/search?q=${words}`,
  reddit: (words) => `https://www.reddit.com/search/?q=${words}`,
  "google maps": (words) => `https://www.google.com/maps/search/${words}`,
};
const SITE = Object.keys(SEARCH_SITES)
  .sort((a, b) => b.length - a.length)
  .join("|");
const SITE_FIRST = new RegExp(
  `^(?:search|look\\s+on)\\s+(?:on\\s+)?(${SITE})\\s+for\\s+(.+)$`,
  "i",
);
const SITE_LAST = new RegExp(
  `^(?:search(?:\\s+for)?|look\\s+up|look\\s+for|find|google)\\s+(.+?)\\s+(?:on|in)\\s+(${SITE})$`,
  "i",
);
const SEARCH =
  /^(?:search(?:\s+(?:the\s+web|the\s+internet|online))?\s+for|google|look\s+up)\s+(.+)$/i;
const PLAY = /^(?:play|watch|put\s+on)\s+(.+?)\s+on\s+youtube$/i;
/** Words that stand for something only a model can work out from the conversation or the screen. */
const POINTS_AT =
  /^(?:it|this|that|them|these|those|one|there|here|something|anything|my|his|her|their|our|your)\b/i;

const ORDINALS: Record<string, number> = {
  first: 0,
  "1st": 0,
  second: 1,
  "2nd": 1,
  third: 2,
  "3rd": 2,
  fourth: 3,
  "4th": 3,
  fifth: 4,
  "5th": 4,
  last: -1,
};
const PICK = new RegExp(
  `^(?:click(?:\\s+on)?|play|open(?:\\s+up)?|select|watch|choose|pick|tap|press)\\s+(?:the\\s+)?(${Object.keys(ORDINALS).join("|")})\\s+(?:youtube\\s+)?(video|link|result|search\\s+result)(?:\\s+(?:on|in)\\s+(?:the\\s+)?(?:page|list|results|youtube|screen))?$`,
  "i",
);
const CLICK =
  /^(?:click(?:\s+on)?|tap(?:\s+on)?|select|choose)\s+(?:the\s+)?(.+?)(?:\s+(?:button|link|tab|icon|menu|option|checkbox))?$/i;
const MAX_LABEL = 60;
const MAX_PIECES = 8;

const RUN =
  /^(?:run|execute|type\s+and\s+run)\s+(?:(?:these|this|the|the\s+following|following)\s+)?(?:commands?\s*:?\s+)?(.+?)(?:\s+in\s+(?:the|a|my)\s+(?:new\s+)?terminal)?$/i;
/** Programs people run by name. Anything else after "run" may be an app, a macro or a task. */
const PROGRAMS =
  /^(?:npm|npx|pnpm|yarn|bun|node|deno|git|gh|python3?|py|pip3?|uv|cargo|go|dotnet|java|mvn|gradle|make|cmake|docker|kubectl|terraform|cd|ls|dir|pwd|echo|cat|mkdir|code|ollama|claude|winget|brew|curl|ping|ipconfig|whoami)(?=\s|$)/i;

function searchPage(site: string, words: string): ScreenRequestPart | null {
  if (POINTS_AT.test(words)) return null;
  const url = SEARCH_SITES[site.toLowerCase()]!(encodeURIComponent(words));
  return { kind: "steps", steps: [{ kind: "url", url, currentTab: true }], confirm: false };
}

function terminal(said: string): ScreenRequestPart | null {
  const lines = said
    .split(/\s*(?:,?\s*\b(?:and\s+then|then|and)\b|,|;)\s*/i)
    .filter(Boolean)
    // Speech writes names of programs like any other word, "NPM install".
    .map((line) => line.replace(/^\S+/, (program) => program.toLowerCase()));
  return lines.length && lines.every((line) => PROGRAMS.test(line))
    ? { kind: "terminal", commands: lines }
    : null;
}

/** One part, or two where it names a video to play: the search for it, and the first result. */
function parse(
  said: string,
  site: string | undefined,
  platform: "darwin" | "win32",
): ScreenRequestPart[] | null {
  const text = cleanScreenRequest(said);
  if (!text) return null;
  const picked = PICK.exec(text);
  if (picked)
    return [
      {
        kind: "pick",
        index: ORDINALS[picked[1]!.toLowerCase()]!,
        what: /video/i.test(picked[2]!) ? "video" : "link",
      },
    ];
  const command = matchScreenCommand(said, platform);
  if (command) return [{ kind: "steps", ...command }];
  const played = PLAY.exec(text);
  if (played) {
    const page = searchPage("youtube", played[1]!);
    return page && [page, { kind: "pick", index: 0, what: "video" }];
  }
  const first = SITE_FIRST.exec(text);
  const last = first ? null : SITE_LAST.exec(text);
  const plain = first || last ? null : SEARCH.exec(text);
  const page = first
    ? searchPage(first[1]!, first[2]!)
    : last
      ? searchPage(last[2]!, last[1]!)
      : plain
        ? searchPage(site ?? "google", plain[1]!)
        : null;
  if (page) return [page];
  const run = RUN.exec(text);
  if (run) {
    const commands = terminal(run[1]!);
    return commands && [commands];
  }
  const label = CLICK.exec(text)?.[1];
  if (label && label.length <= MAX_LABEL && !POINTS_AT.test(label))
    return [{ kind: "click", label }];
  return null;
}

/** The site whose page these steps leave open, for "open YouTube and search for cats". */
function siteOf(part: ScreenRequestPart | undefined): string | undefined {
  const last = part?.kind === "steps" ? part.steps.at(-1) : undefined;
  if (last?.kind !== "url") return undefined;
  const { hostname } = new URL(last.url);
  return Object.keys(SEARCH_SITES).find(
    (name) => new URL(SEARCH_SITES[name]!("x")).hostname === hostname,
  );
}

/** Adds what comes next, keeping steps that follow each other in one run. */
function append(
  parts: ScreenRequestPart[],
  found: ScreenRequestPart[],
  platform: "darwin" | "win32",
): ScreenRequestPart[] {
  const before = parts.at(-1);
  const [next, ...others] = found;
  if (before?.kind !== "steps" || next?.kind !== "steps") return [...parts, ...found];
  const site = siteOf(before);
  const searching = next.steps[0];
  // Searching a site just opened replaces its front page.
  const steps =
    site && searching?.kind === "url" && siteOf(next) === site
      ? [
          ...before.steps.slice(0, -1),
          { ...before.steps.at(-1)!, ...searching } as ScreenCommandStep,
          ...next.steps.slice(1),
        ]
      : [...before.steps, ...next.steps];
  return [
    ...parts.slice(0, -1),
    {
      kind: "steps",
      steps: joinScreenPages(steps, platform),
      confirm: before.confirm || next.confirm,
    },
    ...others,
  ];
}

/**
 * Every part of a request, when all of it is plain, so it can be done at once without a model.
 * Null leaves the whole request to a model.
 */
export function matchScreenRequest(
  request: string,
  platform: "darwin" | "win32",
): ScreenRequestPart[] | null {
  const pieces = splitScreenRequest(request);
  if (!pieces?.length || pieces.length > MAX_PIECES) return null;
  const from = (start: number, parts: ScreenRequestPart[]): ScreenRequestPart[] | null => {
    if (start === pieces.length) return parts;
    const ends = Array.from({ length: pieces.length - start }, (_, index) => start + index + 1);
    // Commands belong together; anything else ends as early as it can. A label may hold an "and".
    if (RUN.test(cleanScreenRequest(pieces[start]!.text))) ends.reverse();
    for (const end of ends) {
      const text = pieces
        .slice(start, end)
        .map((piece, index) => (index ? piece.before + piece.text : piece.text))
        .join("");
      const found = parse(text, siteOf(parts.at(-1)), platform);
      const rest = found && from(end, append(parts, found, platform));
      if (rest) return rest;
    }
    return null;
  };
  return from(0, []);
}
