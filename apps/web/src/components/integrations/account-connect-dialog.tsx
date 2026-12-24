import type { AccountKind, AccountPreset, Connection } from "@lares/contracts";
import { OTHER_ACCOUNT_PRESET } from "@lares/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
} from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useId, useState } from "react";

import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { Notice } from "../Notice";

/** Connects an email or calendar account with its address and an app password. */
export function AccountConnectDialog({
  kind,
  title,
  signIn,
  onClose,
  onConnected,
}: {
  kind: AccountKind;
  title: string;
  /** The company's own sign-in, offered instead of a password. */
  signIn?: { name: string; onOpen: () => void };
  onClose: () => void;
  onConnected?: (connection: Connection) => unknown;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const presets =
    useQuery(queries.connections.accountForm.queryOptions({ input: { kind } })).data?.presets ?? [];
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [imapHost, setImapHost] = useState("");
  const [imapPort, setImapPort] = useState("");
  const [smtpHost, setSmtpHost] = useState("");
  const [smtpPort, setSmtpPort] = useState("");
  const [calendarUrl, setCalendarUrl] = useState("");
  const providerId = useId();

  const domain = email.trim().split("@")[1]?.toLowerCase() ?? "";
  const preset =
    presets.find((row) => row.id === chosen) ??
    presets.find((row) => row.domains.includes(domain)) ??
    // Opened for a service by name: a work address there has a domain of its own.
    presets.find((row) => row.name === title);
  const company = signIn?.name;
  const other = preset?.id === OTHER_ACCOUNT_PRESET;
  const servers = !other
    ? true
    : kind === "email"
      ? Boolean(imapHost.trim() && smtpHost.trim())
      : Boolean(calendarUrl.trim());
  const ready = Boolean(
    preset && !preset.unsupported && email.includes("@") && password && servers,
  );

  const connect = useSave({
    save: (presetId: string, rpc) =>
      rpc.connections.connectAccount({
        kind,
        preset: presetId,
        email: email.trim(),
        password,
        ...(presetId === OTHER_ACCOUNT_PRESET
          ? kind === "email"
            ? {
                imapHost: imapHost.trim(),
                smtpHost: smtpHost.trim(),
                ...(imapPort ? { imapPort: Number(imapPort) } : {}),
                ...(smtpPort ? { smtpPort: Number(smtpPort) } : {}),
              }
            : { calendarUrl: calendarUrl.trim() }
          : {}),
      }),
    stale: [
      queries.connections.catalog.key(),
      queries.connections.list.key(),
      queries.connections.tools.key(),
    ],
    onSaved: async (connection) => {
      await onConnected?.(connection);
      onClose();
    },
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !connect.pending) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
      >
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready && preset) connect.run(preset.id);
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <FieldGroup>
            <TextField
              label={t`Email address`}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(value) => {
                setEmail(value);
                connect.reset();
              }}
            />
            <Field>
              <FieldLabel htmlFor={providerId}>
                <Trans>Provider</Trans>
              </FieldLabel>
              <OptionSelect
                id={providerId}
                value={preset?.id ?? null}
                placeholder={t`Choose a provider`}
                options={presets.map((row) => ({
                  value: row.id,
                  label: row.id === OTHER_ACCOUNT_PRESET ? t`Other` : row.name,
                }))}
                onValueChange={(value) => {
                  setChosen(value);
                  connect.reset();
                }}
              />
            </Field>
            {preset?.unsupported ? (
              <Notice tone="warning">
                <UnsupportedReason reason={preset.unsupported} />
              </Notice>
            ) : (
              <>
                {other && kind === "email" ? (
                  <>
                    <ServerFields
                      label={t`IMAP server`}
                      placeholder="imap.example.com"
                      host={imapHost}
                      onHost={setImapHost}
                      port={imapPort}
                      defaultPort="993"
                      onPort={setImapPort}
                    />
                    <ServerFields
                      label={t`SMTP server`}
                      placeholder="smtp.example.com"
                      host={smtpHost}
                      onHost={setSmtpHost}
                      port={smtpPort}
                      defaultPort="465"
                      onPort={setSmtpPort}
                    />
                  </>
                ) : null}
                {other && kind === "calendar" ? (
                  <TextField
                    label={t`CalDAV address`}
                    placeholder="https://caldav.example.com"
                    value={calendarUrl}
                    onChange={setCalendarUrl}
                  />
                ) : null}
                <TextField
                  label={preset?.passwordHelpUrl ? t`App password` : t`Password`}
                  type="password"
                  autoComplete="off"
                  value={password}
                  onChange={(value) => {
                    setPassword(value);
                    connect.reset();
                  }}
                >
                  {preset?.passwordUrl ? (
                    <Button
                      variant="secondary"
                      nativeButton={false}
                      render={<a href={preset.passwordUrl} target="_blank" rel="noreferrer" />}
                    >
                      <Trans>Create an app password</Trans>
                    </Button>
                  ) : null}
                  {preset?.passwordHelpUrl ? (
                    <a
                      className="text-body-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
                      href={preset.passwordHelpUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <Trans>How to create an app password</Trans>
                    </a>
                  ) : null}
                  {connect.error ? (
                    <FieldError>{errorText(connect.error, t`Could not connect`)}</FieldError>
                  ) : null}
                </TextField>
              </>
            )}
          </FieldGroup>
          <DialogFooter>
            {signIn ? (
              <Button
                type="button"
                variant="ghost"
                className="sm:me-auto"
                disabled={connect.pending}
                onClick={signIn.onOpen}
              >
                <Trans>Use {company} sign-in</Trans>
              </Button>
            ) : null}
            <Button type="button" variant="secondary" disabled={connect.pending} onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type="submit" disabled={!ready || connect.pending}>
              {connect.pending ? <Trans>Connecting…</Trans> : <Trans>Connect</Trans>}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TextField({
  label,
  onChange,
  children,
  ...input
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "email" | "password";
  placeholder?: string;
  autoComplete?: string;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        spellCheck={false}
        autoCapitalize="none"
        {...input}
        onChange={(event) => onChange(event.target.value)}
      />
      {children}
    </Field>
  );
}

function ServerFields({
  label,
  placeholder,
  host,
  onHost,
  port,
  defaultPort,
  onPort,
}: {
  label: string;
  placeholder: string;
  host: string;
  onHost: (value: string) => void;
  port: string;
  defaultPort: string;
  onPort: (value: string) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="flex gap-2">
        <Input
          id={id}
          spellCheck={false}
          autoCapitalize="none"
          className="min-w-0 flex-1"
          placeholder={placeholder}
          value={host}
          onChange={(event) => onHost(event.target.value)}
        />
        <Input
          aria-label={t`${label} port`}
          inputMode="numeric"
          className="w-20"
          placeholder={defaultPort}
          value={port}
          onChange={(event) => onPort(event.target.value.replace(/\D/g, "").slice(0, 5))}
        />
      </div>
    </Field>
  );
}

function UnsupportedReason({ reason }: { reason: NonNullable<AccountPreset["unsupported"]> }) {
  switch (reason) {
    case "google_calendar":
      return <Trans>Google Calendar doesn't accept app passwords, so it can't connect here.</Trans>;
    case "microsoft_calendar":
      return <Trans>Outlook calendars don't support CalDAV, so they can't connect here.</Trans>;
    case "microsoft_mail":
      return <Trans>Microsoft no longer accepts app passwords for Outlook mail.</Trans>;
  }
}
