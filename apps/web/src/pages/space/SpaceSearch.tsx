import type { SearchHit } from "@lares/contracts";
import { searchHitListKey } from "@lares/core";
import { searchKindLabel } from "@lares/i18n/search";
import { Button, ContextMenuTrigger } from "@lares/ui-web";
import { Plural, Trans } from "@lingui/react/macro";
import type { KeyboardEvent } from "react";
import { Fragment } from "react";
import { Notice } from "../../components/Notice";
import { formatRelativeTime } from "../../lib/locale/relative-time";
import type { ChatMenuState, ChatMenuTarget } from "../shell/chat/chat-context-menu";
import { ChatMenu } from "../shell/chat/chat-context-menu";

export function SpaceSearchResults({
  hits,
  loading,
  error,
  onRetry,
  onSelect,
  chatMenu,
  query = "",
  more,
}: {
  hits: SearchHit[];
  /** The typed search, marked where a result shows it. */
  query?: string;
  /** Set while the server has older matching messages. */
  more?: { loading: boolean; error: string | null; onLoad: () => void };
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onSelect: (hit: SearchHit) => void;
  /** Gives bot and group results the roster's right-click menu. */
  chatMenu?: ChatMenuState;
}) {
  // Loading and empty share one status region, so its text change is announced.
  if (loading) {
    return (
      <div role="status" className="px-3 py-4 text-body text-muted-foreground">
        <Trans>Searching…</Trans>
      </div>
    );
  }
  if (error) {
    return (
      <div className="px-3 py-4">
        <p role="alert" className="text-body text-destructive">
          {error}
        </p>
        <Button type="button" variant="secondary" size="sm" className="mt-2" onClick={onRetry}>
          <Trans>Try again</Trans>
        </Button>
      </div>
    );
  }
  const olderButton = more ? (
    <div className="px-2.5 py-2">
      {more.error ? (
        <Notice tone="error" className="mb-2">
          {more.error}
        </Notice>
      ) : null}
      <Button
        type="button"
        variant="secondary"
        size="sm"
        data-search-result
        aria-disabled={more.loading}
        onClick={more.onLoad}
      >
        {more.loading ? <Trans>Searching…</Trans> : <Trans>Older messages</Trans>}
      </Button>
    </div>
  ) : null;
  if (!hits.length) {
    return (
      <>
        <div role="status" className="px-3 py-4 text-body text-muted-foreground">
          {more ? <Trans>No results yet</Trans> : <Trans>No results</Trans>}
        </div>
        {olderButton}
      </>
    );
  }
  return (
    // The arrows move between results; Tab works as usual.
    // biome-ignore lint/a11y/noStaticElementInteractions: keys bubble up from the buttons inside
    <div className="flex flex-col gap-0.5" onKeyDown={moveBetweenResults}>
      <p role="status" className="sr-only">
        <Plural value={hits.length} one="# result" other="# results" />
      </p>
      {hits.map((hit) => {
        const key = searchHitListKey(hit);
        const row = (
          <button
            type="button"
            data-search-result
            onClick={() => onSelect(hit)}
            className="rounded-xl px-2.5 py-[11px] text-start hover:bg-sidebar-accent"
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-body-lg font-medium text-foreground" dir="auto">
                {hit.title}
              </span>
              {hit.createdAt ? (
                <time
                  dateTime={hit.createdAt}
                  className="shrink-0 text-label text-muted-foreground/80"
                >
                  {formatRelativeTime(hit.createdAt)}
                </time>
              ) : (
                <span className="shrink-0 text-label uppercase tracking-wide text-muted-foreground/80">
                  {searchKindLabel(hit)}
                </span>
              )}
            </div>
            {hit.createdAt ? (
              // The title already names the chat.
              <p className="mt-0.5 line-clamp-2 text-body-sm text-muted-foreground" dir="auto">
                <Marked text={hit.snippet} query={query} />
              </p>
            ) : (
              <div
                className="mt-0.5 flex min-w-0 gap-2 text-body-sm text-muted-foreground"
                dir="auto"
              >
                <span className="max-w-[40%] shrink-0 truncate text-foreground/75">
                  {hit.groupName ?? hit.botName}
                </span>
                <span className="truncate">
                  <Marked text={hit.snippet} query={query} />
                </span>
              </div>
            )}
          </button>
        );
        const chat = searchHitChat(hit);
        if (!chatMenu || !chat || !chatMenu.has(chat)) return <Fragment key={key}>{row}</Fragment>;
        return (
          <ChatMenu key={key} target={chat} state={chatMenu}>
            <ContextMenuTrigger
              render={row}
              // Focus the result so closing the menu returns focus here.
              onContextMenu={(event) => event.currentTarget.focus()}
            />
          </ChatMenu>
        );
      })}
      {olderButton}
    </div>
  );
}

const RESULT = "[data-search-result]";

export function focusFirstSearchResult() {
  document.querySelector<HTMLElement>(RESULT)?.focus();
}

function moveBetweenResults(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const results = [...event.currentTarget.querySelectorAll<HTMLElement>(RESULT)];
  const at = results.indexOf(event.target as HTMLElement);
  if (at < 0) return;
  event.preventDefault();
  const next = results[at + (event.key === "ArrowDown" ? 1 : -1)];
  if (next) next.focus();
  else if (event.key === "ArrowUp")
    document.querySelector<HTMLElement>('input[name="sidebar-search"]')?.focus();
}

/** `text` with the query marked: the words as typed, else each of them. */
function Marked({ text, query }: { text: string; query: string }) {
  const phrase = query.trim();
  if (!phrase) return text;
  const escaped = [phrase, ...phrase.split(/\s+/)].map((part) =>
    part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  );
  // Split on a capture group: the matches are the odd entries.
  return text.split(new RegExp(`(${escaped.join("|")})`, "giu")).map((part, index) =>
    index % 2 ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: parts of one string never reorder
      <mark key={index} className="rounded-xs bg-foreground/15 text-foreground">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

function searchHitChat(hit: SearchHit): ChatMenuTarget | null {
  if (hit.kind !== "conversation") return null;
  if (hit.groupId) return { kind: "group", id: hit.groupId };
  return hit.botId ? { kind: "bot", id: hit.botId } : null;
}
