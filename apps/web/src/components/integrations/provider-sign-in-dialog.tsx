import type { McpServer, McpSourcePreset } from "@lares/contracts";
import { mcpOAuthIssuerHint } from "@lares/core";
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
} from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import { useEffect, useId, useState } from "react";
import {
  cancelBrowserSignIn,
  connectMcpEndpoint,
  mcpOAuthClientRedirectUri,
} from "../../lib/integrations/mcp-connect";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { McpOAuthClientSetup, McpRedirectUriField } from "./McpOAuthClientSetup";
import { PluginLogo } from "./plugin-marketplace";

type Provider = NonNullable<McpSourcePreset["provider"]>;

/** Sets up a company's client once, then signs in to each of its services with a click. */
export function ProviderSignInDialog({
  provider,
  presets,
  connected,
  botId,
  onClose,
}: {
  provider: Provider;
  /** The company's services, the one asked for first. */
  presets: McpSourcePreset[];
  /** Endpoints that are signed in. */
  connected: ReadonlySet<string>;
  botId?: string;
  onClose: () => void;
}) {
  const [settingUp, setSettingUp] = useState(!provider.ready);
  useEffect(() => cancelBrowserSignIn, []);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
      >
        {settingUp ? (
          <ProviderSetup
            provider={provider}
            onCancel={onClose}
            onSaved={() => setSettingUp(false)}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{provider.name}</DialogTitle>
            </DialogHeader>
            <ul className="divide-y">
              {presets.map((preset) => (
                <ServiceRow
                  key={preset.id}
                  preset={preset}
                  connected={Boolean(preset.url && connected.has(preset.url))}
                  botId={botId}
                />
              ))}
            </ul>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setSettingUp(true)}>
                <Trans>Set up again</Trans>
              </Button>
              <Button variant="secondary" onClick={onClose}>
                <Trans>Done</Trans>
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ServiceRow({
  preset,
  connected,
  botId,
}: {
  preset: McpSourcePreset;
  connected: boolean;
  botId?: string;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const signIn = useSave({
    save: async (endpoint: string) =>
      connectMcpEndpoint({ name: preset.name, endpoint, ...(botId ? { botId } : {}) }),
    stale: [queries.mcp.key(), queries.capabilities.key()],
  });
  return (
    <li className="flex flex-wrap items-center gap-3 py-2.5">
      <PluginLogo name={preset.name} logo={preset.logo} site={preset.site} />
      <span className="min-w-0 flex-1 truncate text-body">{preset.name}</span>
      {connected ? (
        <span className="text-body-sm text-muted-foreground">
          <Trans>Connected</Trans>
        </span>
      ) : signIn.pending ? (
        <Button size="sm" variant="secondary" onClick={cancelBrowserSignIn}>
          <Trans>Cancel</Trans>
        </Button>
      ) : (
        <Button
          size="sm"
          aria-label={t`Connect ${preset.name}`}
          onClick={() => preset.url && signIn.run(preset.url)}
        >
          <Trans>Connect</Trans>
        </Button>
      )}
      {signIn.pending ? (
        <p className="w-full text-body-sm text-muted-foreground">
          <Trans>Finish in your browser.</Trans>
        </p>
      ) : signIn.error ? (
        <FieldError className="w-full">{errorText(signIn.error, t`Could not sign in`)}</FieldError>
      ) : null}
    </li>
  );
}

/** Walks through creating the company's client, then keeps it for every service. */
function ProviderSetup({
  provider,
  onCancel,
  onSaved,
}: {
  provider: Provider;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const id = useId();
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const { name } = provider;
  const save = useSave({
    save: (input: { clientId: string; clientSecret: string }, client) =>
      client.mcp.setUpProvider({ issuer: provider.issuer, ...input }),
    stale: [queries.mcp.key(), queries.capabilities.key()],
    onSaved,
  });
  const ready = Boolean(clientId.trim() && clientSecret.trim());
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) save.run({ clientId: clientId.trim(), clientSecret: clientSecret.trim() });
      }}
    >
      <DialogHeader>
        <DialogTitle>
          <Trans>Set up {name} once</Trans>
        </DialogTitle>
      </DialogHeader>
      <ol className="list-decimal space-y-1 ps-5 text-body-sm">
        <li>
          <Trans>Copy the redirect URI, then open {name}'s setup page.</Trans>
        </li>
        <li>
          <Trans>Add it under Authorized redirect URIs and create the client.</Trans>
        </li>
        <li>
          <Trans>Paste the client ID and secret it shows you.</Trans>
        </li>
      </ol>
      <FieldGroup>
        <McpRedirectUriField
          id={`${id}-redirect`}
          value={mcpOAuthClientRedirectUri(provider.issuer)}
        />
        <Button
          type="button"
          variant="secondary"
          nativeButton={false}
          render={
            <a
              href={mcpOAuthIssuerHint(provider.issuer)?.helpUrl}
              target="_blank"
              rel="noreferrer"
            />
          }
        >
          <Trans>Open {name} setup</Trans>
          <ArrowUpRight aria-hidden="true" />
        </Button>
        <Field>
          <FieldLabel htmlFor={`${id}-client`}>
            <Trans>Client ID</Trans>
          </FieldLabel>
          <Input
            id={`${id}-client`}
            autoComplete="off"
            spellCheck={false}
            value={clientId}
            onChange={(event) => {
              save.reset();
              setClientId(event.target.value);
            }}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-secret`}>
            <Trans>Client secret</Trans>
          </FieldLabel>
          <Input
            id={`${id}-secret`}
            type="password"
            autoComplete="new-password"
            value={clientSecret}
            onChange={(event) => {
              save.reset();
              setClientSecret(event.target.value);
            }}
          />
          {save.error ? <FieldError>{errorText(save.error, t`Could not save`)}</FieldError> : null}
        </Field>
      </FieldGroup>
      <DialogFooter>
        <Button type="button" variant="secondary" disabled={save.pending} onClick={onCancel}>
          <Trans>Cancel</Trans>
        </Button>
        <Button type="submit" disabled={!ready || save.pending}>
          <Trans>Continue</Trans>
        </Button>
      </DialogFooter>
    </form>
  );
}

/** The client a chat's server still needs: its company's for every service, or its own. */
export function McpServerClientSetup({
  server,
  onSaved,
  onCancel,
}: {
  server: McpServer;
  onSaved: () => Promise<unknown>;
  onCancel: () => void;
}) {
  const queries = useSpaceQueries();
  const presets = useQuery(queries.capabilities.sourcePresets.queryOptions());
  if (presets.isPending) return null;
  const provider = presets.data?.find(({ url }) => url === server.endpoint)?.provider;
  if (!provider)
    return <McpOAuthClientSetup server={server} onSaved={onSaved} onCancel={onCancel} />;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
      >
        <ProviderSetup
          provider={provider}
          onCancel={onCancel}
          onSaved={() => {
            onCancel();
            void onSaved();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
