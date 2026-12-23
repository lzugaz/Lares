import { Button, Popover, PopoverContent, PopoverDescription, PopoverTitle } from "@lares/ui-web";
import { useIsMobile } from "@lares/ui-web/hooks/use-mobile";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useQueryUserId, useSpaceQueries } from "../../lib/query/query";
import { setTourStep, useTourStep } from "../../lib/tour/tour-state";

const TOUR_SEEN_PREFIX = "lares:first-run-tour-seen:";

function wasSeen(userId: string) {
  try {
    return window.localStorage.getItem(TOUR_SEEN_PREFIX + userId) !== null;
  } catch {
    // Without storage it could not be remembered, so it is never started unasked.
    return true;
  }
}

function markSeen(userId: string) {
  try {
    window.localStorage.setItem(TOUR_SEEN_PREFIX + userId, "1");
  } catch {
    // Reading would fail too, which already keeps the tour from starting.
  }
}

type StepId = "message" | "settings" | "apps" | "routine" | "add";

/** Each step points at the first of these `data-tour` controls that is on screen. */
const STEPS: { id: StepId; targets: string[]; side: "top" | "bottom" | "left" | "right" }[] = [
  { id: "message", targets: ["composer"], side: "top" },
  { id: "settings", targets: ["chat-name"], side: "bottom" },
  { id: "apps", targets: ["connect-apps", "account-menu"], side: "top" },
  { id: "routine", targets: ["create-routine", "chat-name"], side: "bottom" },
  { id: "add", targets: ["create"], side: "right" },
];

const MODAL = '[role="dialog"]:not([data-tour-card]), [role="alertdialog"]';

function findTarget(names: string[]) {
  for (const name of names) {
    for (const element of document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)) {
      if (element.checkVisibility?.() ?? true) return element;
    }
  }
  return null;
}

/** Follows the page for the step's control, and for any dialog the tour must stay out of. */
function useTourTarget(names: string[] | undefined) {
  const [found, setFound] = useState<{ target: HTMLElement | null; blocked: boolean }>({
    target: null,
    blocked: true,
  });
  const key = names?.join(" ");
  useEffect(() => {
    if (!key) return;
    const read = () => {
      const target = findTarget(key.split(" "));
      const blocked = document.querySelector(MODAL) !== null;
      setFound((prev) =>
        prev.target === target && prev.blocked === blocked ? prev : { target, blocked },
      );
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [key]);
  return found;
}

/** Where the card sits when its control is not on screen: the bottom of the window. */
const WINDOW_BOTTOM = {
  getBoundingClientRect: () => new DOMRect(window.innerWidth / 2, window.innerHeight - 16, 0, 0),
};

/**
 * A short tour of the real controls for a new account, shown once and replayed from Settings.
 * It is not modal: the app stays usable, and it steps aside while any dialog is open.
 */
export function FirstRunTour({
  bot,
  panel,
  setPanel,
}: {
  /** A bot chat and its controls are on screen. */
  bot: boolean;
  /** The open side panel, or `null`. */
  panel: string | null;
  setPanel: (panel: "routines" | null) => void;
}) {
  const userId = useQueryUserId();
  const queries = useSpaceQueries();
  const index = useTourStep();
  // Narrow screens keep these controls in drawers, so the tour is not offered there.
  const isMobile = useIsMobile();
  const step = index === null || isMobile ? undefined : STEPS[index];
  const offer = Boolean(userId) && bot && !isMobile && !wasSeen(userId ?? "");
  const checklist = useQuery({
    ...queries.onboarding.checklist.queryOptions(),
    enabled: offer,
    staleTime: 30_000,
  });
  // New means the account can still do the first step of "Get started".
  const isNew =
    checklist.data?.eligible === true &&
    checklist.data.steps.some((item) => item.id === "first_message" && !item.completed);
  const { target, blocked } = useTourTarget(
    step?.targets ?? (offer && isNew ? STEPS[0]?.targets : undefined),
  );

  // Waits for dialogs such as "What's new" to close before starting.
  useEffect(() => {
    if (userId && offer && isNew && !blocked && index === null) {
      markSeen(userId);
      setTourStep(0);
    }
  }, [userId, offer, isNew, blocked, index]);

  useEffect(() => () => setTourStep(null), []);

  // The routine step opens the routines list, and leaving it closes what it opened.
  const openedRoutines = useRef(false);
  const showRoutines = useEffectEvent((wanted: boolean) => {
    if (wanted && bot && panel === null) {
      openedRoutines.current = true;
      setPanel("routines");
    } else if (!wanted && openedRoutines.current) {
      openedRoutines.current = false;
      if (panel === "routines") setPanel(null);
    }
  });
  const onRoutineStep = step?.id === "routine";
  useEffect(() => {
    showRoutines(onRoutineStep);
  }, [onRoutineStep]);

  useEffect(() => {
    if (!step || blocked || !target) return;
    target.setAttribute("data-tour-active", "");
    return () => target.removeAttribute("data-tour-active");
  }, [step, blocked, target]);

  if (!step || index === null || blocked) return null;
  return <TourCard index={index} target={target} side={step.side} id={step.id} />;
}

function TourCard({
  index,
  id,
  side,
  target,
}: {
  index: number;
  id: StepId;
  side: "top" | "bottom" | "left" | "right";
  target: HTMLElement | null;
}) {
  const { t } = useLingui();
  const card = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const pointsAt = target?.dataset.tour;
  const copy: Record<StepId, { title: string; line: string }> = {
    message: { title: t`Message a bot`, line: t`Write what you need. It answers in this chat.` },
    settings: { title: t`Bot settings`, line: t`Click the bot's name to change how it works.` },
    apps: {
      title: t`Connect an app`,
      line:
        pointsAt === "account-menu"
          ? t`Open this menu, then choose Connect apps.`
          : t`Let bots use your email, calendar and more.`,
    },
    routine: {
      title: t`Create a routine`,
      line:
        pointsAt === "create-routine"
          ? t`Have a bot do something on a schedule.`
          : t`Open a bot, click its name, then choose Routines.`,
    },
    add: { title: t`Add a bot or group`, line: t`Make another bot, or put several in one chat.` },
  };
  const current = index + 1;
  const total = STEPS.length;
  const last = current === total;

  return (
    <Popover
      open
      onOpenChange={(_open, details) => {
        // Only Escape from inside the card skips; anything else leaves the tour where it is.
        if (details.reason === "escape-key" && card.current?.contains(document.activeElement)) {
          setTourStep(null);
          return;
        }
        details.cancel();
        details.allowPropagation();
      }}
    >
      <PopoverContent
        ref={card}
        anchor={target ?? WINDOW_BOTTOM}
        side={target ? side : "top"}
        sideOffset={10}
        data-tour-card=""
        data-testid="first-run-tour"
        // Takes focus for keyboard users, but never out of a field someone is typing in.
        initialFocus={() =>
          document.activeElement?.closest("input, textarea, [contenteditable]")
            ? false
            : next.current
        }
        finalFocus={false}
        className="app-no-drag gap-3 p-3.5"
      >
        <div aria-live="polite" className="flex flex-col gap-1">
          <PopoverTitle>{copy[id].title}</PopoverTitle>
          <PopoverDescription>{copy[id].line}</PopoverDescription>
        </div>
        <div className="flex items-center gap-2">
          <span className="me-auto text-body-sm tabular-nums text-muted-foreground">
            <Trans>
              {current} of {total}
            </Trans>
          </span>
          {last ? null : (
            <Button variant="ghost" size="sm" onClick={() => setTourStep(null)}>
              <Trans>Skip</Trans>
            </Button>
          )}
          {index > 0 ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                next.current?.focus();
                setTourStep(index - 1);
              }}
            >
              <Trans>Back</Trans>
            </Button>
          ) : null}
          <Button ref={next} size="sm" onClick={() => setTourStep(last ? null : index + 1)}>
            {last ? <Trans>Done</Trans> : <Trans>Next</Trans>}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
