import type { BrowserSnapshotNode } from "@lares/adapter-kit";
import { abortableDelay } from "@lares/core";
import type { Page } from "playwright-core";
import { controlsCutNote, matchesNote, textCutNote } from "./installed-browser.prompt.js";
import { PRIVATE_FIELD_VALUES } from "./installed-browser-page.js";
import { attempt, isPaymentFrame } from "./installed-browser-purchase.js";

// The tool result is cut at 12,000 characters, so controls and page text share a smaller budget.
const TREE_BUDGET = 10_000;
const CONTROLS_BUDGET = 5_500;
const MAX_CONTROLS = 80;
const NEARBY_CHARS = 300;
const MASK_TIMEOUT_MS = 1_000;

const CONTROL_ROLES = new Set(
  "button link textbox searchbox checkbox radio combobox listbox option menuitem menuitemcheckbox menuitemradio tab switch slider spinbutton treeitem".split(
    " ",
  ),
);
const TYPED_ROLES = new Set(["textbox", "searchbox", "combobox", "spinbutton"]);

interface Control {
  line: string;
  entry: BrowserSnapshotNode;
  words: string;
  /** Whether the visible part of the page has begun by this control. */
  seen: boolean;
}

const LINE =
  /^(?<indent> *)- (?<role>[\w-]+)(?: (?<name>"(?:[^"\\]|\\.)*"))?(?<attrs>(?: \[[^\]]*\])*)(?:: ?(?<value>.*))?$/;

function unquoted(text: string): string {
  if (!text.startsWith('"')) return text;
  try {
    return String(JSON.parse(text));
  } catch {
    return text;
  }
}

/** YAML quotes a whole line whose name holds a colon or a quote. */
function plainLine(line: string): string {
  const found = /^( *- )'((?:[^']|'')*)'(:.*)?$/.exec(line);
  return found ? `${found[1]}${found[2]!.replaceAll("''", "'")}${found[3] ?? ""}` : line;
}

const sent = (text: string) => JSON.stringify(text).length - 2;

/** The controls of an accessibility snapshot. `hidden` says which typed values the bot never sees. */
export function snapshotControls(
  snapshot: string,
  hidden: { values: ReadonlySet<string> | null; frames: ReadonlySet<string> },
): Control[] {
  const controls: Control[] = [];
  let nearby = "";
  let select: { control: Control; indent: number } | undefined;
  for (const raw of snapshot.split("\n")) {
    const found = LINE.exec(plainLine(raw))?.groups;
    if (!found) continue;
    const indent = found.indent!.length;
    const role = found.role!;
    const attrs = found.attrs ?? "";
    const name = found.name ? unquoted(found.name) : "";
    const value = found.value ? unquoted(found.value) : "";
    if (select && indent <= select.indent) select = undefined;
    const ref = /\[ref=((?:f\d+)?e\d+)\]/.exec(attrs)?.[1];
    if (select && role === "option") {
      const selected = attrs.includes("[selected]");
      const option = { label: name.slice(0, 80), value: name.slice(0, 80) };
      const { control } = select;
      const options = control.entry.options ?? [];
      control.entry.options = options;
      if (options.length < 100) {
        options.push({ ...option, ...(selected ? { selected } : {}) });
        control.words += ` ${name}`;
        if (options.length <= 40)
          control.line += `${options.length === 1 ? " options: " : ", "}${JSON.stringify(option.label)}${selected ? " (selected)" : ""}`;
      }
      continue;
    }
    const clickable = attrs.includes("[cursor=pointer]");
    if (!ref || !(CONTROL_ROLES.has(role) || clickable)) {
      nearby = `${nearby} ${name} ${value}`.slice(-NEARBY_CHARS);
      continue;
    }
    const frame = /^f\d+/.exec(ref)?.[0];
    // A payment provider's fields are the person's: the bot neither reads nor fills them.
    if (frame && hidden.frames.has(frame) && TYPED_ROLES.has(role)) continue;
    const typed = TYPED_ROLES.has(role);
    const shown = typed && (hidden.values === null || hidden.values.has(value)) ? "" : value;
    const label = name || (typed ? "" : shown);
    const states = [
      ...attrs.matchAll(/\[(checked(?:=mixed)?|disabled|expanded|selected|pressed)\]/g),
    ]
      .map((state) => ` [${state[1]}]`)
      .join("");
    const box = /\[box=-?[\d.]+,(-?[\d.]+),[\d.]+,([\d.]+)\]/.exec(attrs);
    const control: Control = {
      line: `- ${CONTROL_ROLES.has(role) ? role : "clickable"}${label ? ` ${JSON.stringify(label.slice(0, 100))}` : ""} [ref=${ref}]${states}${typed && shown ? `: ${shown.slice(0, 100)}` : ""}`,
      entry: {
        ref,
        role,
        name: label.slice(0, 200),
        ...(typed && shown ? { value: shown.slice(0, 2_000) } : {}),
        ...(role === "checkbox" || role === "radio" || role === "switch"
          ? { value: attrs.includes("[checked]") ? "checked" : "unchecked" }
          : {}),
      },
      words: `${label} ${shown} ${nearby}`,
      seen: !frame && (!box || Number(box[1]) + Number(box[2]) > 0),
    };
    controls.push(control);
    nearby = "";
    if (role === "combobox" || role === "listbox") select = { control, indent };
  }
  return controls;
}

function fit(controls: Control[], budget: number): Control[] {
  const shown = new Set<Control>();
  let used = 0;
  for (const control of controls) {
    const cost = sent(control.line) + 1;
    if (shown.size >= MAX_CONTROLS || (shown.size && used + cost > budget)) break;
    shown.add(control);
    used += cost;
  }
  return controls.filter((control) => shown.has(control));
}

function matching(controls: Control[], query: string): Control[] {
  const wanted = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const scored = controls.map((control) => {
    const words = control.words.toLowerCase();
    return { control, hits: wanted.filter((word) => words.includes(word)).length };
  });
  const best = Math.max(0, ...scored.map(({ hits }) => hits));
  return best ? scored.filter(({ hits }) => hits === best).map(({ control }) => control) : [];
}

/** The page as the model reads it, sized to reach it whole. */
export function renderPage(
  controls: Control[],
  text: string,
  query?: string,
): { tree: string; elements: BrowserSnapshotNode[] } {
  if (query) {
    const found = matching(controls, query);
    const shown = fit(found, TREE_BUDGET - 500);
    return {
      tree: [matchesNote(query, shown.length, found.length), ...shown.map((c) => c.line)].join(
        "\n",
      ),
      elements: shown.map((c) => c.entry),
    };
  }
  let shown = fit(controls, CONTROLS_BUDGET);
  if (shown.length < controls.length) {
    // From the first control in view on, then back up the page with the room left.
    const start = Math.max(
      0,
      controls.findIndex((control) => control.seen),
    );
    const near = new Set(
      fit([...controls.slice(start), ...controls.slice(0, start).reverse()], CONTROLS_BUDGET),
    );
    shown = controls.filter((control) => near.has(control));
  }
  const listing = shown.map((c) => c.line).join("\n") || "(no interactive elements)";
  const room = TREE_BUDGET - sent(listing) - 200;
  let cut = text.length;
  while (cut > 0 && sent(text.slice(0, cut)) > room) cut = Math.floor(cut * 0.9);
  return {
    tree: [
      ...(shown.length < controls.length ? [controlsCutNote(shown.length, controls.length)] : []),
      ...(cut < text.length ? [textCutNote(cut, text.length)] : []),
      text.slice(0, cut),
      listing,
    ].join("\n"),
    elements: shown.map((c) => c.entry),
  };
}

/**
 * Values the bot must not see, such as a password or card the person typed in the window: every
 * password, card and dotted field of every frame. Null when a frame could not be read, and then
 * no typed value is shown at all.
 */
export async function privateValues(page: Page): Promise<Set<string> | null> {
  const read = Promise.all(
    page.frames().map((frame) => frame.evaluate<string[]>(PRIVATE_FIELD_VALUES)),
  ).then((values) => new Set(values.flat()));
  return Promise.race([attempt(read), abortableDelay(MASK_TIMEOUT_MS).then(() => null)]);
}

/** Snapshot ref prefixes (f1, f2, ...) of a payment provider's frames. */
export async function paymentFramePrefixes(page: Page, snapshot: string): Promise<Set<string>> {
  const prefixes = new Set([...snapshot.matchAll(/\[ref=(f\d+)e\d+\]/g)].map((found) => found[1]!));
  const payment = new Set<string>();
  if (!page.frames().some((frame) => isPaymentFrame(frame.url()))) return payment;
  for (const prefix of prefixes) {
    const ref = new RegExp(`\\[ref=(${prefix}e\\d+)\\]`).exec(snapshot)?.[1];
    const element = await attempt(page.getByRef(ref!).elementHandle({ timeout: MASK_TIMEOUT_MS }));
    const frame = await element?.ownerFrame();
    // A frame that cannot be told apart is treated as the payment one.
    if (!frame || isPaymentFrame(frame.url())) payment.add(prefix);
    await element?.dispose();
  }
  return payment;
}
