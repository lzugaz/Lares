import { ChatMarkdown } from "@lares/chat-ui/web";
import type { Bot, BotTemplateListing } from "@lares/contracts";
import { isBotTemplateChanged } from "@lares/contracts";
import { botTemplateApps, formatCron } from "@lares/core";
import { cronLabels } from "@lares/i18n/cron";
import { Button } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Bot as BotIcon, Clock, ScrollText } from "lucide-react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorDetails } from "../../lib/query/user-error";
import { ErrorNotice } from "../ErrorNotice";
import { useBotTemplateCopy } from "./bot-template-copy";
import { botTemplateIcon } from "./icons";
import type { AddedRow } from "./parts";
import { AddsList, AppsSection, DetailHeader, Section } from "./parts";

export function BotTemplateDetail({
  template,
  onBack,
  onOpenBot,
  onChanged,
}: {
  template: BotTemplateListing;
  onBack: () => void;
  onOpenBot: (bot: Bot) => void;
  onChanged: () => void;
}) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const { name, summary, sample } = useBotTemplateCopy()(template);
  const open = useSave({
    save: async (input: { create: true } | { botId: string }, rpc) =>
      "botId" in input
        ? rpc.bots.get({ botId: input.botId })
        : (
            await rpc.bots.createFromTemplate({
              templateId: template.id,
              version: template.version,
              name,
            })
          ).bot,
    stale: (input) => ("botId" in input ? [] : [queries.bots.list.key()]),
    closesScreen: true,
    onSaved: (bot) => onOpenBot(bot),
    onFailed: (error, input) => {
      if (!("botId" in input) && isBotTemplateChanged(error)) onChanged();
    },
  });
  const pending = open.pending;
  const creating = !(open.input && "botId" in open.input);
  const error = open.error
    ? errorDetails(
        creating && isBotTemplateChanged(open.error)
          ? t`This template was just updated. Check it again.`
          : open.error,
        creating ? t`Could not create the bot` : t`Could not open the bot`,
      )
    : null;
  const catalog = useQuery({
    ...queries.connections.catalog.queryOptions({ input: {} }),
    enabled: template.apps.length > 0,
  });
  const apps = botTemplateApps(template, catalog.data ?? []);
  const schedule = (crons: string[]) =>
    crons.map((cron) => formatCron(cron, cronLabels(i18n.locale))).join(", ");
  const markdown = (text: string) => <ChatMarkdown>{text}</ChatMarkdown>;

  const rows: AddedRow[] = [
    {
      key: "bot",
      icon: BotIcon,
      title: name,
      detail: t`Instructions`,
      body: markdown(template.instructions),
    },
    ...template.skills.map((skill) => ({
      key: `skill:${skill.name}`,
      icon: ScrollText,
      title: skill.name,
      detail: t`Skill`,
      body: markdown(skill.body),
    })),
    ...template.routines.map((routine, index) => ({
      key: `routine:${index}`,
      icon: Clock,
      title: routine.name,
      detail: t`${schedule(routine.crons)}, paused until you turn it on`,
      body: markdown(routine.prompt),
    })),
  ];

  return (
    <div data-testid="bot-template-detail" className="space-y-7">
      <DetailHeader
        icon={botTemplateIcon(template.id)}
        name={name}
        summary={summary}
        busy={pending}
        onBack={onBack}
      >
        {template.botId ? (
          <Button
            variant="secondary"
            disabled={pending}
            onClick={() => open.run({ botId: template.botId! })}
          >
            <Trans>Open</Trans>
          </Button>
        ) : (
          <Button
            size="lg"
            className="px-5"
            disabled={pending}
            onClick={() => open.run({ create: true })}
          >
            {pending ? <Trans>Creating…</Trans> : <Trans>Create bot</Trans>}
          </Button>
        )}
      </DetailHeader>

      {error ? <ErrorNotice error={error} /> : null}

      <div className="rounded-xl border border-border/60 bg-background px-4 py-3 text-body">
        <ChatMarkdown>{sample}</ChatMarkdown>
      </div>

      <Section title={<Trans>Adds</Trans>}>
        <AddsList rows={rows} />
      </Section>

      {apps.length ? <AppsSection apps={apps} /> : null}
    </div>
  );
}
