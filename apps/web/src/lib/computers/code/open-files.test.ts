import { createHash } from "node:crypto";
import { COMPUTER_TEXT_FILE_MAX_BYTES } from "@lares/contracts";
import { expect, it } from "vitest";
import {
  afterSave,
  edited,
  hashText,
  isDirty,
  openedText,
  refusedAsChanged,
  sortEntries,
  tooLargeToEdit,
  withComputerCopy,
} from "./open-files";

const opened = openedText("a.txt", "one", "h1");

it("hashes like the server: SHA-256 hex of the UTF-8 text", async () => {
  expect(await hashText("héllo ✓")).toBe(createHash("sha256").update("héllo ✓").digest("hex"));
});

it("is dirty only while the draft differs from the saved text", () => {
  expect(isDirty(opened)).toBe(false);
  const changed = edited(opened, "two");
  expect(isDirty(changed)).toBe(true);
  expect(isDirty(edited(changed, "one"))).toBe(false);
});

it("follows the computer's copy silently when there are no edits", () => {
  expect(withComputerCopy(opened, "one", "h1")).toBe(opened);
  const followed = withComputerCopy(opened, "newer", "h2");
  expect(followed).toMatchObject({ saved: "newer", draft: "newer", hash: "h2" });
  expect(followed).toMatchObject({ changedOnComputer: false });
});

it("keeps edits and asks when the computer's copy changed under them", () => {
  const mine = edited(opened, "mine");
  expect(withComputerCopy(mine, "one", "h1")).toBe(mine);
  expect(withComputerCopy(mine, "newer", "h2")).toMatchObject({
    draft: "mine",
    saved: "one",
    hash: "h1",
    changedOnComputer: true,
  });
});

it("marks a refused save and clears the mark once saved or reloaded", () => {
  const refused = refusedAsChanged(edited(opened, "mine"));
  expect(refused).toMatchObject({ changedOnComputer: true, draft: "mine" });
  expect(afterSave(refused, "mine", "h3")).toMatchObject({
    saved: "mine",
    hash: "h3",
    changedOnComputer: false,
  });
});

it("keeps what was typed while a save was in flight", () => {
  const typing = edited(opened, "mine and more");
  const saved = afterSave(typing, "mine", "h3");
  expect(isDirty(saved)).toBe(true);
  expect(saved).toMatchObject({ draft: "mine and more", saved: "mine" });
});

it("lists folders first, then names in order, hiding nothing", () => {
  const entry = (path: string, kind: "file" | "dir") => ({ path, kind, size: 0 });
  expect(
    sortEntries([
      entry("b.txt", "file"),
      entry(".env", "file"),
      entry("src", "dir"),
      entry("a10.txt", "file"),
      entry("a2.txt", "file"),
      entry(".git", "dir"),
    ]).map((e) => e.path),
  ).toEqual([".git", "src", ".env", "a2.txt", "a10.txt", "b.txt"]);
});

it("refuses files past what the computer can read back", () => {
  expect(tooLargeToEdit({ size: COMPUTER_TEXT_FILE_MAX_BYTES })).toBe(false);
  expect(tooLargeToEdit({ size: COMPUTER_TEXT_FILE_MAX_BYTES + 1 })).toBe(true);
});
