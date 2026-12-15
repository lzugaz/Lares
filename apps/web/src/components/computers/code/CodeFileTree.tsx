import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, File, Folder } from "lucide-react";
import { useState } from "react";
import type { DirEntry } from "../../../lib/computers/code/open-files";
import { fileName, sortEntries } from "../../../lib/computers/code/open-files";
import { useSpaceQueries } from "../../../lib/query/query";

type CodeFileTreeProps = {
  botId: string;
  activePath: string | null;
  onOpen: (entry: DirEntry) => void;
};

/** The computer's home. A folder lists its contents the first time it opens and again when this window regains focus. */
export function CodeFileTree({ botId, activePath, onOpen }: CodeFileTreeProps) {
  const { t } = useLingui();
  return (
    <nav aria-label={t`Files`} className="min-h-0 flex-1 overflow-y-auto py-1.5">
      <TreeLevel botId={botId} path="" depth={0} activePath={activePath} onOpen={onOpen} />
    </nav>
  );
}

function TreeLevel({
  botId,
  path,
  depth,
  activePath,
  onOpen,
}: CodeFileTreeProps & { path: string; depth: number }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const listing = useQuery({
    ...queries.computer.files.queryOptions({ input: { botId, path } }),
    refetchOnWindowFocus: "always",
  });
  if (listing.isError) {
    return (
      <p className="px-3 py-1 text-body-sm text-muted-foreground" style={indent(depth)}>
        {t`Could not load`}
      </p>
    );
  }
  if (!listing.data) return null;
  return (
    <ul>
      {sortEntries(listing.data).map((entry) => (
        <li key={entry.path}>
          {entry.kind === "dir" ? (
            <TreeFolder
              botId={botId}
              entry={entry}
              depth={depth}
              activePath={activePath}
              onOpen={onOpen}
            />
          ) : (
            <button
              type="button"
              aria-current={entry.path === activePath ? "true" : undefined}
              className="flex h-7 w-full items-center gap-1.5 pe-3 text-start text-body-sm text-foreground hover:bg-accent aria-[current]:bg-accent"
              style={indent(depth)}
              onClick={() => onOpen(entry)}
            >
              <span aria-hidden className="size-3.5 shrink-0" />
              <File
                aria-hidden
                size={14}
                strokeWidth={1.8}
                className="shrink-0 text-muted-foreground"
              />
              <span className="truncate">{fileName(entry.path)}</span>
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function TreeFolder({
  botId,
  entry,
  depth,
  activePath,
  onOpen,
}: CodeFileTreeProps & { entry: DirEntry; depth: number }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-expanded={expanded}
        className="flex h-7 w-full items-center gap-1.5 pe-3 text-start text-body-sm text-foreground hover:bg-accent"
        style={indent(depth)}
        onClick={() => setExpanded((now) => !now)}
      >
        <ChevronRight
          aria-hidden
          size={14}
          strokeWidth={1.8}
          className={`shrink-0 text-muted-foreground transition-transform rtl:rotate-180 ${expanded ? "rotate-90 rtl:rotate-90" : ""}`}
        />
        <Folder
          aria-hidden
          size={14}
          strokeWidth={1.8}
          className="shrink-0 text-muted-foreground"
        />
        <span className="truncate">{fileName(entry.path)}</span>
      </button>
      {expanded ? (
        <TreeLevel
          botId={botId}
          path={entry.path}
          depth={depth + 1}
          activePath={activePath}
          onOpen={onOpen}
        />
      ) : null}
    </>
  );
}

function indent(depth: number) {
  return { paddingInlineStart: `${12 + depth * 14}px` };
}
