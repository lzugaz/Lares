import type { AccountKind, AccountPreset, Connection } from "@lares/contracts";
import { OTHER_ACCOUNT_PRESET } from "@lares/contracts";
import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import type { TextInputProps } from "react-native";
import { Text, TextInput, View } from "react-native";
import { errorText } from "../../lib/api/user-error";
import { native, useThemedStyles } from "../../lib/native/native";
import { openExternalUrl } from "../../lib/platform/open-url";
import { rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { FormModalSheet } from "../native/form-modal-sheet";
import { MenuPicker } from "../ui/menu-picker";
import { createIntegrationsStyles } from "./integrations-styles";

/** Connects an email or calendar account with its address and an app password. */
export function AccountConnectSheet({
  kind,
  title,
  onClose,
  onConnected,
}: {
  kind: AccountKind;
  title: string;
  onClose: () => void;
  onConnected?: (connection: Connection) => unknown;
}) {
  const { t } = useLingui();
  const styles = useThemedStyles(createIntegrationsStyles);
  const presets = useScreenQuery(rpcQuery("connections/accountForm", { kind })).data?.presets ?? [];
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [chosen, setChosen] = useState("");
  const [imapHost, setImapHost] = useState("");
  const [imapPort, setImapPort] = useState("");
  const [smtpHost, setSmtpHost] = useState("");
  const [smtpPort, setSmtpPort] = useState("");
  const [calendarUrl, setCalendarUrl] = useState("");

  const domain = email.trim().split("@")[1]?.toLowerCase() ?? "";
  const preset =
    presets.find((row) => row.id === chosen) ??
    presets.find((row) => row.domains.includes(domain)) ??
    presets.find((row) => row.name === title);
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
    save: (presetId: string, send) =>
      send("connections/connectAccount", {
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
    stale: [rpcQuery("connections/catalog", {}).queryKey, rpcQuery("connections/list").queryKey],
    onSaved: async (connection) => {
      await onConnected?.(connection);
      onClose();
    },
  });

  function field(
    label: string,
    value: string,
    onChange: (next: string) => void,
    props?: TextInputProps,
  ) {
    return (
      <TextInput
        accessibilityLabel={label}
        placeholder={label}
        placeholderTextColor={native.tertiaryLabel}
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.input}
        value={value}
        onChangeText={(next) => {
          onChange(next);
          connect.reset();
        }}
        {...props}
      />
    );
  }

  const port = (set: (next: string) => void) => (next: string) =>
    set(next.replace(/\D/g, "").slice(0, 5));

  return (
    <FormModalSheet
      visible
      title={title}
      confirmLabel={t`Connect`}
      canConfirm={ready}
      busy={connect.pending}
      onClose={onClose}
      onConfirm={() => {
        if (ready && preset) connect.run(preset.id);
      }}
    >
      <View style={styles.card}>
        {field(t`Email address`, email, setEmail, {
          keyboardType: "email-address",
          textContentType: "emailAddress",
        })}
        <MenuPicker
          label={t`Provider`}
          plain
          value={preset?.id ?? ""}
          choices={[
            ...(preset ? [] : [{ key: "", label: t`Choose a provider`, disabled: true }]),
            ...presets.map((row) => ({
              key: row.id,
              label: row.id === OTHER_ACCOUNT_PRESET ? t`Other` : row.name,
            })),
          ]}
          onChange={(key) => {
            setChosen(key);
            connect.reset();
          }}
        />
        {preset?.unsupported ? (
          <UnsupportedReason reason={preset.unsupported} />
        ) : (
          <>
            {other && kind === "email" ? (
              <>
                {field(t`IMAP server`, imapHost, setImapHost, { keyboardType: "url" })}
                {field(t`${ph({ label: t`IMAP server` })} port`, imapPort, port(setImapPort), {
                  keyboardType: "number-pad",
                })}
                {field(t`SMTP server`, smtpHost, setSmtpHost, { keyboardType: "url" })}
                {field(t`${ph({ label: t`SMTP server` })} port`, smtpPort, port(setSmtpPort), {
                  keyboardType: "number-pad",
                })}
              </>
            ) : null}
            {other && kind === "calendar"
              ? field(t`CalDAV address`, calendarUrl, setCalendarUrl, { keyboardType: "url" })
              : null}
            {field(preset?.passwordHelpUrl ? t`App password` : t`Password`, password, setPassword, {
              secureTextEntry: true,
            })}
            {preset?.passwordUrl ? (
              <Text
                accessibilityRole="link"
                style={styles.inlineLink}
                onPress={() => void openExternalUrl(preset.passwordUrl as string)}
              >
                {t`Create an app password`}
              </Text>
            ) : null}
            {preset?.passwordHelpUrl ? (
              <Text
                accessibilityRole="link"
                style={styles.inlineLink}
                onPress={() => void openExternalUrl(preset.passwordHelpUrl as string)}
              >
                {t`How to create an app password`}
              </Text>
            ) : null}
          </>
        )}
        {connect.error ? (
          <Text style={styles.error}>{errorText(connect.error, t`Could not connect`)}</Text>
        ) : null}
      </View>
    </FormModalSheet>
  );
}

function UnsupportedReason({ reason }: { reason: NonNullable<AccountPreset["unsupported"]> }) {
  const { t } = useLingui();
  const styles = useThemedStyles(createIntegrationsStyles);
  const message = {
    google_calendar: t`Google Calendar doesn't accept app passwords, so it can't connect here.`,
    microsoft_calendar: t`Outlook calendars don't support CalDAV, so they can't connect here.`,
    microsoft_mail: t`Microsoft no longer accepts app passwords for Outlook mail.`,
  }[reason];
  return <Text style={styles.explanation}>{message}</Text>;
}
