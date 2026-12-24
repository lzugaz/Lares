import type { OwnerContactChannel, OwnerContactStatus } from "@lares/contracts";
import { writeSaved } from "@lares/core/query";
import { Button, Field, FieldLabel, Input, OptionSelect } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Unplug } from "lucide-react";
import { useId, useState } from "react";
import { Notice } from "../../components/Notice";
import { QrCode } from "../../components/QrCode";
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
  | { kind: "connectPush"; server: string; token: string }
  | { kind: "sendCode" }
  | { kind: "verify"; code: string }
  | { kind: "notify"; channel: OwnerContactChannel }
  | { kind: "disconnect" };

type Choice = "ntfy" | "twilio";

/** Opens the topic in the ntfy app; the web address works in a browser. */
function ntfyLinks(push: { server: string; topic: string }) {
  const url = URL.parse(push.server);
  const path = `${url?.host ?? ""}${url?.pathname.replace(/\/+$/, "") ?? ""}/${push.topic}`;
  return { app: `ntfy://${path}`, web: `${push.server}/${push.topic}` };
}

/** Connects how a bot that needs the user reaches them: free phone notifications, or Twilio. */
export function OwnerPhoneSettings() {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const statusOptions = queries.ownerContact.status.queryOptions();
  const statusQuery = useQuery(statusOptions);
  const status: OwnerContactStatus | undefined = statusQuery.data;
  const ids = {
    server: useId(),
    ntfyToken: useId(),
    sid: useId(),
    token: useId(),
    from: useId(),
    to: useId(),
    code: useId(),
  };
  const [choice, setChoice] = useState<Choice>("ntfy");
  const [ownServer, setOwnServer] = useState(false);
  const [form, setForm] = useState({
    server: "",
    token: "",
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
        : action.kind === "connectPush"
          ? rpc.ownerContact.connectPush({
              ...(action.server.trim() ? { server: action.server.trim() } : {}),
              ...(action.token.trim() ? { token: action.token.trim() } : {}),
            })
          : action.kind === "sendCode"
            ? rpc.ownerContact.sendCode()
            : action.kind === "verify"
              ? rpc.ownerContact.verify({ code: action.code })
              : action.kind === "notify"
                ? rpc.ownerContact.setNotify({ channel: action.channel })
                : rpc.ownerContact.disconnect());
      await writeSaved(queryClient, statusOptions.queryKey, () => next);
      return next;
    },
    onSaved: () =>
      setForm({
        server: "",
        token: "",
        accountSid: "",
        authToken: "",
        fromNumber: "",
        phoneNumber: "",
        code: "",
      }),
    failed: t`Couldn't update your phone`,
  });
  const pending = change.pending;
  const twilio = status?.providers.find((entry) => entry.id === "twilio");
  const name = twilio?.name ?? "";
  const number = status?.phoneNumber ?? "";
  const isPush = status?.provider === "ntfy";
  const links = status?.push ? ntfyLinks(status.push) : null;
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
      {status ? (
        status.connected && status.verified ? (
          <SettingsGroup>
            <SettingsRow
              label={t`Call or text me when a bot needs me`}
              description={
                isPush
                  ? t`For approvals and questions, sent to the ntfy app on your phone. An urgent alert can sound even in Do Not Disturb if you allow it in the app.`
                  : t`For approvals and questions, sent to ${number}. Bots can only reach this number.`
              }
              control={
                <OptionSelect
                  value={status.notify}
                  disabled={pending}
                  options={[
                    { value: "off", label: t`Off` },
                    { value: "text", label: isPush ? t`Notify` : t`Text` },
                    { value: "call", label: isPush ? t`Urgent alert` : t`Call` },
                  ]}
                  onValueChange={(channel) =>
                    change.run({ kind: "notify", channel: channel as OwnerContactChannel })
                  }
                />
              }
            />
            <SettingsRow
              label={isPush ? t`Phone notifications` : name}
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
        ) : status.connected && isPush && links ? (
          <SettingsGroup>
            <div className="space-y-3 px-4 py-3">
              <p className="text-body-sm">
                <Trans>
                  Install the free ntfy app and subscribe to your private topic by scanning this
                  code or opening the link. Anyone who knows the topic name can read what is sent to
                  it, so keep it private.
                </Trans>
              </p>
              <div className="flex items-center gap-4">
                <QrCode value={links.app} label={t`ntfy subscription QR code`} size={128} />
                <a
                  className="min-w-0 break-all font-mono text-body-sm underline"
                  href={links.web}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  {links.web}
                </a>
              </div>
              {status.codePending ? (
                <div className="flex items-center gap-2">
                  <Input
                    id={ids.code}
                    aria-label={t`Code from the test notification`}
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
                    onClick={() => change.run({ kind: "sendCode" })}
                  >
                    <Trans>Send again</Trans>
                  </Button>
                </div>
              ) : (
                <Button
                  size="sm"
                  disabled={pending}
                  onClick={() => change.run({ kind: "sendCode" })}
                >
                  <Trans>Send test</Trans>
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() => change.run({ kind: "disconnect" })}
              >
                <Trans>Cancel</Trans>
              </Button>
            </div>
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
            <SettingsRow
              label={t`How bots reach you`}
              control={
                <OptionSelect
                  value={choice}
                  disabled={pending}
                  options={[
                    { value: "ntfy", label: t`Phone notifications (free)` },
                    { value: "twilio", label: t`Text messages and calls (Twilio, paid)` },
                  ]}
                  onValueChange={(next) => setChoice(next as Choice)}
                />
              }
            />
            {choice === "ntfy" ? (
              <div className="space-y-4 px-4 py-3">
                {ownServer ? (
                  <>
                    <Field>
                      <FieldLabel htmlFor={ids.server}>
                        <Trans>ntfy server (leave empty for ntfy.sh)</Trans>
                      </FieldLabel>
                      <Input
                        id={ids.server}
                        placeholder="https://ntfy.example.com"
                        {...field("server")}
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={ids.ntfyToken}>
                        <Trans>Access token (optional)</Trans>
                      </FieldLabel>
                      <Input
                        id={ids.ntfyToken}
                        type="password"
                        {...field("token")}
                        autoComplete="new-password"
                      />
                    </Field>
                  </>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={pending}
                    onClick={() =>
                      change.run({ kind: "connectPush", server: form.server, token: form.token })
                    }
                  >
                    <Trans>Set up notifications</Trans>
                  </Button>
                  {ownServer ? null : (
                    <Button size="sm" variant="ghost" onClick={() => setOwnServer(true)}>
                      <Trans>Use my own ntfy server</Trans>
                    </Button>
                  )}
                </div>
              </div>
            ) : (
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
                      provider: "twilio",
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
            )}
          </SettingsGroup>
        )
      ) : null}
    </div>
  );
}
