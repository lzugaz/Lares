import type { DesktopAskScreenSettingsPage, ScreenHelperStep } from "@lares/contracts";
import { Button, Spinner } from "@lares/ui-web";
import { useLingui } from "@lingui/react/macro";
import { Notice } from "../../components/Notice";
import type { ScreenHelperState } from "./screen-helper-session";

const FIX: Partial<Record<string, DesktopAskScreenSettingsPage>> = {
  computer: "computer",
  permission: "computer",
  blocked: "confirmations",
  model: "models",
  no_pictures: "models",
  privacy: "models",
  model_access: "billing",
};

/** The words for steps and problems, shared by the box and the Live bar. */
export function useScreenHelperWords() {
  const { t } = useLingui();

  function step({ kind, app, detail }: ScreenHelperStep): string {
    switch (kind) {
      case "open":
        return t`Open ${app}`;
      case "url":
        return t`Go to ${detail}`;
      case "key":
        return t`Press ${detail}`;
      case "type":
      case "set":
        return t`Type “${detail}”`;
      case "scroll":
        return t`Scroll`;
      case "close":
        return t`Close the window`;
      case "minimize":
        return t`Minimize the window`;
      case "look":
        return t`Look at ${app}`;
      case "click":
        return detail ? t`Click “${detail}”` : t`Click in ${app}`;
      case "drag":
        return t`Drag in ${app}`;
      case "point":
        return t`Show “${detail}”`;
      case "menu":
        return t`Choose ${detail}`;
    }
  }

  function problem(value: NonNullable<ScreenHelperState["problem"]>): string {
    if ("message" in value) return value.message;
    const { kind, detail } = value;
    switch (kind) {
      case "computer":
        return t`Lares may not use this computer yet.`;
      case "permission":
        return t`Allow Accessibility and Screen Recording for Lares in System Settings, then try again.`;
      case "locked":
        return t`Your computer is locked. Unlock it, then try again.`;
      case "setup":
        return t`Screen control could not be set up. Check your internet connection, then try again.`;
      case "update":
        return t`Update the Lares desktop app, then try again.`;
      case "no_window":
        return t`There is no window to do that in.`;
      case "no_field":
        return t`Click where the text should go, then try again.`;
      case "not_opened":
        return t`The app did not open.`;
      case "screen_blocked":
        return t`Windows blocked the screen reading helper, for example with Smart App Control, so Lares can't read or click inside windows. Opening apps, tabs, typing and scrolling still work.`;
      case "admin_window":
        return t`That window runs as administrator, and Windows lets no other app control it.`;
      case "not_front":
        return t`Windows would not bring that window to the front. Click it, then try again.`;
      case "no_browser":
        return t`No browser is open.`;
      case "no_effect":
        return t`Nothing changed on screen, so that did not work.`;
      case "not_installed":
        return t`${detail} is not installed on this computer.`;
      case "blocked":
        return t`One of your approval rules blocks using this computer.`;
      case "model":
        return t`Connect a model to do that.`;
      case "model_access":
        return t`Your plan or credits don't cover a model for this.`;
      case "model_consent":
        return t`Review AI data sharing in Lares, then try again.`;
      case "model_failed":
        return t`The model did not answer. Try again, or choose another one.`;
      case "privacy":
        return t`Privacy mode does not allow your model.`;
      case "no_pictures":
        return t`Your model can't see pictures. Choose one that can.`;
      case "failed":
        return detail
          ? t`Your computer could not do that: ${detail}`
          : t`It stopped before it was done. Try again.`;
    }
  }

  return { step, problem };
}

/** The page of Settings that fixes a problem, if one does. */
function fixFor(problem: ScreenHelperState["problem"]) {
  return problem && "kind" in problem ? FIX[problem.kind] : undefined;
}

/** What a request is doing, waits for, answered or stopped at. */
export function ScreenHelperView({
  state,
  onAnswer,
  openSettings,
}: {
  state: ScreenHelperState;
  onAnswer: (allow: boolean) => void;
  openSettings?: (page: DesktopAskScreenSettingsPage) => void;
}) {
  const { t } = useLingui();
  const words = useScreenHelperWords();
  const { status, ask, text, problem } = state;
  const fix = fixFor(problem);
  const last = state.steps.at(-1);
  if (ask)
    return (
      <div className="flex flex-col gap-3">
        <div className="text-body" dir="auto">
          {ask.steps.map((step, index) => (
            <p key={index} className="break-words">
              {words.step(step)}
            </p>
          ))}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={() => onAnswer(false)}>
            {t`Skip`}
          </Button>
          <Button size="sm" onClick={() => onAnswer(true)}>
            {t`Approve`}
          </Button>
        </div>
      </div>
    );
  if (status === "paused")
    return (
      <p className="text-body-sm text-muted-foreground">{t`Paused while you use your computer`}</p>
    );
  if (problem)
    return (
      <div className="flex flex-col items-end gap-2">
        <Notice tone="error" className="w-full">
          {words.problem(problem)}
        </Notice>
        {fix && openSettings ? (
          <Button size="sm" onClick={() => openSettings(fix)}>
            {t`Open settings`}
          </Button>
        ) : null}
      </div>
    );
  return (
    <>
      {status === "working" ? (
        <p className="flex items-center gap-2 text-body-sm text-muted-foreground">
          <Spinner />
          <span className="truncate">{last ? words.step(last) : t`Working`}</span>
        </p>
      ) : null}
      {text ? (
        <p className="whitespace-pre-wrap break-words text-body" dir="auto">
          {text}
        </p>
      ) : state.stopped ? (
        <p className="text-body text-muted-foreground">{t`Stopped`}</p>
      ) : status === "done" ? (
        <p className="text-body text-muted-foreground">
          {state.declined ? t`Nothing was done.` : state.unchecked ? t`Sent` : t`Done`}
        </p>
      ) : null}
    </>
  );
}
