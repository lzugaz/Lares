import type { BotTeam, BotTeamPreview } from "@lares/contracts";
import { botTeamCopy, isBotTemplateChanged } from "@lares/contracts";
import { botTemplateApps, formatCron } from "@lares/core";
import { cronLabels } from "@lares/i18n/cron";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Spinner,
} from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Bot, ChevronLeft, Clock, MoreHorizontal, ScrollText, Users } from "lucide-react";
import { useState } from "react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorDetails } from "../../lib/query/user-error";
import { ConfirmDialog } from "../ConfirmDialog";
import { ErrorNotice } from "../ErrorNotice";
import { botTeamIcon } from "./icons";
import type { AddedRow } from "./parts";
import { AddsList, AppsSection, DetailHeader, Section } from "./parts";

type TeamActions = {
  onBack: () => void;
  onOpenGroup: (groupId: string) => void;
  onRemoved: () => void;
};

export function TeamDetail({ teamId, ...actions }: TeamActions & { teamId: string }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  // Downloaded afresh each time: what is shown is what Install sends back.
  const preview = useQuery({
    ...queries.botTeams.get.queryOptions({ input: { teamId } }),
    staleTime: 0,
    gcTime: 0,
  });

  if (preview.data)
    return (
      <TeamPage preview={preview.data} onChanged={() => void preview.refetch()} {...actions} />
    );
  return (
    <div className="space-y-4">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="-ms-2 text-muted-foreground"
        aria-label={t`Back`}
        onClick={actions.onBack}
      >
        <ChevronLeft />
      </Button>
      {preview.error ? (
        <ErrorNotice error={errorDetails(preview.error, t`Could not load the team`)}>
          <Button variant="outline" size="sm" onClick={() => void preview.refetch()}>
            <Trans>Retry</Trans>
          </Button>
        </ErrorNotice>
      ) : (
        <div className="grid place-items-center py-10">
          <Spinner className="size-5 text-muted-foreground" aria-label={t`Loading…`} />
        </div>
      )}
    </div>
  );
}

/** Downloaded text, shown as it is: markdown could hide part of what gets installed. */
function PlainText({ children }: { children: string }) {
  return <p className="whitespace-pre-wrap break-words">{children}</p>;
}

function TeamPage({
  preview,
  onChanged,
  onBack,
  onOpenGroup,
  onRemoved,
}: TeamActions & { preview: BotTeamPreview; onChanged: () => void }) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const { team, digest, groupId } = preview;
  const { name, summary } = botTeamCopy(team, i18n.locale);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const stale = [queries.bots.list.key(), queries.botTeams.list.key()];

  const install = useSave({
    save: (_: undefined, rpc) =>
      rpc.botTeams.install({ teamId: team.id, version: team.version, digest }),
    stale,
    closesScreen: true,
    onSaved: (installed) => onOpenGroup(installed.groupId),
    onFailed: (error) => {
      if (isBotTemplateChanged(error)) onChanged();
    },
  });
  const remove = useSave({
    save: (_: undefined, rpc) => rpc.botTeams.remove({ teamId: team.id }),
    stale,
    onSaved: () => {
      setConfirmingRemove(false);
      onRemoved();
      onChanged();
    },
  });
  const busy = install.pending || remove.pending;

  const apps = team.members.flatMap((member) => member.apps);
  const catalog = useQuery({
    ...queries.connections.catalog.queryOptions({ input: {} }),
    enabled: apps.length > 0,
  });
  const listedApps = botTemplateApps({ apps: [...new Set(apps)] }, catalog.data ?? []);

  return (
    <div data-testid="team-detail" className="space-y-7">
      <DetailHeader
        icon={botTeamIcon(team.id)}
        name={name}
        summary={summary}
        busy={busy}
        onBack={onBack}
      >
        {groupId ? (
          <>
            <Button variant="secondary" disabled={busy} onClick={() => onOpenGroup(groupId)}>
              <Trans>Open</Trans>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={t`More`}
                disabled={busy}
                render={<Button variant="ghost" size="icon-sm" className="text-muted-foreground" />}
              >
                <MoreHorizontal />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setConfirmingRemove(true)}>
                  <Trans>Remove…</Trans>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ) : (
          <Button size="lg" className="px-5" disabled={busy} onClick={() => install.run(undefined)}>
            {install.pending ? <Trans>Installing…</Trans> : <Trans>Install</Trans>}
          </Button>
        )}
      </DetailHeader>

      {install.error ? (
        <ErrorNotice
          error={errorDetails(
            isBotTemplateChanged(install.error)
              ? t`This team was just updated. Check it again.`
              : install.error,
            t`Could not install the team`,
          )}
        />
      ) : null}

      <Section title={<Trans>First message</Trans>}>
        <div className="rounded-xl border border-border/60 bg-background px-4 py-3 text-body">
          <PlainText>{team.welcome}</PlainText>
        </div>
      </Section>

      <Section title={<Trans>Adds</Trans>}>
        <TeamContents team={team} />
      </Section>

      {listedApps.length ? <AppsSection apps={listedApps} /> : null}

      <ConfirmDialog
        open={confirmingRemove}
        onCancel={() => setConfirmingRemove(false)}
        title={t`Remove ${name}?`}
        description={t`Its bots and group chat move to Archived, where you can restore them.`}
        error={
          remove.error ? errorDetails(remove.error, t`Could not remove the team`).message : null
        }
        confirmLabel={<Trans>Remove</Trans>}
        onConfirm={() => remove.run(undefined)}
        busy={remove.pending}
      />
    </div>
  );
}

/** The group chat, then one list per bot: its instructions, skills and routines. */
function TeamContents({ team }: { team: BotTeam }) {
  const { t, i18n } = useLingui();
  const schedule = (crons: string[]) =>
    crons.map((cron) => formatCron(cron, cronLabels(i18n.locale))).join(", ");
  const group: AddedRow[] = [
    { key: "group", icon: Users, title: team.groupName, detail: t`Group chat` },
  ];

  return (
    <div className="space-y-3">
      <AddsList rows={group} />
      {team.members.map((member, position) => (
        <AddsList
          key={member.id}
          rows={[
            {
              key: "bot",
              icon: Bot,
              title: member.name,
              tag: position === 0 ? t`Lead` : undefined,
              detail: member.summary,
              body: (
                <div className="space-y-3">
                  <PlainText>{member.summary}</PlainText>
                  <PlainText>{member.instructions}</PlainText>
                </div>
              ),
            },
            ...member.skills.map((skill) => ({
              key: `skill:${skill.name}`,
              icon: ScrollText,
              title: skill.name,
              detail: t`Skill`,
              body: (
                <div className="space-y-3">
                  <PlainText>{skill.description}</PlainText>
                  <PlainText>{skill.body}</PlainText>
                </div>
              ),
            })),
            ...member.routines.map((routine, index) => ({
              key: `routine:${index}`,
              icon: Clock,
              title: routine.name,
              detail: t`${schedule(routine.crons)}, paused until you turn it on`,
              body: <PlainText>{routine.prompt}</PlainText>,
            })),
          ]}
        />
      ))}
    </div>
  );
}
