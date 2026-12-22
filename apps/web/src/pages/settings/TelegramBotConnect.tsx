import { Button, Input, OptionSelect } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useId, useState } from "react";

import { SettingsRow } from "../../components/settings/SettingsRows";
import { providerLabel } from "../../lib/integrations/messaging";
import { useSave } from "../../lib/query/query";

/** The Telegram row before the person has a bot of their own: paste its token to connect it. */
export function TelegramBotConnect({
  bots,
  onConnected,
}: {
  /** The bots that can answer on Telegram, the default first. */
  bots: readonly { id: string; name: string; spaceName?: string }[];
  onConnected: (botId: string) => Promise<unknown>;
}) {
  const { t } = useLingui();
  const tokenId = useId();
  const botFieldId = useId();
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const app = providerLabel("telegram");
  const botId = bots.find((bot) => bot.id === chosen)?.id ?? bots[0]?.id;
  const connect = useSave({
    save: (input: { botId: string; token: string }, rpc) => rpc.messaging.telegram.connect(input),
    onSaved: (_saved, input) => {
      setToken("");
      return onConnected(input.botId);
    },
    failed: t`Couldn't connect the Telegram bot`,
  });

  return (
    <SettingsRow
      label={app}
      control={
        open ? (
          <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
            <Trans>Cancel</Trans>
          </Button>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            aria-label={t`Connect ${app}`}
            disabled={!botId}
            onClick={() => setOpen(true)}
          >
            <Trans>Connect</Trans>
          </Button>
        )
      }
    >
      {open ? (
        <form
          className="mt-3 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (botId && token.trim()) connect.run({ botId, token: token.trim() });
          }}
        >
          <p className="text-body-sm text-muted-foreground">
            <Trans>
              Create a bot with{" "}
              <a
                className="underline underline-offset-2 hover:text-foreground"
                href="https://t.me/BotFather"
                target="_blank"
                rel="noreferrer"
              >
                @BotFather
              </a>{" "}
              and paste its token.
            </Trans>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={tokenId} className="sr-only">
              <Trans>Bot token</Trans>
            </label>
            <Input
              id={tokenId}
              size="sm"
              type="password"
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 basis-48"
              placeholder={t`Bot token`}
              value={token}
              onChange={(event) => setToken(event.target.value)}
            />
            {bots.length > 1 ? (
              <>
                <span id={botFieldId} className="sr-only">
                  <Trans>Bot</Trans>
                </span>
                <OptionSelect
                  size="sm"
                  className="w-44"
                  aria-labelledby={botFieldId}
                  value={botId ?? null}
                  options={bots.map((bot) => ({
                    value: bot.id,
                    label: bot.spaceName ? `${bot.name} (${bot.spaceName})` : bot.name,
                  }))}
                  onValueChange={setChosen}
                />
              </>
            ) : null}
            <Button type="submit" size="sm" disabled={!token.trim() || connect.pending}>
              <Trans>Connect</Trans>
            </Button>
          </div>
        </form>
      ) : null}
    </SettingsRow>
  );
}
