import { callChat } from "@lares/core";
import { Button, cn } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { Monitor, MonitorOff } from "lucide-react";
import type { CallState } from "../../lib/calls/call-session";
import { startScreenShare, stopScreenShare, useScreenShare } from "../../lib/calls/screen-share";
import { useQueryUserId } from "../../lib/query/query";

/** Share your screen into this call. Hidden where the browser cannot capture one. */
export function ScreenShareButton({ call }: { call: CallState }) {
  const { t } = useLingui();
  const share = useScreenShare();
  if (!navigator.mediaDevices?.getDisplayMedia) return null;
  const sharing = share.status === "sharing";
  return (
    <Button
      variant={sharing ? "default" : "secondary"}
      size="icon-lg"
      className="size-14 rounded-full md:size-12"
      aria-label={sharing ? t`Stop sharing screen` : t`Share screen`}
      aria-pressed={sharing}
      disabled={share.status === "starting"}
      onClick={() => (sharing ? stopScreenShare() : void startScreenShare(callChat(call)))}
    >
      {sharing ? <MonitorOff className="size-5" /> : <Monitor className="size-5" />}
    </Button>
  );
}

/** Who is sharing, and why a share did not start. Always visible while a screen is going out. */
export function ScreenShareStatus({ className }: { className?: string }) {
  const share = useScreenShare();
  const me = useQueryUserId();
  const others = share.others.filter((id) => id !== me);
  if (share.status === "sharing")
    return (
      <p
        role="status"
        data-testid="screen-share-indicator"
        className={cn(
          "flex items-center justify-center gap-2 rounded-md border border-destructive px-3 py-1.5 text-body text-destructive",
          className,
        )}
      >
        <span aria-hidden="true" className="size-2 animate-pulse rounded-full bg-destructive" />
        <Trans>Sharing screen</Trans>
        <Button variant="ghost" size="xs" onClick={() => stopScreenShare()}>
          <Trans>Stop</Trans>
        </Button>
      </p>
    );
  if (share.notice)
    return (
      <p role="status" className={cn("text-center text-body text-muted-foreground", className)}>
        {share.notice}
      </p>
    );
  if (others.length)
    return (
      <p
        role="status"
        data-testid="screen-share-others"
        className={cn("text-center text-body text-muted-foreground", className)}
      >
        <Trans>Someone is sharing their screen</Trans>
      </p>
    );
  return null;
}
