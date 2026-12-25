/** One row of a window as the computer describes it. */
interface Row {
  element: number;
  role: string;
  label: string;
  /** What follows the label: a value or an address, and states. */
  rest: string;
  /** Part of a web page rather than of the browser around it. */
  page: boolean;
}

const ROW = /^(\s*)(?:- )?\[(\d+)\]\s+(\S+)(?:\s+"((?:[^"\\]|\\.)*)")?(.*)$/;
const CLICKABLE =
  /^(?:button|link|tab|menuitem|menubutton|checkbox|radio|radiobutton|switch|textfield|textarea|searchfield|combobox|popupbutton|treeitem|listitem|option|cell|disclosure)$/;

function rowsOf(tree: string): Row[] {
  const rows: Row[] = [];
  let page: number | null = null;
  for (const line of tree.split("\n")) {
    const indent = line.length - line.trimStart().length;
    if (page !== null && line.trim() && indent <= page) page = null;
    const match = ROW.exec(line);
    if (!match) continue;
    const role = match[3]!.replace(/^AX/, "").toLowerCase();
    rows.push({
      element: Number(match[2]),
      role,
      label: match[4] ?? "",
      rest: match[5]!,
      page: page !== null,
    });
    if (page === null && (role === "document" || role === "webarea")) page = indent;
  }
  return rows;
}

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
const addressOf = (row: Row) => /^\s*= "((?:[^"\\]|\\.)*)"/.exec(row.rest)?.[1];

/** The one thing these are, though a page may link to it more than once. */
function only(rows: Row[]): number | null {
  const [first, ...others] = rows;
  if (!first) return null;
  const address = first.role === "link" ? addressOf(first) : undefined;
  return others.every((row) => address && addressOf(row) === address) ? first.element : null;
}

/** The element a person means by its label: said in full, or as its first words. */
export function findLabel(tree: string, label: string): number | null {
  const wanted = words(label);
  if (!wanted) return null;
  const rows = rowsOf(tree).filter(
    (row) => CLICKABLE.test(row.role) && !/\([^)]*\bdisabled\b/.test(row.rest),
  );
  const exact = rows.filter((row) => words(row.label) === wanted);
  const starts = rows.filter((row) => words(row.label).startsWith(`${wanted} `));
  for (const matches of [exact, starts]) {
    const inPage = matches.filter((row) => row.page);
    if (matches.length) return only(inPage.length ? inPage : matches);
  }
  return null;
}

const VIDEO_ADDRESS = /(?:youtube\.com\/watch\?v=|vimeo\.com\/\d+|twitch\.tv\/videos\/\d+)/i;
/** A list plays from its own link; people asking for a video mean one. */
const PLAYLIST = /[?&]list=/i;
const LENGTH = /\b\d+ (?:seconds?|minutes?|hours?)\b|\b\d{1,2}:\d{2}\b/i;

function videos(rows: Row[]): Row[] {
  return rows.filter((row) => {
    const address = addressOf(row);
    return address
      ? VIDEO_ADDRESS.test(address) && !PLAYLIST.test(address)
      : LENGTH.test(row.label) && row.label.length > 12;
  });
}

/** Results of a web search: links that leave the search site and carry a title. */
function results(rows: Row[], site: string): Row[] {
  return rows.filter((row) => {
    const address = addressOf(row);
    if (!address || !/^https?:/i.test(address) || row.label.length < 12) return false;
    return URL.canParse(address) && !new URL(address).hostname.endsWith(site);
  });
}

const SEARCH_PAGE = /^https?:\/\/(?:www\.)?((?:google|bing|duckduckgo)\.[a-z.]+)\/(?:search|\?q=)/i;

/** One of a page's videos or search results, by its place in the order the page gives them. */
export function findPick(
  tree: string,
  pick: { what: "video" | "link"; index: number },
): number | null {
  const rows = rowsOf(tree);
  const page = rows.find((row) => row.role === "document" || row.role === "webarea");
  const links = rows.filter((row) => row.page && row.role === "link");
  const site = SEARCH_PAGE.exec((page && addressOf(page)) ?? "")?.[1];
  const listed = pick.what === "link" && site ? results(links, site) : videos(links);
  const seen = new Set<string>();
  const each = listed.filter((row) => {
    const key = addressOf(row) ?? row.label;
    return !seen.has(key) && seen.add(key);
  });
  return each.at(pick.index)?.element ?? null;
}

/** The terminal inside a code editor, newest first; the text being edited is never one. */
export function findTerminal(tree: string): number | null {
  const terminals = rowsOf(tree).filter(
    (row) => /^(?:textfield|textarea|edit)$/.test(row.role) && /^terminal\b/i.test(row.label),
  );
  const focused = terminals.find((row) => /\([^)]*\bfocused\b/.test(row.rest));
  return (focused ?? terminals.at(-1))?.element ?? null;
}
