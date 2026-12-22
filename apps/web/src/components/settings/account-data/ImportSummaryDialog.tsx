import type { AccountImportResult } from "@lares/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  SectionHeading,
} from "@lares/ui-web";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";
import { lazy, Suspense, useState } from "react";

// The hardware picker and its model catalog load only for someone who had local models.
const LocalModelSetup = lazy(async () => ({
  default: (await import("../../../pages/model-settings/local-model-setup")).LocalModelSetup,
}));

/** Whether an import left anything for the person to do. */
export function needsAction(result: AccountImportResult): boolean {
  const { actions } = result;
  return Boolean(
    actions &&
      (actions.signIn.length ||
        actions.addKeys.length ||
        actions.messaging.length ||
        actions.localModels.length ||
        actions.folders.length ||
        actions.allowRulesLeftOut),
  );
}

/** What came over, and what has to be set up again on this computer. */
export function ImportSummaryDialog({
  result,
  onClose,
}: {
  result: AccountImportResult;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const [choosingModel, setChoosingModel] = useState(false);
  const { summary, actions } = result;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="account-import-summary">
        <DialogHeader>
          <DialogTitle>
            <Trans>Imported</Trans>
          </DialogTitle>
        </DialogHeader>
        <div className="max-h-[60dvh] space-y-4 overflow-y-auto text-body">
          {summary ? (
            <p className="flex flex-wrap gap-x-4 text-muted-foreground">
              <span>
                <Plural value={summary.bots} one="# bot" other="# bots" />
              </span>
              <span>
                <Plural value={summary.chats} one="# chat" other="# chats" />
              </span>
              <span>
                <Plural value={summary.files} one="# file" other="# files" />
              </span>
              <span>
                <Plural value={summary.pages} one="# page" other="# pages" />
              </span>
              <span>
                <Plural value={summary.routines} one="# routine" other="# routines" />
              </span>
              <span>
                <Plural value={summary.tables} one="# table" other="# tables" />
              </span>
              <span>
                <Plural
                  value={summary.secrets}
                  one="# password or key"
                  other="# passwords and keys"
                />
              </span>
            </p>
          ) : null}
          <Names title={t`Sign in again`} names={actions?.signIn} />
          <Names title={t`Add these keys again`} names={actions?.addKeys} />
          <Names title={t`Reconnect messaging`} names={actions?.messaging} />
          <Names title={t`Choose these folders again`} names={actions?.folders} />
          <Names title={t`Download these local models`} names={actions?.localModels}>
            {choosingModel ? (
              <Suspense>
                <LocalModelSetup makeDefault={false} onConnected={() => setChoosingModel(false)} />
              </Suspense>
            ) : (
              <Button variant="secondary" size="sm" onClick={() => setChoosingModel(true)}>
                <Trans>Choose a model</Trans>
              </Button>
            )}
          </Names>
          {summary?.routines ? (
            <p>
              <Trans>Routines are paused. Turn on the ones you want.</Trans>
            </p>
          ) : null}
          {actions?.allowRulesLeftOut ? (
            <p>
              <Trans>Bots will ask again for actions you had always allowed.</Trans>
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button onClick={onClose}>
            <Trans>Done</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Names({
  title,
  names,
  children,
}: {
  title: string;
  names: string[] | undefined;
  children?: ReactNode;
}) {
  if (!names?.length) return null;
  return (
    <section className="space-y-1">
      <SectionHeading as="h3" variant="label">
        {title}
      </SectionHeading>
      <ul className="text-muted-foreground">
        {names.map((name, index) => (
          <li key={index}>{name}</li>
        ))}
      </ul>
      {children}
    </section>
  );
}
