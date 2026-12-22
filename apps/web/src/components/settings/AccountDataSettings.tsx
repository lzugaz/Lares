import type { AccountImportResult } from "@lares/contracts";
import {
  ACCOUNT_IMPORT_PASSPHRASE_CODES,
  ACCOUNT_IMPORT_PASSPHRASE_HEADER,
  ACCOUNT_IMPORT_SKIP_SECRETS_HEADER,
  isIdentityConfirmationRequired,
} from "@lares/contracts";
import { Button, Spinner, toast } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRef, useState } from "react";
import { reportClientError } from "../../lib/platform/monitoring";
import { useSave } from "../../lib/query/query";
import { recheckSessionOnUnauthorized } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";
import { useIdentityConfirmation } from "../account/ConfirmIdentityDialog";
import { ExportDialog } from "./account-data/ExportDialog";
import { ImportSummaryDialog, needsAction } from "./account-data/ImportSummaryDialog";
import { PassphraseDialog } from "./account-data/PassphraseDialog";
import { SettingsRow } from "./SettingsRows";

/** A passphrase encrypts an export's passwords and keys; `undefined` leaves them out. */
type Transfer =
  | { action: "export"; passphrase: string | null }
  | { action: "import"; file: File; passphrase?: string | null };

class PassphraseNeeded extends Error {
  constructor(readonly wrong: boolean) {
    super("passphrase");
  }
}

export function AccountDataSettings({
  onImported,
  onImportAgent,
  standalone,
}: {
  onImported?: () => Promise<void>;
  onImportAgent?: () => void;
  standalone?: "export" | "import";
}) {
  const { t } = useLingui();
  const { withIdentityConfirmation, identityDialog } = useIdentityConfirmation();
  const fileInput = useRef<HTMLInputElement>(null);
  const [choosingExport, setChoosingExport] = useState(false);
  const [locked, setLocked] = useState<{ file: File; wrong: boolean } | null>(null);
  const [imported, setImported] = useState<AccountImportResult | null>(null);
  const transfer = useSave({
    save: async (input: Transfer, rpc) => {
      if (input.action === "export") {
        const { token } = await withIdentityConfirmation(() => rpc.export.accountToken());
        if (input.passphrase === null) downloadByLink(token);
        else
          downloadByForm(token, input.passphrase, (message) =>
            toast.error(message || t`Could not continue`),
          );
        return null;
      }
      const headers: Record<string, string> = { "content-type": "application/zip" };
      if (input.passphrase)
        headers[ACCOUNT_IMPORT_PASSPHRASE_HEADER] = encodeURIComponent(input.passphrase);
      if (input.passphrase === null) headers[ACCOUNT_IMPORT_SKIP_SECRETS_HEADER] = "1";
      let response: Response;
      try {
        response = await fetch("/api/account/import", {
          method: "POST",
          headers,
          credentials: "include",
          body: input.file,
        });
      } catch {
        throw new Error(t`Could not reach the server`);
      }
      recheckSessionOnUnauthorized(response.status);
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: unknown;
          code?: unknown;
        } | null;
        const code = ACCOUNT_IMPORT_PASSPHRASE_CODES.find((known) => known === body?.code);
        if (code) throw new PassphraseNeeded(code === "passphrase_wrong");
        throw new Error(typeof body?.error === "string" ? body.error : t`Could not continue`);
      }
      const result = (await response.json()) as AccountImportResult;
      // The import worked; a failed refresh only delays the new Spaces, so report it, don't fail.
      await onImported?.().catch((error: unknown) =>
        reportClientError(error, "account.import.refresh"),
      );
      return result;
    },
    onSaved: (result) => {
      if (!result) return;
      if (needsAction(result)) setImported(result);
      else toast.success(t`Imported`);
    },
    onFailed: (error, input) => {
      if (error instanceof PassphraseNeeded && input.action === "import")
        setLocked({ file: input.file, wrong: error.wrong });
      else if (!isIdentityConfirmationRequired(error))
        toast.error(errorText(error, t`Could not continue`));
    },
  });
  const pending = transfer.pending ? transfer.input?.action : null;

  function start(input: Transfer) {
    if (pending) return;
    transfer.run(input);
  }

  const dialogs = (
    <>
      {choosingExport ? (
        <ExportDialog
          onClose={() => setChoosingExport(false)}
          onExport={(passphrase) => {
            setChoosingExport(false);
            start({ action: "export", passphrase });
          }}
        />
      ) : null}
      {locked ? (
        <PassphraseDialog
          wrong={locked.wrong}
          onClose={() => setLocked(null)}
          onSubmit={(passphrase) => {
            setLocked(null);
            start({ action: "import", file: locked.file, passphrase });
          }}
        />
      ) : null}
      {imported ? (
        <ImportSummaryDialog result={imported} onClose={() => setImported(null)} />
      ) : null}
      {identityDialog}
    </>
  );

  const exportButton = (
    <Button
      variant={standalone ? "default" : "secondary"}
      size={standalone ? "default" : "sm"}
      aria-label={t`Export data`}
      data-testid="account-export"
      disabled={pending !== null}
      aria-busy={pending === "export"}
      onClick={() => setChoosingExport(true)}
    >
      {pending === "export" ? <Spinner aria-hidden /> : null}
      <Trans>Export</Trans>
    </Button>
  );
  if (standalone === "export")
    return (
      <>
        {exportButton}
        {dialogs}
      </>
    );
  const importControl = (
    <>
      <Button
        variant={standalone ? "default" : "secondary"}
        size={standalone ? "default" : "sm"}
        aria-label={t`Import data`}
        data-testid="account-import"
        disabled={pending !== null}
        aria-busy={pending === "import"}
        onClick={() => fileInput.current?.click()}
      >
        {pending === "import" ? <Spinner aria-hidden /> : null}
        <Trans>Import</Trans>
      </Button>
      <input
        ref={fileInput}
        type="file"
        accept=".zip,application/zip"
        hidden
        data-testid="account-import-file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) start({ action: "import", file });
        }}
      />
    </>
  );
  if (standalone === "import")
    return (
      <>
        {importControl}
        {dialogs}
      </>
    );
  return (
    <>
      <SettingsRow
        label={<Trans>Your data</Trans>}
        control={
          <>
            {exportButton}
            {importControl}
          </>
        }
      />
      {onImportAgent ? (
        <SettingsRow
          label={<Trans>Agent from another app</Trans>}
          control={
            <Button
              variant="secondary"
              size="sm"
              aria-label={t`Import an agent`}
              data-testid="agent-import-open"
              disabled={pending !== null}
              onClick={onImportAgent}
            >
              <Trans>Import</Trans>
            </Button>
          }
        />
      ) : null}
      {dialogs}
    </>
  );
}

/** A download link, not a fetch, so the browser or Electron saves the stream natively. */
function downloadByLink(token: string) {
  const link = document.createElement("a");
  link.href = `/api/account/export?token=${encodeURIComponent(token)}`;
  link.download = "";
  link.click();
}

/**
 * The same download as a form post, so the passphrase travels in the body and never in a URL.
 * It targets a hidden frame, where a refusal cannot replace the app.
 */
function downloadByForm(token: string, passphrase: string, refused: (message?: string) => void) {
  const name = "account-export";
  let frame = document.querySelector<HTMLIFrameElement>(`iframe[name="${name}"]`);
  if (!frame) {
    frame = document.createElement("iframe");
    frame.name = name;
    frame.hidden = true;
    document.body.append(frame);
  }
  const target = frame;
  // A download never loads into the frame; only a refusal's JSON does.
  target.onload = () => {
    const text = target.contentDocument?.body?.textContent;
    if (!text) return;
    let message: string | undefined;
    try {
      message = (JSON.parse(text) as { error?: string }).error;
    } catch {}
    refused(message);
  };
  const form = document.createElement("form");
  form.method = "post";
  form.action = "/api/account/export";
  form.target = name;
  for (const [field, value] of Object.entries({ token, passphrase })) {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = field;
    input.value = value;
    form.append(input);
  }
  document.body.append(form);
  form.submit();
  form.remove();
}
