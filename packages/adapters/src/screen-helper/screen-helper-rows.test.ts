import { expect, it } from "vitest";
import { createShownRows } from "./screen-helper-rows.js";

const row = (index: number, text = `Row ${index}`) => `- [${index}] button "${text}"`;
const window = (rows: string[], title = "Inbox") => ({
  app: "Mail",
  title,
  tree: rows.join("\n"),
});
const ROWS = Array.from({ length: 12 }, (_, index) => row(index + 1));

it("tells only the rows that changed, came or went", () => {
  const shown = createShownRows();
  // Nothing was read yet, so there is nothing to tell a change against.
  expect(shown.changes(window(ROWS))).toBeNull();
  shown.whole(window(ROWS));
  expect(shown.changes(window(ROWS))).toEqual({ rows: [], gone: [] });
  const next = [...ROWS.slice(0, 10), row(11, "Sent"), '- statictext "Saved"'];
  expect(shown.changes(window(next))).toEqual({
    rows: [row(11, "Sent"), '- statictext "Saved"'],
    gone: ["[12]"],
  });
  // Told against the last reading, not the first.
  expect(shown.changes(window(ROWS))).toEqual({
    rows: [row(11), row(12)],
    gone: ['- statictext "Saved"'],
  });
});

it("gives the window whole when that says more, or the last whole one may be long gone", () => {
  const shown = createShownRows();
  shown.whole(window(ROWS));
  expect(shown.changes(window(ROWS, "Drafts"))).toBeNull();
  expect(shown.changes(window(ROWS.map((_, index) => row(index + 1, "New"))))).toBeNull();
  shown.whole(window(ROWS));
  for (let time = 0; time < 4; time += 1) expect(shown.changes(window(ROWS))).not.toBeNull();
  expect(shown.changes(window(ROWS))).toBeNull();
  shown.whole(window(ROWS));
  shown.forget("mail");
  expect(shown.changes(window(ROWS))).toBeNull();
});
