import type { HostScreenObservation } from "../computers/screens/host-screen.js";

/** After this many readings told as changes the whole window is sent again, as old ones are dropped. */
const MAX_CHANGES_IN_A_ROW = 4;
/** Changes longer than this share of the window say less than the window itself. */
const WORTH_SHARE = 0.5;

interface RowChanges {
  /** New rows and rows that read differently now. */
  rows: string[];
  /** Rows that are no longer there: their number, or their text when they had none. */
  gone: string[];
}

const NUMBER = /^\s*(?:- )?(\[\d+\])/;

function changesBetween(before: string, now: string): RowChanges {
  const left = new Map<string, number>();
  for (const row of before.split("\n")) left.set(row, (left.get(row) ?? 0) + 1);
  const rows: string[] = [];
  const numbers = new Set<string>();
  for (const row of now.split("\n")) {
    const number = NUMBER.exec(row)?.[1];
    if (number) numbers.add(number);
    const count = left.get(row) ?? 0;
    if (count) left.set(row, count - 1);
    else rows.push(row);
  }
  const gone = [...left].flatMap(([row, count]) => {
    if (!count || !row.trim()) return [];
    const number = NUMBER.exec(row)?.[1];
    // A number that is still there is listed with what it reads now.
    if (number) return numbers.has(number) ? [] : [number];
    return [row.trim()];
  });
  return { rows, gone };
}

/**
 * Remembers what the model last read of each window, so an action's result can say only what
 * changed. A model on the person's own computer reads slowly, and most of a window stays the same.
 */
export function createShownRows() {
  const shown = new Map<string, { tree: string; title?: string; inARow: number }>();
  const keyOf = (app: string) => app.toLowerCase();
  return {
    /** The whole window was given to the model. */
    whole({ app, tree, title }: HostScreenObservation) {
      shown.set(keyOf(app), { tree, title, inARow: 0 });
    },
    /** The model saw this window in part, so nothing can be told against it. */
    forget(app: string) {
      shown.delete(keyOf(app));
    },
    /** What changed since the model read this window, or null when it is better read whole. */
    changes({ app, tree, title }: HostScreenObservation): RowChanges | null {
      const last = shown.get(keyOf(app));
      if (!last || last.title !== title || last.inARow >= MAX_CHANGES_IN_A_ROW) return null;
      const changes = changesBetween(last.tree, tree);
      const size = [...changes.rows, ...changes.gone].reduce((sum, row) => sum + row.length + 1, 0);
      if (size > tree.length * WORTH_SHARE) return null;
      shown.set(keyOf(app), { tree, title, inARow: last.inARow + 1 });
      return changes;
    },
  };
}
