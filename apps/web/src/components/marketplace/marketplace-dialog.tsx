import { ChatMarkdown } from "@lares/chat-ui/web";
import type { Bot } from "@lares/contracts";
import { botTeamCopy } from "@lares/contracts";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Spinner,
} from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { useSpaceQueries } from "../../lib/query/query";
import { errorDetails } from "../../lib/query/user-error";
import { ErrorNotice } from "../ErrorNotice";
import { useBotTemplateCopy } from "./bot-template-copy";
import { BotTemplateDetail } from "./bot-template-detail";
import { botTeamIcon, botTemplateIcon } from "./icons";
import { ItemCard, Section } from "./parts";
import { TeamDetail } from "./team-detail";

const GRID = "grid grid-cols-1 gap-3 sm:grid-cols-2";

/** Ready-made teams and bots. Nothing is added to the account until one is installed or created. */
export function MarketplaceDialog({
  onClose,
  onOpenBot,
  onOpenGroup,
  onRemoved,
}: {
  onClose: () => void;
  onOpenBot: (bot: Bot) => void;
  onOpenGroup: (groupId: string) => void;
  /** A team was archived, so the sidebar is out of date. */
  onRemoved: () => void;
}) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const copy = useBotTemplateCopy();
  // Read afresh each time it opens: what is installed may have changed since.
  const templates = useQuery({ ...queries.bots.templates.queryOptions(), staleTime: 0 });
  const teams = useQuery({ ...queries.botTeams.list.queryOptions(), staleTime: 0 });
  const [open, setOpen] = useState<{ kind: "bot" | "team"; id: string } | null>(null);
  const openTemplate =
    open?.kind === "bot" ? templates.data?.find((template) => template.id === open.id) : undefined;
  const back = () => setOpen(null);

  const spinner = (
    <div className="grid place-items-center py-10">
      <Spinner className="size-5 text-muted-foreground" aria-label={t`Loading…`} />
    </div>
  );

  function teamCards() {
    if (teams.error || teams.data?.unavailable)
      return (
        <p role="status" className="px-1 text-body text-muted-foreground">
          <Trans>Teams could not be loaded.</Trans>
        </p>
      );
    if (!teams.data) return spinner;
    return (
      <div className={GRID}>
        {teams.data.teams.map((team) => {
          const { name, summary } = botTeamCopy(team, i18n.locale);
          return (
            <ItemCard
              key={team.id}
              testId="team-card"
              icon={botTeamIcon(team.id)}
              name={name}
              summary={summary}
              mark={
                team.groupId ? (
                  <Check
                    role="img"
                    aria-label={t`Installed`}
                    className="size-4 shrink-0 self-start text-success"
                  />
                ) : null
              }
              onClick={() => setOpen({ kind: "team", id: team.id })}
            />
          );
        })}
      </div>
    );
  }

  function botCards() {
    if (templates.error)
      return (
        <ErrorNotice error={errorDetails(templates.error, t`Could not load bots`)}>
          <Button variant="outline" size="sm" onClick={() => void templates.refetch()}>
            <Trans>Retry</Trans>
          </Button>
        </ErrorNotice>
      );
    if (!templates.data) return spinner;
    return (
      <div className={GRID}>
        {templates.data.map((template) => {
          const { name, summary, sample } = copy(template);
          return (
            <ItemCard
              key={template.id}
              testId="bot-template-card"
              icon={botTemplateIcon(template.id)}
              name={name}
              summary={summary}
              onClick={() => setOpen({ kind: "bot", id: template.id })}
            >
              {/* A glimpse of the example; the bot's page shows all of it. */}
              <span className="block h-40 overflow-hidden rounded-xl border border-border/60 bg-background px-3.5 py-2.5 text-body-sm mask-b-from-60%">
                <ChatMarkdown>{sample}</ChatMarkdown>
              </span>
            </ItemCard>
          );
        })}
      </div>
    );
  }

  function content() {
    if (open?.kind === "team")
      return (
        <TeamDetail
          teamId={open.id}
          onBack={back}
          onOpenGroup={onOpenGroup}
          onRemoved={onRemoved}
        />
      );
    if (openTemplate)
      return (
        <BotTemplateDetail
          template={openTemplate}
          onBack={back}
          onOpenBot={onOpenBot}
          onChanged={() => void templates.refetch()}
        />
      );
    return (
      <div className="space-y-7">
        <Section title={<Trans>Teams</Trans>}>{teamCards()}</Section>
        <Section title={<Trans>Bots</Trans>}>{botCards()}</Section>
      </div>
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        data-testid="marketplace-dialog"
        size="lg"
        className="bg-card"
      >
        <DialogHeader className="flex-row items-start justify-between px-8 pt-7">
          <DialogTitle className="text-heading2 text-foreground">
            <Trans>Marketplace</Trans>
          </DialogTitle>
          <DialogClose
            render={<Button variant="ghost" size="icon-sm" aria-label={t`Close marketplace`} />}
          >
            <X />
          </DialogClose>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-8 pt-5 pb-8">{content()}</div>
      </DialogContent>
    </Dialog>
  );
}
