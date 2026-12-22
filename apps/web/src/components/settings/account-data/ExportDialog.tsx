import { ACCOUNT_EXPORT_MAX_PASSPHRASE, ACCOUNT_EXPORT_MIN_PASSPHRASE } from "@lares/contracts";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  Input,
} from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useState } from "react";

/** What to put in the export; passwords and keys only under a passphrase typed twice. */
export function ExportDialog({
  onClose,
  onExport,
}: {
  onClose: () => void;
  onExport: (passphrase: string | null) => void;
}) {
  const { t } = useLingui();
  const [withSecrets, setWithSecrets] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [repeat, setRepeat] = useState("");
  const short = passphrase.length < ACCOUNT_EXPORT_MIN_PASSPHRASE;
  const differs = repeat !== "" && repeat !== passphrase;
  const ready = !withSecrets || (!short && repeat === passphrase);
  const minimum = ACCOUNT_EXPORT_MIN_PASSPHRASE;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            <Trans>Export data</Trans>
          </DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) onExport(withSecrets ? passphrase : null);
          }}
        >
          <Field orientation="horizontal">
            <Checkbox
              id="account-export-secrets"
              checked={withSecrets}
              data-testid="account-export-secrets"
              onCheckedChange={(checked) => setWithSecrets(checked)}
            />
            <FieldLabel htmlFor="account-export-secrets">
              <Trans>Include passwords and keys</Trans>
            </FieldLabel>
          </Field>
          {withSecrets ? (
            <>
              <Field>
                <FieldLabel htmlFor="account-export-passphrase">
                  <Trans>Passphrase</Trans>
                </FieldLabel>
                <Input
                  id="account-export-passphrase"
                  type="password"
                  autoComplete="new-password"
                  autoFocus
                  maxLength={ACCOUNT_EXPORT_MAX_PASSPHRASE}
                  value={passphrase}
                  onChange={(event) => setPassphrase(event.target.value)}
                />
                <FieldDescription>
                  {t`At least ${minimum} characters. You need it to import, and it can't be recovered.`}
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="account-export-repeat">
                  <Trans>Repeat passphrase</Trans>
                </FieldLabel>
                <Input
                  id="account-export-repeat"
                  type="password"
                  autoComplete="new-password"
                  maxLength={ACCOUNT_EXPORT_MAX_PASSPHRASE}
                  value={repeat}
                  onChange={(event) => setRepeat(event.target.value)}
                />
                {differs ? (
                  <FieldError>
                    <Trans>The passphrases don't match.</Trans>
                  </FieldError>
                ) : null}
              </Field>
            </>
          ) : null}
          <DialogFooter>
            <Button type="submit" disabled={!ready} data-testid="account-export-confirm">
              <Trans>Export</Trans>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
