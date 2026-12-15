import { Button } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { Download, SquareTerminal, X } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import type { OpenFile } from "../../../lib/computers/code/open-files";
import { fileName, isDirty } from "../../../lib/computers/code/open-files";
import { embeddableScreenUrl, screenIframeSandbox } from "../../../lib/computers/computer-screen";
import { decodeArtifactBase64, downloadArtifactBytes } from "../../../lib/pages/artifact-open";
import { rpc } from "../../../lib/query/rpc";
import { ConfirmDialog } from "../../ConfirmDialog";
import { IconTooltip } from "../../IconTooltip";
import { CodeFileTree } from "./CodeFileTree";
import { useCodeFiles } from "./use-code-files";

// CodeMirror and its grammars stay out of the main bundle until someone opens Code.
const CodeEditor = lazy(() => import("./CodeEditor"));

type ComputerCodeProps = {
  botId: string;
  /** Saving needs the computer running and this person in control of it. */
  canEdit: boolean;
  running: boolean;
};

/** A small IDE for the bot's computer: its files, an editor with tabs, and a terminal. */
export function ComputerCode({ botId, canEdit, running }: ComputerCodeProps) {
  const { t } = useLingui();
  const code = useCodeFiles(botId);
  const [closing, setClosing] = useState<string | null>(null);
  const [terminal, setTerminal] = useState(false);
  const active = code.files.find((file) => file.path === code.activePath) ?? null;

  const requestClose = (path: string) => {
    const file = code.files.find((candidate) => candidate.path === path);
    if (file && isDirty(file)) setClosing(path);
    else code.close(path);
  };

  return (
    <div className="flex h-full min-h-0 bg-background">
      <aside className="flex w-60 shrink-0 flex-col border-e border-sidebar-border bg-sidebar">
        <CodeFileTree
          botId={botId}
          activePath={code.activePath}
          onOpen={(entry) => void code.open(entry.path, entry.size)}
        />
        {canEdit ? (
          <div className="flex justify-end border-t border-sidebar-border p-1.5">
            <IconTooltip label={t`Terminal`} side="top">
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground"
                aria-label={t`Terminal`}
                aria-pressed={terminal}
                onClick={() => setTerminal((now) => !now)}
              >
                <SquareTerminal size={16} strokeWidth={1.8} />
              </Button>
            </IconTooltip>
          </div>
        ) : null}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className={`flex min-h-0 flex-col ${terminal && canEdit ? "h-1/2" : "flex-1"}`}>
          {code.files.length ? (
            <div
              role="tablist"
              className="flex shrink-0 overflow-x-auto border-b border-sidebar-border"
            >
              {code.files.map((file) => (
                <CodeTab
                  key={file.path}
                  file={file}
                  selected={file.path === code.activePath}
                  onSelect={() => code.setActivePath(file.path)}
                  onClose={() => requestClose(file.path)}
                />
              ))}
              {!canEdit ? (
                <span className="ms-auto flex shrink-0 items-center px-3 text-body-sm text-muted-foreground">
                  {running ? (
                    <Trans>Take control to edit</Trans>
                  ) : (
                    <Trans>Start the computer to edit</Trans>
                  )}
                </span>
              ) : null}
            </div>
          ) : null}
          {active ? (
            <EditorPane
              key={active.path}
              botId={botId}
              file={active}
              canEdit={canEdit}
              running={running}
              saving={code.savingPath === active.path}
              onChange={(text) => code.edit(active.path, text)}
              onSave={() => code.save(active.path)}
              onReload={() => void code.reload(active.path)}
            />
          ) : null}
        </div>
        {terminal && canEdit ? <CodeTerminal botId={botId} /> : null}
      </div>
      <ConfirmDialog
        open={closing !== null}
        onCancel={() => setClosing(null)}
        title={<Trans>Close without saving?</Trans>}
        description={
          closing ? <Trans>{fileName(closing)} has changes that are not saved.</Trans> : null
        }
        confirmLabel={<Trans>Discard changes</Trans>}
        onConfirm={() => {
          if (closing) code.close(closing);
          setClosing(null);
        }}
      />
    </div>
  );
}

function CodeTab({
  file,
  selected,
  onSelect,
  onClose,
}: {
  file: OpenFile;
  selected: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const name = fileName(file.path);
  const dirty = isDirty(file);
  return (
    <div
      className={`group flex h-9 shrink-0 items-center border-e border-sidebar-border text-body-sm ${
        selected ? "bg-background text-foreground" : "bg-sidebar text-muted-foreground"
      }`}
    >
      <button
        type="button"
        role="tab"
        aria-selected={selected}
        title={file.path}
        className="flex h-full max-w-48 items-center gap-1.5 ps-3 pe-1"
        onClick={onSelect}
      >
        <span className="truncate">{name}</span>
        {dirty ? (
          <span
            role="img"
            aria-label={t`Unsaved changes`}
            className="size-1.5 shrink-0 rounded-full bg-foreground"
          />
        ) : null}
      </button>
      <Button
        variant="ghost"
        size="icon-xs"
        className="me-1 text-muted-foreground"
        aria-label={t`Close ${name}`}
        onClick={onClose}
      >
        <X size={13} strokeWidth={1.8} />
      </Button>
    </div>
  );
}

function EditorPane({
  botId,
  file,
  canEdit,
  running,
  saving,
  onChange,
  onSave,
  onReload,
}: {
  botId: string;
  file: OpenFile;
  canEdit: boolean;
  running: boolean;
  saving: boolean;
  onChange: (text: string) => void;
  onSave: () => void;
  onReload: () => void;
}) {
  const { t } = useLingui();
  if (file.kind === "blocked") {
    return (
      <div className="grid min-h-0 flex-1 place-items-center px-6 text-center">
        <div className="flex flex-col items-center gap-3 text-body text-muted-foreground">
          <p>
            {file.reason === "binary" ? (
              <Trans>This is not a text file.</Trans>
            ) : file.reason === "large" ? (
              <Trans>This file is too large to edit here.</Trans>
            ) : (
              <Trans>Could not open this file.</Trans>
            )}
          </p>
          {file.reason !== "failed" && running ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void downloadComputerFile(botId, file.path)}
            >
              <Download size={14} aria-hidden />
              <Trans>Download</Trans>
            </Button>
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <>
      {file.changedOnComputer ? (
        <div
          role="status"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-warning/40 bg-warning/10 px-3 py-1.5 text-body-sm"
        >
          <Trans>This file changed on the computer.</Trans>
          <Button variant="secondary" size="xs" onClick={onReload}>
            <Trans>Reload</Trans>
          </Button>
        </div>
      ) : null}
      <div className="min-h-0 flex-1">
        <Suspense fallback={null}>
          <CodeEditor
            path={file.path}
            value={file.draft}
            readOnly={!canEdit || saving}
            label={t`Editing ${fileName(file.path)}`}
            onChange={onChange}
            onSave={onSave}
          />
        </Suspense>
      </div>
    </>
  );
}

async function downloadComputerFile(botId: string, path: string) {
  const { contentBase64 } = await rpc.computer.downloadFile({ botId, path });
  downloadArtifactBytes(
    fileName(path),
    "application/octet-stream",
    decodeArtifactBase64(contentBase64),
  );
}

function CodeTerminal({ botId }: { botId: string }) {
  const { t } = useLingui();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void rpc.computer
      .terminalUrl({ botId })
      .then((result) => live && setUrl(embeddableScreenUrl(result.url)))
      .catch(() => live && setUrl(null));
    return () => {
      live = false;
    };
  }, [botId]);
  return (
    <div className="h-1/2 shrink-0 border-t border-sidebar-border bg-black">
      {url ? (
        <iframe
          title={t`Terminal`}
          src={url}
          sandbox={screenIframeSandbox(url)}
          className="h-full w-full border-0"
          allow="clipboard-read; clipboard-write"
        />
      ) : null}
    </div>
  );
}
