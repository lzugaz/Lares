import { COMPUTER_FILE_CHANGED_MESSAGE } from "@lares/contracts";
import { toast } from "@lares/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useCallback, useRef, useState } from "react";
import type { OpenFile } from "../../../lib/computers/code/open-files";
import {
  afterSave,
  edited,
  hashText,
  isDirty,
  openedText,
  refusedAsChanged,
  tooLargeToEdit,
  withComputerCopy,
} from "../../../lib/computers/code/open-files";
import { useSave } from "../../../lib/query/query";
import { rpc } from "../../../lib/query/rpc";
import { errorText } from "../../../lib/query/user-error";
import { useEventListener } from "../../../lib/use-event-listener";

async function readOpenFile(botId: string, path: string) {
  const { content } = await rpc.computer.readFile({ botId, path });
  return { content, hash: await hashText(content) };
}

function blockedReason(error: unknown): "binary" | "large" | "failed" {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("not a text file")) return "binary";
  if (message.includes("too large")) return "large";
  return "failed";
}

/**
 * The files open in the editor. Nothing here polls: the computer's copy is read when a file
 * opens, when this window regains focus, and on save, where the server compares the hash the
 * file was opened with and refuses to overwrite a newer one.
 */
export function useCodeFiles(botId: string) {
  const { t } = useLingui();
  const [files, setFiles] = useState<OpenFile[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const latest = useRef(files);
  latest.current = files;

  const replace = useCallback((path: string, change: (file: OpenFile) => OpenFile) => {
    setFiles((now) => now.map((file) => (file.path === path ? change(file) : file)));
  }, []);

  const open = useCallback(
    async (path: string, size: number) => {
      setActivePath(path);
      if (latest.current.some((file) => file.path === path)) return;
      if (tooLargeToEdit({ size })) {
        setFiles((now) => [...now, { kind: "blocked", path, reason: "large" }]);
        return;
      }
      try {
        const { content, hash } = await readOpenFile(botId, path);
        setFiles((now) =>
          now.some((file) => file.path === path) ? now : [...now, openedText(path, content, hash)],
        );
      } catch (error) {
        const reason = blockedReason(error);
        if (reason === "failed") toast.error(errorText(error, t`Could not open file`));
        setFiles((now) => [...now, { kind: "blocked", path, reason }]);
      }
    },
    [botId, t],
  );

  const close = useCallback((path: string) => {
    const remaining = latest.current.filter((file) => file.path !== path);
    setFiles(remaining);
    setActivePath((now) => (now === path ? (remaining.at(-1)?.path ?? null) : now));
  }, []);

  const edit = useCallback(
    (path: string, draft: string) => replace(path, (file) => edited(file, draft)),
    [replace],
  );

  /** Takes the computer's copy over this one, dropping any edits. */
  const reload = useCallback(
    async (path: string) => {
      try {
        const { content, hash } = await readOpenFile(botId, path);
        replace(path, () => openedText(path, content, hash));
      } catch (error) {
        toast.error(errorText(error, t`Could not reload file`));
      }
    },
    [botId, replace, t],
  );

  const saving = useSave({
    save: async (file: { path: string; draft: string; hash: string }, saveRpc) => {
      const { hash } = await saveRpc.computer.writeTextFile({
        botId,
        path: file.path,
        content: file.draft,
        expectedHash: file.hash,
      });
      return hash;
    },
    onSaved: (hash, file) => replace(file.path, (now) => afterSave(now, file.draft, hash)),
    onFailed: (error, file) => {
      if (error.message === COMPUTER_FILE_CHANGED_MESSAGE) replace(file.path, refusedAsChanged);
      else toast.error(errorText(error, t`Could not save file`));
    },
  });

  const save = useCallback(
    (path: string) => {
      const file = latest.current.find((candidate) => candidate.path === path);
      if (file?.kind === "text" && isDirty(file)) saving.run(file);
    },
    [saving.run],
  );

  // Back in the window is the catch-up: read every open text file once and compare hashes.
  useEventListener(typeof window === "undefined" ? null : window, "focus", async () => {
    for (const file of latest.current) {
      if (file.kind !== "text") continue;
      try {
        const { content, hash } = await readOpenFile(botId, file.path);
        replace(file.path, (now) => withComputerCopy(now, content, hash));
      } catch {
        // The file may be gone or the computer asleep; the next save says so.
      }
    }
  });

  return {
    files,
    activePath,
    setActivePath,
    savingPath: saving.pending ? (saving.input?.path ?? null) : null,
    open,
    close,
    edit,
    reload,
    save,
  };
}
