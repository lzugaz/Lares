import type {
  DesktopPhoneAccessConfig,
  DesktopPhoneAccessMode,
  DesktopPhoneAccessState,
  PairedPhoneSession,
} from "@lares/contracts";
import {
  buildPhonePairingUrl,
  DEFAULT_PHONE_RELAY_URL,
  normalizeHttpsOrigin,
  normalizeRelayUrl,
  PHONE_CHANNEL_CLIENT_IP,
} from "@lares/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  FieldError,
  Input,
  ToggleGroup,
  ToggleGroupItem,
  toast,
  useCopyText,
} from "@lares/ui-web";
import { Disclosure } from "@lares/ui-web/components/ui/disclosure";
import { Trans, useLingui } from "@lingui/react/macro";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, QrCode as QrCodeIcon, Smartphone, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  createPhonePairingCode,
  listPairedPhones,
  revokeAllPairedPhones,
  revokePairedPhone,
} from "../../lib/auth/phone-pairing";
import { desktopBridge } from "../../lib/platform/desktop";
import { useQueryUserId, useSave } from "../../lib/query/query";
import { Notice } from "../Notice";
import { QrCode } from "../QrCode";
import { SettingsGroup, SettingsRow } from "../settings/SettingsRows";

function phoneAccessQuery(userId: string | null) {
  const bridge = desktopBridge()?.phoneAccess;
  return queryOptions({
    queryKey: [`user:${userId ?? ""}`, "desktopPhoneAccess"],
    queryFn: (): Promise<DesktopPhoneAccessState | null> =>
      bridge ? bridge.state() : Promise.resolve(null),
    enabled: Boolean(bridge),
  });
}

function pairedPhonesQuery(userId: string | null, enabled: boolean) {
  return queryOptions({
    queryKey: [`user:${userId ?? ""}`, "pairedPhones"],
    queryFn: (): Promise<PairedPhoneSession[]> => listPairedPhones(),
    enabled,
  });
}

export function PhonePairingSettings() {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const userId = useQueryUserId();
  const bridge = desktopBridge()?.phoneAccess;
  const accessQuery = phoneAccessQuery(userId);
  const accessRead = useQuery(accessQuery);
  const access = accessRead.data ?? null;

  const phonesQuery = pairedPhonesQuery(userId, access !== null);
  const phonesRead = useQuery(phonesQuery);
  const phones = phonesRead.data ?? [];

  const [selectedMode, setSelectedMode] = useState<DesktopPhoneAccessMode | null>(null);
  const [httpsDraft, setHttpsDraft] = useState<string | null>(null);
  const [httpsError, setHttpsError] = useState<string | null>(null);
  const [relayDraft, setRelayDraft] = useState<string | null>(null);
  const [relayError, setRelayError] = useState<string | null>(null);
  const [pairingDialog, setPairingDialog] = useState<{
    url: string;
    origin: string | null;
    isLan: boolean;
  } | null>(null);
  const [copiedLink, copyLink] = useCopyText();

  const effectiveMode: DesktopPhoneAccessMode = selectedMode ?? access?.mode ?? "off";
  const effectiveHttpsDraft = httpsDraft ?? access?.httpsOrigin ?? "";
  const effectiveRelayDraft = relayDraft ?? access?.relayUrl ?? "";
  // Older desktop releases have no relay: there, away from home means your own https:// address.
  const hasRelay = Boolean(bridge?.relayPairingLink);
  const away = effectiveMode === "relay" || effectiveMode === "https";

  const updateAccess = useSave({
    save: async (config: DesktopPhoneAccessConfig) => {
      if (!bridge) return;
      const leavingRelay = access?.mode === "relay" && config.mode !== "relay";
      const problem = (await bridge.update(config))?.problem;
      if (problem === "no-keychain") {
        throw new Error(t`Away from home needs this computer’s keychain to keep its keys.`);
      }
      if (problem === "relay-unreachable") {
        throw new Error(
          t`Away from home is not available right now. Check this computer’s internet connection and try again later.`,
        );
      }
      // Phones paired through the relay cannot use any other way in.
      if (config.mode === "off" || leavingRelay) {
        await revokeAllPairedPhones();
      }
      setSelectedMode(null);
      setHttpsError(null);
    },
    stale: [accessQuery.queryKey, phonesQuery.queryKey],
    onSaved: () => {
      toast.success(t`Saved`);
    },
    onFailed: () => {
      setSelectedMode(null);
    },
    failed: t`Could not update phone access`,
  });

  const createCode = useSave({
    save: async () => {
      const relay = access?.mode === "relay" ? bridge?.relayPairingLink : undefined;
      if (!access || (!relay && !access.reachableOrigin)) return;
      const { code } = await createPhonePairingCode();
      const url = relay ? await relay(code) : buildPhonePairingUrl(access.reachableOrigin!, code);
      if (!url) throw new Error(t`Could not create a pairing link`);
      setPairingDialog({
        url,
        origin: access.reachableOrigin,
        isLan: access.mode === "lan",
      });
    },
    failed: t`Could not create a pairing code`,
  });

  const revokePhone = useSave({
    save: async (sessionId: string) => {
      // First, so a live connection ends even if the server cannot be asked.
      await bridge?.revoke?.(sessionId);
      await revokePairedPhone(sessionId);
    },
    stale: [phonesQuery.queryKey],
    onSaved: () => {
      toast.success(t`Phone disconnected`);
    },
    failed: t`Could not disconnect phone`,
  });

  if (!bridge || !access) return null;

  const busy = updateAccess.pending || createCode.pending || revokePhone.pending;

  function onModeSelect(next: DesktopPhoneAccessMode) {
    setHttpsError(null);
    setRelayError(null);
    if (next === "https") {
      setSelectedMode("https");
      return;
    }
    setSelectedMode(next);
    if (next !== access?.mode) {
      updateAccess.run({ mode: next });
    }
  }

  function onSaveHttps() {
    const normalized = normalizeHttpsOrigin(effectiveHttpsDraft);
    if (!normalized) {
      setHttpsError(t`Enter an https:// address, such as https://mac.tail1234.ts.net`);
      return;
    }
    setHttpsError(null);
    updateAccess.run({ mode: "https", origin: normalized });
  }

  function onSaveRelay() {
    const typed = effectiveRelayDraft.trim();
    const relayUrl = typed ? normalizeRelayUrl(typed) : null;
    if (typed && !relayUrl) {
      setRelayError(t`Enter a wss:// address`);
      return;
    }
    setRelayError(null);
    updateAccess.run(relayUrl ? { mode: "relay", relayUrl } : { mode: "relay" });
  }

  function onCopyLink() {
    if (!pairingDialog) return;
    void copyLink(pairingDialog.url);
  }

  function closePairingDialog() {
    setPairingDialog(null);
    void queryClient.invalidateQueries({ queryKey: phonesQuery.queryKey });
  }

  return (
    <>
      <SettingsGroup title={<Trans>Phone access</Trans>} data-testid="phone-pairing-settings">
        <SettingsRow
          label={<Trans>Allow phones to connect</Trans>}
          description={
            effectiveMode === "off" ? (
              <Trans>Only this computer can reach your local server.</Trans>
            ) : effectiveMode === "lan" ? (
              <Trans>Phones on the same Wi-Fi can connect over plain HTTP.</Trans>
            ) : effectiveMode === "relay" ? (
              <Trans>Phones connect from anywhere, encrypted, while this computer is awake.</Trans>
            ) : (
              <Trans>
                Route an HTTPS address to 127.0.0.1:{access.localPort}, such as{" "}
                <code className="font-mono">tailscale serve --bg {access.localPort}</code>.
              </Trans>
            )
          }
          control={
            <ToggleGroup
              variant="segmented"
              size="sm"
              spacing={1}
              className="grid grid-cols-3"
              aria-label={t`Phone access mode`}
              value={[away && hasRelay ? "relay" : effectiveMode]}
              onValueChange={(values) => {
                const next = values[0] as DesktopPhoneAccessMode | undefined;
                if (next) onModeSelect(next);
              }}
            >
              <ToggleGroupItem value="off" disabled={busy}>
                <Trans>Off</Trans>
              </ToggleGroupItem>
              <ToggleGroupItem value="lan" disabled={busy}>
                <Trans>Same network</Trans>
              </ToggleGroupItem>
              <ToggleGroupItem value={hasRelay ? "relay" : "https"} disabled={busy}>
                <Trans>Away from home</Trans>
              </ToggleGroupItem>
            </ToggleGroup>
          }
        >
          {away && !hasRelay ? (
            <div className="mt-3">
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Input
                    size="default"
                    type="url"
                    aria-label={t`HTTPS server address`}
                    placeholder="https://mac.tail1234.ts.net"
                    value={effectiveHttpsDraft}
                    disabled={busy}
                    onChange={(event) => {
                      setHttpsDraft(event.target.value);
                      setHttpsError(null);
                    }}
                  />
                  <Button variant="secondary" size="default" disabled={busy} onClick={onSaveHttps}>
                    <Trans>Save</Trans>
                  </Button>
                </div>
                {httpsError ? <FieldError>{httpsError}</FieldError> : null}
              </div>
            </div>
          ) : null}
          {away && hasRelay ? (
            <Disclosure
              className="mt-3"
              contentClassName="space-y-2 pt-2"
              summaryClassName="text-body-sm text-muted-foreground"
              summary={<Trans>Advanced</Trans>}
              defaultOpen={effectiveMode === "https" || Boolean(access.relayUrl)}
            >
              <div className="space-y-2">
                <p className="text-body-sm text-muted-foreground">
                  <Trans>HTTPS server address</Trans>
                </p>
                <div className="flex items-center gap-2">
                  <Input
                    size="default"
                    type="url"
                    aria-label={t`HTTPS server address`}
                    placeholder="https://mac.tail1234.ts.net"
                    value={effectiveHttpsDraft}
                    disabled={busy}
                    onChange={(event) => {
                      setHttpsDraft(event.target.value);
                      setHttpsError(null);
                    }}
                  />
                  <Button variant="secondary" size="default" disabled={busy} onClick={onSaveHttps}>
                    <Trans>Save</Trans>
                  </Button>
                </div>
                {httpsError ? <FieldError>{httpsError}</FieldError> : null}
              </div>
              <p className="text-body-sm text-muted-foreground">
                <Trans>Relay address</Trans>
              </p>
              <div className="flex items-center gap-2">
                <Input
                  size="default"
                  type="url"
                  aria-label={t`Relay address`}
                  placeholder={DEFAULT_PHONE_RELAY_URL}
                  value={effectiveRelayDraft}
                  disabled={busy}
                  onChange={(event) => {
                    setRelayDraft(event.target.value);
                    setRelayError(null);
                  }}
                />
                <Button variant="secondary" size="default" disabled={busy} onClick={onSaveRelay}>
                  <Trans>Save</Trans>
                </Button>
              </div>
              {relayError ? <FieldError>{relayError}</FieldError> : null}
            </Disclosure>
          ) : null}
        </SettingsRow>

        {access.mode === "lan" && !access.reachableOrigin ? (
          <div className="px-4 py-3">
            <Notice tone="warning">
              {access.lanOrigin ? (
                <div className="flex items-center justify-between gap-3">
                  <span>
                    <Trans>
                      Your computer joined a local network. Restart the local server to allow
                      phones.
                    </Trans>
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onClick={() => updateAccess.run({ mode: "lan" })}
                  >
                    <Trans>Restart server</Trans>
                  </Button>
                </div>
              ) : (
                <Trans>
                  No local network IP was found. Connect this computer to Wi-Fi or Ethernet.
                </Trans>
              )}
            </Notice>
          </div>
        ) : null}

        {access.mode === "relay" || (access.mode !== "off" && access.reachableOrigin) ? (
          <SettingsRow
            label={<Trans>Pair a phone</Trans>}
            description={access.reachableOrigin ?? undefined}
            control={
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => createCode.run(undefined)}
              >
                <QrCodeIcon data-icon="inline-start" />
                <Trans>Pair phone</Trans>
              </Button>
            }
          />
        ) : null}

        {phonesRead.isError ? (
          <div className="px-4 py-3">
            <Notice tone="warning">
              <div className="flex items-center justify-between gap-3">
                <span>
                  <Trans>Could not load paired phones.</Trans>
                </span>
                <Button variant="secondary" size="sm" onClick={() => void phonesRead.refetch()}>
                  <Trans>Retry</Trans>
                </Button>
              </div>
            </Notice>
          </div>
        ) : null}

        {phones.map((phone) => (
          <SettingsRow
            key={phone.sessionId}
            label={
              <span className="inline-flex items-center gap-2">
                <Smartphone className="size-4 text-muted-foreground" />
                <span>{phone.deviceName}</span>
              </span>
            }
            description={
              phone.ipAddress && phone.ipAddress !== PHONE_CHANNEL_CLIENT_IP
                ? t`Connected from ${phone.ipAddress}`
                : t`Paired phone`
            }
            control={
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                aria-label={t`Disconnect ${phone.deviceName}`}
                disabled={busy}
                onClick={() => revokePhone.run(phone.sessionId)}
              >
                <Trash2 />
              </Button>
            }
          />
        ))}
      </SettingsGroup>

      <Dialog
        open={pairingDialog !== null}
        onOpenChange={(open) => {
          if (!open) closePairingDialog();
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogTitle>
            <Trans>Pair a phone</Trans>
          </DialogTitle>
          <DialogDescription>
            {pairingDialog?.isLan ? (
              <Trans>
                Scan with your phone on the same Wi-Fi. This code works once and expires in 5
                minutes.
              </Trans>
            ) : pairingDialog?.origin === null ? (
              <Trans>Scan with your phone. This code works once and expires in 5 minutes.</Trans>
            ) : (
              <Trans>
                Scan with your phone to connect over HTTPS. This code works once and expires in 5
                minutes.
              </Trans>
            )}
          </DialogDescription>
          {pairingDialog ? (
            <div className="flex flex-col items-center gap-4 pt-2">
              <QrCode value={pairingDialog.url} label={t`Phone pairing QR code`} size={180} />
              {pairingDialog.origin ? (
                <p className="w-full truncate text-center font-mono text-body-sm text-muted-foreground">
                  {pairingDialog.origin}
                </p>
              ) : null}
              <div className="flex w-full justify-end gap-2">
                <Button variant="secondary" size="default" onClick={onCopyLink}>
                  <Copy data-icon="inline-start" />
                  {copiedLink ? <Trans>Copied</Trans> : <Trans>Copy link</Trans>}
                </Button>
                <Button variant="default" size="default" onClick={closePairingDialog}>
                  <Trans>Done</Trans>
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
