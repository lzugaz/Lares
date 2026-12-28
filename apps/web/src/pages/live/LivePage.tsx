import { useTimeout } from "@lares/chat-ui/hooks";
import { Button } from "@lares/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Navigate } from "react-router-dom";
import { AiDataConsentPrompt } from "../../components/call/AiDataConsentPrompt";
import { Notice } from "../../components/Notice";
import { dictation } from "../../lib/calls/dictation";
import { pendingVoiceConsent, subscribeVoiceConsent } from "../../lib/calls/voice-consent";
import { desktopBridge } from "../../lib/platform/desktop";
import { useSpaceQueries } from "../../lib/query/query";
import { useEventListener } from "../../lib/use-event-listener";
import { ScreenHelperView, useScreenHelperWords } from "../screen-helper/ScreenHelperView";
import { screenHelperApi } from "../screen-helper/screen-helper-api";
import type { ScreenHelperSession } from "../screen-helper/screen-helper-session";
import { createScreenHelperSession } from "../screen-helper/screen-helper-session";
import type { LiveBridge } from "./live-deps";
import { liveDeps } from "./live-deps";
import type { LiveEngine } from "./live-engine";
import { createLiveEngine } from "./live-engine";
import { useMicLevel } from "./use-mic-level";

/** The floating Live bar: what is heard and done, and the person's say over it. */
export function LivePage() {
  const live = desktopBridge()?.live;
  if (!live) return <Navigate to="/app" replace />;
  return <LiveBar live={live} />;
}

function LiveBar({ live }: { live: LiveBridge }) {
  const queries = useSpaceQueries();
  const voice = useQuery(queries.voice.status.queryOptions());
  // Voice settings that could not be read leave on-device listening and no spoken replies.
  const voiceKnown = voice.isFetched;
  const ready = Boolean(voice.data?.ready);
  const transcribe = Boolean(voice.data?.transcribe);
  const captions = Boolean(voice.data?.liveTranscription);
  const [helper] = useState(() => createScreenHelperSession(screenHelperApi));
  const [engine, setEngine] = useState<LiveEngine | null>(null);
  useEffect(() => {
    if (!voiceKnown) return;
    const next = createLiveEngine(liveDeps(live, helper, { ready, transcribe, captions }));
    setEngine(next);
    void next.start();
    return () => next.end();
  }, [live, helper, voiceKnown, ready, transcribe, captions]);
  useEventListener(window, "pagehide", () => engine?.end());
  return (
    <>
      {engine ? (
        <LiveControls engine={engine} helper={helper} spoken={ready} onExpand={live.expand} />
      ) : null}
      <AiDataConsentPrompt />
    </>
  );
}

/** How long the bar says how a request ended. */
const RESULT_MS = 2_000;
const SILENT_MS = 4_000;

function LiveControls({
  engine,
  helper,
  spoken,
  onExpand,
}: {
  engine: LiveEngine;
  helper: ScreenHelperSession;
  spoken: boolean;
  onExpand: LiveBridge["expand"];
}) {
  const { t } = useLingui();
  const words = useScreenHelperWords();
  const state = useSyncExternalStore(engine.subscribe, engine.state);
  const work = useSyncExternalStore(helper.subscribe, helper.state);
  const consent = useSyncExternalStore(subscribeVoiceConsent, pendingVoiceConsent);
  const failed = state.phase === "failed";
  const ears = useSyncExternalStore(
    (changed) => dictation.subscribe(changed),
    () => dictation.state.status,
  );
  // Live listens until stopped, so a microphone that gives nothing has to be said while it does.
  const [silent, setSilent] = useState(false);
  useTimeout(() => setSilent(dictation.silent), ears === "listening" ? SILENT_MS : null);
  // Small unless there is something to read or tap: a reply nobody can say is read here.
  const reading = Boolean(
    work.ask || work.problem || (!spoken && work.text && work.status === "done"),
  );
  const expanded = reading || Boolean(state.problem || consent || silent);
  useEffect(() => void onExpand(expanded), [expanded, onExpand]);
  const level = useMicLevel(!failed && state.phase !== "starting" && state.phase !== "ended");
  const step = work.steps.at(-1);
  // How a request ended is said for a moment, then the bar is back to listening.
  const ended = work.status === "done" || work.stopped;
  const [told, setTold] = useState<typeof work | null>(null);
  useTimeout(() => setTold(work), ended ? RESULT_MS : null, work);
  const result = ended && told !== work;
  const doing = work.ask
    ? t`Waiting for your approval`
    : state.phase === "starting"
      ? t`Starting`
      : failed
        ? t`Could not start`
        : state.phase === "paused"
          ? t`Paused while you use your computer`
          : state.deaf
            ? t`Not listening`
            : state.phase === "working"
              ? step
                ? words.step(step)
                : t`Working`
              : result
                ? work.stopped
                  ? t`Stopped`
                  : work.unchecked
                    ? t`Sent`
                    : t`Done`
                : ears === "transcribing"
                  ? t`Writing down what you said`
                  : t`Listening`;
  const openSettings = desktopBridge()?.askScreen?.openSettings;

  return (
    <main className="flex h-screen flex-col justify-center gap-2 overflow-hidden bg-background px-3 py-2 text-foreground">
      <div className="flex items-center gap-3 [app-region:drag]">
        <span
          aria-hidden
          className="size-3 shrink-0 rounded-full bg-primary transition-transform"
          style={{ transform: `scale(${1 + level})` }}
        />
        <p className="min-w-0 flex-1 truncate text-body" aria-live="polite">
          {doing}
        </p>
        <Button
          variant="secondary"
          size="sm"
          className="[app-region:no-drag]"
          onClick={() => engine.end()}
        >
          {failed ? t`Close` : t`Stop`}
        </Button>
      </div>
      {state.problem ? <Notice tone="error">{state.problem}</Notice> : null}
      {silent && !state.problem ? (
        <Notice tone="error">{t`No sound is coming from the microphone.`}</Notice>
      ) : null}
      {failed || state.deaf ? (
        <Button
          size="sm"
          className="self-end"
          onClick={() => (failed ? void engine.start() : engine.listenAgain())}
        >
          {t`Try again`}
        </Button>
      ) : null}
      {reading ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ScreenHelperView
            state={work}
            onAnswer={(allow) => void helper.answer(allow)}
            openSettings={openSettings && ((page) => void openSettings(page))}
          />
        </div>
      ) : null}
    </main>
  );
}
