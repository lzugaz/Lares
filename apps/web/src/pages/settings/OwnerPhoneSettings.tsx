import { Trans, useLingui } from "@lingui/react/macro";
import type { OwnerContactChannel, OwnerContactStatus } from "@rakazo/contracts";
import { writeSaved } from "@rakazo/core/query";
import { Button, Field, FieldLabel, Input, OptionSelect } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Unplug } from "lucide-react";
import { useId, useState } from "react";
import { Notice } from "../../components/Notice";
import { SettingsGroup, SettingsRow } from "../../components/settings/SettingsRows";
import { useSave, useSpaceQueries } from "../../lib/query/query";

type Action =
  | {
      kind: "connect";
      provider: string;
      accountSid: string;
      authToken: string;
      fromNumber: string;
      phoneNumber: string;
    }
  | { kind: "verify"; code: string }
  | { kind: "notify"; channel: OwnerContactChannel }
  | { kind: "disconnect" };

/** Connects the user's own phone account so a bot that needs them can text or call. */
export function OwnerPhoneSettings() {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const statusOptions = queries.ownerContact.status.queryOptions();
  const statusQuery = useQuery(statusOptions);
  const status: OwnerContactStatus | undefined = statusQuery.data;
  const ids = { sid: useId(), token: useId(), from: useId(), to: useId(), code: useId() };
  const [form, setForm] = useState({
    accountSid: "",
    authToken: "",
    fromNumber: "",
    phoneNumber: "",
    code: "",
  });
  const change = useSave({
    save: async (action: Action, rpc) => {
      const next = await (action.kind === "connect"
        ? rpc.ownerContact.connect({
            provider: action.provider,
            accountSid: action.accountSid,
            authToken: action.authToken,
            fromNumber: action.fromNumber,
            phoneNumber: action.phoneNumber,
          })
        : action.kind === "verify"
          ? rpc.ownerContact.verify({ code: action.code })
          : action.kind === "notify"
            ? rpc.ownerContact.setNotify({ channel: action.channel })
            : rpc.ownerContact.disconnect());
      await writeSaved(queryClient, statusOptions.queryKey, () => next);
      return next;
    },
    onSaved: () =>
      setForm({ accountSid: "", authToken: "", fromNumber: "", phoneNumber: "", code: "" }),
    failed: t`Couldn't update your phone`,
  });
  const pending = change.pending;
  const provider = status?.providers[0];
  const name = provider?.name ?? "";
  const number = status?.phoneNumber ?? "";
  const field = (key: keyof typeof form) => ({
    value: form[key],
    disabled: pending,
    autoComplete: "off",
    spellCheck: false,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      setForm((now) => ({ ...now, [key]: event.target.value })),
  });

  return (
    <div data-testid="owner-phone-settings" className="space-y-3">
      {statusQuery.isError ? <Notice tone="error">{t`Couldn't load your phone`}</Notice> : null}
      {status && provider ? (
        status.connected && status.verified ? (
          <SettingsGroup>
            <SettingsRow
              label={t`Call or text me when a bot needs me`}
              description={t`For approvals and questions, sent to ${number}. Bots can only reach this number.`}
              control={
                <OptionSelect
                  value={status.notify}
                  disabled={pending}
                  options={[
                    { value: "off", label: t`Off` },
                    { value: "text", label: t`Text` },
                    { value: "call", label: t`Call` },
                  ]}
                  onValueChange={(channel) =>
                    change.run({ kind: "notify", channel: channel as OwnerContactChannel })
                  }
                />
              }
            />
            <SettingsRow
              label={provider.name}
              control={
                <Button
                  size="sm"
                  variant="destructive-secondary"
                  disabled={pending}
                  onClick={() => change.run({ kind: "disconnect" })}
                >
                  <Unplug data-icon="inline-start" />
                  <Trans>Disconnect</Trans>
                </Button>
              }
            />
          </SettingsGroup>
        ) : status.connected ? (
          <SettingsGroup>
            <SettingsRow
              label={t`Enter the code texted to ${number}`}
              labelFor={ids.code}
              control={
                <>
                  <Input
                    id={ids.code}
                    className="w-28"
                    inputMode="numeric"
                    maxLength={6}
                    {...field("code")}
                  />
                  <Button
                    size="sm"
                    disabled={pending || form.code.length !== 6}
                    onClick={() => change.run({ kind: "verify", code: form.code })}
                  >
                    <Trans>Verify</Trans>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => change.run({ kind: "disconnect" })}
                  >
                    <Trans>Cancel</Trans>
                  </Button>
                </>
              }
            />
          </SettingsGroup>
        ) : (
          <SettingsGroup>
            <div className="space-y-4 px-4 py-3">
              <Field>
                <FieldLabel htmlFor={ids.sid}>
                  <Trans>{name} account SID</Trans>
                </FieldLabel>
                <Input id={ids.sid} {...field("accountSid")} />
              </Field>
              <Field>
                <FieldLabel htmlFor={ids.token}>
                  <Trans>{name} auth token</Trans>
                </FieldLabel>
                <Input
                  id={ids.token}
                  type="password"
                  {...field("authToken")}
                  autoComplete="new-password"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={ids.from}>
                  <Trans>{name} number to send from</Trans>
                </FieldLabel>
                <Input
                  id={ids.from}
                  type="tel"
                  placeholder="+15551234567"
                  {...field("fromNumber")}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={ids.to}>
                  <Trans>Your phone number</Trans>
                </FieldLabel>
                <Input
                  id={ids.to}
                  type="tel"
                  placeholder="+15557654321"
                  {...field("phoneNumber")}
                />
              </Field>
              <Button
                size="sm"
                disabled={
                  pending ||
                  [form.accountSid, form.authToken, form.fromNumber, form.phoneNumber].some(
                    (value) => !value.trim(),
                  )
                }
                onClick={() =>
                  change.run({
                    kind: "connect",
                    provider: provider.id,
                    accountSid: form.accountSid,
                    authToken: form.authToken,
                    fromNumber: form.fromNumber,
                    phoneNumber: form.phoneNumber,
                  })
                }
              >
                <Trans>Text me a code</Trans>
              </Button>
            </div>
          </SettingsGroup>
        )
      ) : null}
    </div>
  );
}
