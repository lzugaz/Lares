import type { AboutMe } from "@lares/contracts";
import { Button, Input, SectionHeading, Skeleton } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Notice } from "../../components/Notice";
import { SettingsGroup, SettingsRow } from "../../components/settings/SettingsRows";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";

type Entry = AboutMe["profile"]["entries"][number];
type Change =
  | { kind: "edit"; documentId?: string; revision: number; line: number; content: string | null }
  | { kind: "location"; location: string }
  | { kind: "forget" };

/** One remembered fact, with edit and delete; an entry is only ever the signed-in person's own. */
function EntryRow({
  text,
  prefix,
  muted,
  busy,
  onSave,
  onDelete,
}: {
  text: string;
  /** Names what the entry is when the text alone would not say, such as the saved city. */
  prefix?: string;
  muted?: boolean;
  busy: boolean;
  onSave: (text: string) => void;
  onDelete: () => void;
}) {
  const { t } = useLingui();
  const [draft, setDraft] = useState<string | null>(null);
  const finish = () => {
    if (draft?.trim() && draft.trim() !== text) onSave(draft.trim());
    setDraft(null);
  };
  return (
    <SettingsRow
      label={
        draft === null ? (
          <span className={muted ? "text-muted-foreground" : undefined} dir="auto">
            {prefix ? <span className="text-muted-foreground">{prefix}: </span> : null}
            {text}
          </span>
        ) : (
          <Input
            autoFocus
            aria-label={t`Edit`}
            maxLength={500}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") finish();
              if (event.key === "Escape") setDraft(null);
            }}
            onBlur={finish}
          />
        )
      }
      control={
        <>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t`Edit`}
            disabled={busy}
            className="text-muted-foreground"
            onClick={() => setDraft(text)}
          >
            <Pencil />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t`Delete`}
            disabled={busy}
            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive active:bg-destructive/20 dark:hover:bg-destructive/20 dark:active:bg-destructive/30"
            onClick={onDelete}
          >
            <Trash2 />
          </Button>
        </>
      }
    />
  );
}

/**
 * Settings › Memory › what the signed-in person's bots remember about them: the profile every bot
 * of theirs shares, then each bot's private memory of them. The server returns only their own.
 */
export function AboutYouSettings() {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const read = useQuery({ ...queries.aboutMe.read.queryOptions(), refetchOnMount: "always" });
  const [confirmingForget, setConfirmingForget] = useState(false);
  const change = useSave({
    save: async (input: Change, rpc) => {
      if (input.kind === "forget") await rpc.aboutMe.forgetAll();
      else if (input.kind === "location")
        await rpc.preferences.update({ location: input.location });
      else {
        const { documentId, revision, line, content } = input;
        await rpc.aboutMe.edit({ documentId, revision, line, content });
      }
    },
    stale: [queries.aboutMe.read.key(), queries.me.key()],
    onSaved: () => setConfirmingForget(false),
    onFailed: () => setConfirmingForget(false),
    failed: t`Could not save`,
  });
  const about = read.data;
  const busy = change.pending;
  const empty = about && !about.location && !about.profile.entries.length && !about.bots.length;
  const spaceCount = new Set(about?.bots.map((bot) => bot.spaceId)).size;
  const editEntry = (
    entry: Entry,
    revision: number,
    documentId?: string,
  ): Pick<Parameters<typeof EntryRow>[0], "onSave" | "onDelete"> => ({
    onSave: (content) =>
      change.run({ kind: "edit", documentId, revision, line: entry.line, content }),
    onDelete: () =>
      change.run({ kind: "edit", documentId, revision, line: entry.line, content: null }),
  });

  return (
    <section className="space-y-4" data-testid="about-you">
      <div>
        <SectionHeading variant="heading">
          <Trans>What your bots know about you</Trans>
        </SectionHeading>
        <p className="mt-1 text-body-sm text-muted-foreground">
          <Trans>Only you see this. Edit or delete anything.</Trans>
        </p>
      </div>
      {read.isError ? (
        <Notice tone="error">{errorText(read.error, t`Could not load`)}</Notice>
      ) : !about ? (
        <Skeleton className="h-20 w-full rounded-xl" />
      ) : (
        <>
          {change.error ? (
            <Notice tone="error">{errorText(change.error, t`Could not save`)}</Notice>
          ) : null}
          {empty ? (
            <p className="text-body-sm text-muted-foreground">
              <Trans>Nothing yet. Bots save lasting facts about you as you chat.</Trans>
            </p>
          ) : null}
          {about.location || about.profile.entries.length ? (
            <SettingsGroup title={<Trans>Shared by all your bots</Trans>}>
              {about.location ? (
                <EntryRow
                  text={about.location}
                  prefix={t`Your city or area`}
                  busy={busy}
                  onSave={(location) => change.run({ kind: "location", location })}
                  onDelete={() => change.run({ kind: "location", location: "" })}
                />
              ) : null}
              {about.profile.entries.map((entry) => (
                <EntryRow
                  key={`${about.profile.revision}-${entry.line}`}
                  text={entry.text}
                  busy={busy}
                  {...editEntry(entry, about.profile.revision)}
                />
              ))}
            </SettingsGroup>
          ) : null}
          {about.bots.map((bot) => (
            <SettingsGroup
              key={bot.botId}
              data-testid={`about-you-bot-${bot.botId}`}
              title={
                spaceCount > 1 ? (
                  <>
                    {bot.botName}{" "}
                    <span className="text-body-sm font-normal text-muted-foreground">
                      {bot.spaceName}
                    </span>
                  </>
                ) : (
                  bot.botName
                )
              }
            >
              {bot.documents.flatMap((doc) =>
                doc.entries.map((entry) => (
                  <EntryRow
                    key={`${doc.id}-${doc.revision}-${entry.line}`}
                    text={entry.text}
                    muted={doc.archived}
                    busy={busy}
                    {...editEntry(entry, doc.revision, doc.id)}
                  />
                )),
              )}
            </SettingsGroup>
          ))}
          {empty ? null : (
            <Button
              variant="secondary"
              type="button"
              disabled={busy}
              onClick={() => setConfirmingForget(true)}
            >
              <Trans>Forget everything about me</Trans>
            </Button>
          )}
        </>
      )}
      {confirmingForget ? (
        <ConfirmDialog
          onCancel={() => setConfirmingForget(false)}
          title={t`Forget everything about you?`}
          description={t`Your bots lose your shared profile, your saved city and their private memory of you. Memory shared by a whole space stays.`}
          busy={busy}
          onConfirm={() => change.run({ kind: "forget" })}
          confirmLabel={t`Forget everything`}
        />
      ) : null}
    </section>
  );
}
