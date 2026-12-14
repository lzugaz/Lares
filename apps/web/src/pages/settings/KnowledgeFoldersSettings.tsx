import { Button, Input, SectionHeading, Skeleton } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { FolderPlus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Notice } from "../../components/Notice";
import { SettingsGroup, SettingsRow } from "../../components/settings/SettingsRows";
import { desktopBridge } from "../../lib/platform/desktop";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";

type Change = { add: string } | { remove: string };

/**
 * Settings › Memory › the folders of documents the signed-in person lets their bots search. The
 * desktop app picks a folder with the system dialog; elsewhere the path is typed.
 */
export function KnowledgeFoldersSettings() {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const read = useQuery({
    ...queries.knowledgeFolders.list.queryOptions(),
    refetchOnMount: "always",
  });
  const chooseFolder = desktopBridge()?.knowledge?.chooseFolder;
  const [path, setPath] = useState("");
  const change = useSave({
    save: async (input: Change, rpc) => {
      if ("add" in input) await rpc.knowledgeFolders.add({ path: input.add });
      else await rpc.knowledgeFolders.remove({ id: input.remove });
    },
    stale: [queries.knowledgeFolders.list.key()],
    onSaved: () => setPath(""),
    failed: t`Could not save`,
  });
  const data = read.data;
  const busy = change.pending;
  const add = async () => {
    const chosen = chooseFolder ? await chooseFolder() : path.trim();
    if (chosen) change.run({ add: chosen });
  };

  return (
    <section className="space-y-4" data-testid="knowledge-folders">
      <SectionHeading variant="heading">
        <Trans>Documents bots can search</Trans>
      </SectionHeading>
      {read.isError ? (
        <Notice tone="error">{errorText(read.error, t`Could not load`)}</Notice>
      ) : !data ? (
        <Skeleton className="h-16 w-full rounded-xl" />
      ) : !data.enabled ? (
        <p className="text-body-sm text-muted-foreground">
          <Trans>Folder search is off on this server.</Trans>
        </p>
      ) : (
        <>
          {change.error ? (
            <Notice tone="error">{errorText(change.error, t`Could not save`)}</Notice>
          ) : null}
          {data.folders.length ? (
            <SettingsGroup>
              {data.folders.map((folder) => (
                <SettingsRow
                  key={folder.id}
                  label={
                    <span dir="auto" className="break-all">
                      {folder.path}
                    </span>
                  }
                  description={
                    folder.unreadable ? (
                      <Trans>This server cannot read this folder.</Trans>
                    ) : (
                      <>
                        <Trans>{folder.files} files indexed</Trans>
                        {folder.skipped ? (
                          <span className="ms-2">
                            <Trans>{folder.skipped} skipped</Trans>
                          </span>
                        ) : null}
                      </>
                    )
                  }
                  control={
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t`Remove`}
                      disabled={busy}
                      className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => change.run({ remove: folder.id })}
                    >
                      <Trash2 />
                    </Button>
                  }
                />
              ))}
            </SettingsGroup>
          ) : null}
          {chooseFolder ? (
            <Button variant="secondary" type="button" disabled={busy} onClick={add}>
              <FolderPlus />
              <Trans>Add folder</Trans>
            </Button>
          ) : (
            <div className="flex gap-2">
              <Input
                aria-label={t`Folder path`}
                value={path}
                onChange={(event) => setPath(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && path.trim()) add();
                }}
              />
              <Button
                variant="secondary"
                type="button"
                disabled={busy || !path.trim()}
                onClick={add}
              >
                <Trans>Add</Trans>
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
