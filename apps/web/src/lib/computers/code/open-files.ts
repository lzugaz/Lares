import { COMPUTER_TEXT_FILE_MAX_BYTES } from "@lares/contracts";

/** A file opened in the editor: text the person edits, or one the editor will not show. */
export type OpenFile =
  | {
      kind: "text";
      path: string;
      /** The text as last read from or written to the computer. */
      saved: string;
      /** SHA-256 of `saved`; a save sends it so a file changed meanwhile is refused. */
      hash: string;
      draft: string;
      /** The computer's copy changed after this one was opened, and there are edits to keep. */
      changedOnComputer: boolean;
    }
  | { kind: "blocked"; path: string; reason: "binary" | "large" | "failed" };

export type DirEntry = { path: string; kind: "file" | "dir"; size: number };

export function isDirty(file: OpenFile): boolean {
  return file.kind === "text" && file.draft !== file.saved;
}

export function fileName(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? path;
}

/** Folders first, then names in order; nothing the computer lists is hidden. */
export function sortEntries(entries: readonly DirEntry[]): DirEntry[] {
  return [...entries].sort(
    (a, b) =>
      Number(b.kind === "dir") - Number(a.kind === "dir") ||
      fileName(a.path).localeCompare(fileName(b.path), undefined, { numeric: true }),
  );
}

/** The editor reads what `readFile` returns, which stops at this size. */
export function tooLargeToEdit(entry: Pick<DirEntry, "size">): boolean {
  return entry.size > COMPUTER_TEXT_FILE_MAX_BYTES;
}

export async function hashText(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function openedText(path: string, text: string, hash: string): OpenFile {
  return { kind: "text", path, saved: text, hash, draft: text, changedOnComputer: false };
}

export function edited(file: OpenFile, draft: string): OpenFile {
  return file.kind === "text" ? { ...file, draft } : file;
}

/**
 * The computer's copy as just read. A file with no edits follows it silently; one with edits
 * keeps them and is marked, so the person chooses between theirs and the computer's.
 */
export function withComputerCopy(file: OpenFile, text: string, hash: string): OpenFile {
  if (file.kind !== "text" || hash === file.hash) return file;
  if (isDirty(file)) return { ...file, changedOnComputer: true };
  return openedText(file.path, text, hash);
}

/** The text the computer now holds after a save. Edits typed while it saved stay in the draft. */
export function afterSave(file: OpenFile, written: string, hash: string): OpenFile {
  if (file.kind !== "text") return file;
  return { ...file, saved: written, hash, changedOnComputer: false };
}

/** A save the computer refused because its copy is newer. */
export function refusedAsChanged(file: OpenFile): OpenFile {
  return file.kind === "text" ? { ...file, changedOnComputer: true } : file;
}
