import { ACCOUNT_EXPORT_MAX_PASSPHRASE } from "@lares/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldError,
  FieldLabel,
  Input,
} from "@lares/ui-web";
import { Trans } from "@lingui/react/macro";
import { useState } from "react";

/** Asked when the chosen export holds passwords and keys. */
export function PassphraseDialog({
  wrong,
  onClose,
  onSubmit,
}: {
  wrong: boolean;
  onClose: () => void;
  /** Null imports everything else. */
  onSubmit: (passphrase: string | null) => void;
}) {
  const [passphrase, setPassphrase] = useState("");
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            <Trans>Unlock passwords and keys</Trans>
          </DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (passphrase) onSubmit(passphrase);
          }}
        >
          <Field>
            <FieldLabel htmlFor="account-import-passphrase">
              <Trans>Passphrase</Trans>
            </FieldLabel>
            <Input
              id="account-import-passphrase"
              type="password"
              autoComplete="off"
              autoFocus
              maxLength={ACCOUNT_EXPORT_MAX_PASSPHRASE}
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
            />
            {wrong ? (
              <FieldError>
                <Trans>That passphrase is not right.</Trans>
              </FieldError>
            ) : null}
          </Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onSubmit(null)}>
              <Trans>Import without them</Trans>
            </Button>
            <Button type="submit" disabled={!passphrase}>
              <Trans>Import</Trans>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
