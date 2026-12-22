import { bestEffort } from "@lares/logging/best-effort";
import { Button, Dialog, DialogContent, DialogFooter, DialogTitle } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { desktopBridge } from "../../lib/platform/desktop";
import type { SettingsSection } from "../../pages/shell/shell-overlay-url";
import type { Highlight } from "./catalog";
import { whatsNewFor } from "./catalog";

type OpenSettings = (section: SettingsSection) => void;

/** Shown once, on the first launch after the desktop app updates. */
export function WhatsNewOnUpdate({ onOpenSettings }: { onOpenSettings: OpenSettings }) {
  const bridge = desktopBridge()?.whatsNew;
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    if (bridge) {
      void bestEffort(
        "read what's new",
        bridge.pending().then((pending) => {
          if (current) setVersion(pending);
        }),
      );
    }
    return () => {
      current = false;
    };
  }, [bridge]);
  if (!version) return null;
  return (
    <WhatsNewDialog
      version={version}
      onOpenSettings={onOpenSettings}
      onClose={() => {
        setVersion(null);
        // Unsaved, it only shows again at the next launch.
        if (bridge) void bestEffort("record what's new as seen", bridge.seen());
      }}
    />
  );
}

export function WhatsNewDialog({
  version,
  onClose,
  onOpenSettings,
}: {
  version: string;
  onClose: () => void;
  onOpenSettings: OpenSettings;
}) {
  const done = useRef<HTMLButtonElement>(null);
  const highlights = whatsNewFor(version);
  // An older server's page can know less than the app that is showing it.
  if (!highlights) return null;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        initialFocus={done}
        className="max-h-[calc(100%-2rem)] overflow-y-auto"
      >
        <DialogTitle>
          <Trans>What's new in {version}</Trans>
        </DialogTitle>
        <ul className="flex flex-col gap-1">
          {highlights.map((highlight) => (
            <HighlightRow
              key={highlight.title.id}
              highlight={highlight}
              onOpen={(section) => {
                onClose();
                onOpenSettings(section);
              }}
            />
          ))}
        </ul>
        <DialogFooter>
          <Button ref={done} onClick={onClose}>
            <Trans>Got it</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HighlightRow({ highlight, onOpen }: { highlight: Highlight; onOpen: OpenSettings }) {
  const { t } = useLingui();
  const { opens } = highlight;
  const text = (
    <span className="min-w-0 flex-1">
      <span className="block font-medium">{t(highlight.title)}</span>
      <span className="block text-muted-foreground">{t(highlight.line)}</span>
    </span>
  );
  return (
    <li>
      {opens ? (
        <button
          type="button"
          onClick={() => onOpen(opens)}
          className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-1.5 text-start outline-none hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {text}
          <ChevronRight
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
          />
        </button>
      ) : (
        <div className="py-1.5">{text}</div>
      )}
    </li>
  );
}
