import { Input } from "@lares/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { SettingsRow, SettingsSwitchRow } from "../../components/settings/SettingsRows";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { blurOnEnter } from "./blur-on-enter";

/**
 * The switch for live calls, shown once a connected provider offers them. Off until the person
 * turns it on, since the provider bills their own account.
 */
export function LiveCallSettings({ disabled }: { disabled: boolean }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const account = { input: { scope: "account" as const } };
  const catalog = useQuery(queries.voice.catalog.queryOptions()).data ?? [];
  const credentials = useQuery(queries.voice.credentials.queryOptions(account)).data ?? [];
  const choice = useQuery(queries.voice.status.queryOptions(account)).data?.liveCallChoice;
  const modelId = useId();
  const [draft, setDraft] = useState<string>();
  const save = useSave({
    save: (input: { provider: string | null; model: string }, rpc) => rpc.voice.setLiveCall(input),
    stale: [queries.voice.status.key()],
    onSaved: () => setDraft(undefined),
    failed: t`Could not save live calls`,
  });
  const entry = choice
    ? catalog.find((candidate) => candidate.id === choice.provider)
    : catalog.find(
        (candidate) =>
          candidate.liveCall && credentials.some((cred) => cred.provider === candidate.id),
      );
  if (!entry?.liveCall) return null;
  const { liveCall, id: provider, name } = entry;

  const saveModel = () => {
    const next = draft?.trim();
    if (next !== undefined && next !== choice?.model) save.run({ provider, model: next });
  };

  return (
    <>
      <SettingsSwitchRow
        label={t`Live calls`}
        description={t`Talk in real time. ${name} charges your account for each minute.`}
        checked={Boolean(choice)}
        disabled={disabled || save.pending}
        onCheckedChange={(checked) =>
          save.run({ provider: checked ? provider : null, model: choice?.model ?? "" })
        }
      />
      {choice ? (
        <SettingsRow
          label={t`Live call model`}
          labelFor={modelId}
          control={
            <div className="w-56">
              <Input
                id={modelId}
                list={`${modelId}-list`}
                className="w-full"
                value={draft ?? choice.model}
                placeholder={liveCall.defaultModel}
                maxLength={64}
                autoComplete="off"
                spellCheck={false}
                disabled={disabled || save.pending}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={saveModel}
                onKeyDown={blurOnEnter}
              />
              <datalist id={`${modelId}-list`}>
                {liveCall.models.map((model) => (
                  <option key={model} value={model} />
                ))}
              </datalist>
            </div>
          }
        />
      ) : null}
    </>
  );
}
