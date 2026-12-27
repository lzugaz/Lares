import type { DesktopAskScreenCapture, DesktopAskScreenComputer } from "@lares/contracts";
import { newClientId } from "@lares/core";
import { bestEffort } from "@lares/logging/best-effort";
import { Button, Textarea } from "@lares/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Mic, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Navigate } from "react-router-dom";
import { AiDataConsentPrompt } from "../../components/call/AiDataConsentPrompt";
import { Notice } from "../../components/Notice";
import { dictation } from "../../lib/calls/dictation";
import { desktopBridge } from "../../lib/platform/desktop";
import { useQueryUserId, useSpaceQueries } from "../../lib/query/query";
import { rpc } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";
import { useEventListener } from "../../lib/use-event-listener";
import { ScreenHelperView } from "../screen-helper/ScreenHelperView";
import { screenHelperApi } from "../screen-helper/screen-helper-api";
import {
  createScreenHelperSession,
  isWholeScreenRequest,
} from "../screen-helper/screen-helper-session";
import { createHeldTalk } from "./held-talk";

/** Held at least this long, the microphone button is let go of to send. */
const HOLD_MS = 500;

type Voice = Awaited<ReturnType<typeof rpc.voice.status>>;
type AskScreen = NonNullable<NonNullable<ReturnType<typeof desktopBridge>>["askScreen"]>;

/** The floating box the shortcut opens: say or type something, and it is done on this computer. */
export function AskScreenPage() {
  const ask = desktopBridge()?.askScreen;
  if (!ask) return <Navigate to="/app" replace />;
  return <AskScreenBox ask={ask} />;
}

function AskScreenBox({ ask }: { ask: AskScreen }) {
  const { t } = useLingui();
  const live = desktopBridge()?.live?.open;
  const userId = useQueryUserId();
  const queries = useSpaceQueries();
  const client = useQueryClient();
  const voice = useQuery(queries.voice.status.queryOptions());
  const bots = useQuery({
    queryKey: [`user:${userId ?? ""}`, "askScreenBots"],
    queryFn: () => rpc.bots.list(),
  });
  // Handing a request over goes to the bot last talked to.
  const bot = (bots.data ?? [])
    .filter((candidate) => !candidate.archivedAt)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const [session] = useState(() => createScreenHelperSession(screenHelperApi));
  const state = useSyncExternalStore(session.subscribe, session.state);
  const [computer, setComputer] = useState<DesktopAskScreenComputer | null>(null);
  const [capture, setCapture] = useState<DesktopAskScreenCapture | null>(null);
  const [question, setQuestion] = useState("");
  const [problem, setProblem] = useState("");
  const [listening, setListening] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  /** When the microphone button was pressed to start, for a hold that ends as it is let go. */
  const heldSince = useRef(0);
  const busy = state.status === "working" || state.status === "asking";
  // A picture is only needed where the computer itself can't be looked at.
  const picture = computer?.allowed ? null : (capture?.image ?? null);
  /** What listening calls, as of now: it can end long after the render that started it. */
  const latest = useRef({ voiceStatus, hearHeld, run });
  useEffect(() => {
    latest.current = { voiceStatus, hearHeld, run };
  });
  const [talk] = useState(() =>
    createHeldTalk({
      ready: () => latest.current.voiceStatus(),
      listen: (status: Voice | undefined) => latest.current.hearHeld(status),
      send: () => {
        if (dictation.state.status === "listening") dictation.submitHold({ lastWords: true });
      },
      // A tap only opens the box: what was heard, or went wrong hearing it, is forgotten.
      drop: () => {
        dictation.stop();
        setQuestion("");
        setProblem("");
      },
    }),
  );

  const quiet = useCallback(() => {
    talk.stop();
    dictation.stop();
    setListening(false);
  }, [talk]);

  // Each time the shortcut opens the box it starts afresh.
  useEffect(() => {
    const open = () => {
      session.reset();
      quiet();
      setQuestion("");
      setProblem("");
      setCapture(null);
      void ask.take().then(setCapture);
      void ask.computer?.().then((found) => {
        setComputer(found);
        if (found?.allowed) session.prepare({ deviceId: found.deviceId });
      });
      input.current?.focus();
      const { held } = ask;
      if (held) void bestEffort("listen while the shortcut is held", talk.opened(held));
    };
    open();
    return ask.onShow(open);
  }, [ask, session, quiet, talk]);
  useEffect(() => ask.onRelease?.((send) => talk.released(send)), [ask, talk]);
  const deviceId = computer?.allowed ? computer.deviceId : undefined;
  useEffect(
    () =>
      dictation.subscribe(({ status, transcript, error }) => {
        setListening(status !== "idle");
        if (transcript) setQuestion(transcript);
        // Nothing is done while the shortcut is down: letting go says it was meant.
        if (transcript && deviceId !== undefined && !talk.down())
          session.hear(transcript, { deviceId });
        if (error) setProblem(error);
      }),
    [session, deviceId, talk],
  );
  // While it works, Esc stops it from any app and the person's own mouse holds it.
  const { status } = state;
  useEffect(() => {
    if (status !== "paused") void ask.working?.(status === "working");
  }, [ask, status]);
  useEffect(
    () =>
      ask.onControl?.((control) => {
        if (control === "resumed") session.resume();
        else if (control === "paused") session.pause();
        else session.stop();
      }),
    [ask, session],
  );

  function close() {
    quiet();
    session.reset();
    void ask.close();
  }
  useEventListener(window, "keydown", (event) => {
    if (event.key !== "Escape") return;
    if (busy || state.status === "paused") session.stop();
    else close();
  });

  async function run(said: string) {
    const text = said.trim();
    if (!text) return;
    quiet();
    setProblem("");
    setQuestion("");
    // Read again: the person may have just turned it on.
    const target =
      ask.computer && (await bestEffort("find this computer for the ask box", ask.computer()));
    if (target) setComputer(target);
    if (!target) {
      setQuestion(text);
      return setProblem(
        ask.computer
          ? t`Something went wrong. Try again.`
          : t`Update the Lares desktop app, then try again.`,
      );
    }
    const image = target.allowed ? undefined : capture?.image?.split(",")[1];
    await session.run(text, { deviceId: target.deviceId, ...(image ? { picture: image } : {}) });
  }

  function startListening(mode: "endpoint" | "hold", status: Voice | undefined) {
    setProblem("");
    setListening(true);
    void dictation.listen({
      mode,
      transcribe: Boolean(status?.transcribe),
      near: true,
      complete: isWholeScreenRequest,
      ...(status?.liveTranscription ? { partials: "pause" as const } : {}),
      onFinal: (text) => {
        setListening(false);
        // The picture may have arrived since listening started.
        void latest.current.run(text);
      },
    });
  }
  function listen() {
    if (listening) return quiet();
    startListening("endpoint", voice.data);
  }
  /** A box that has only just loaded may not know yet what can transcribe. */
  function voiceStatus() {
    return bestEffort(
      "read the voice status for the talk key",
      client.ensureQueryData(queries.voice.status.queryOptions()),
    );
  }
  function hearHeld(status: Voice | undefined) {
    startListening("hold", status);
  }

  // Offered for what is typed, or for what could not be done here.
  const request = question.trim() || (state.status === "failed" ? state.asked : "");
  async function handOver() {
    if (!bot || !request) return;
    // The box goes away, so nothing said after this may still run on the computer.
    quiet();
    session.stop();
    try {
      await rpc.threads.send({ botId: bot.id, text: request, clientNonce: newClientId() });
      await ask.openChat({ botId: bot.id });
    } catch (error) {
      setProblem(errorText(error, t`Could not send that`));
    }
  }

  return (
    <main className="flex h-screen flex-col gap-3 bg-background p-3 text-foreground">
      <div className="flex items-start gap-1">
        <div className="relative min-w-0 flex-1">
          <Textarea
            ref={input}
            aria-label={t`What to do`}
            placeholder={listening ? t`Listening` : t`Open Chrome and a new tab`}
            className="min-h-16 resize-none pe-11"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                // Enter says "that was all" sooner than any silence can.
                if (listening && (!question.trim() || question === dictation.state.transcript))
                  dictation.submitHold();
                else void run(question);
              }
            }}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={listening ? t`Stop listening` : t`Speak`}
            aria-pressed={listening}
            className={`absolute end-1.5 top-1.5 ${listening ? "text-foreground" : "text-muted-foreground"}`}
            onPointerDown={(event) => {
              if (event.button) return;
              heldSince.current = listening ? 0 : Date.now();
              if (!listening) listen();
            }}
            onPointerUp={() => {
              if (heldSince.current && Date.now() - heldSince.current >= HOLD_MS)
                dictation.submitHold();
            }}
            onClick={() => {
              // A press that started listening goes on listening; keyboards only click.
              if (!heldSince.current) listen();
              heldSince.current = 0;
            }}
          >
            <Mic />
          </Button>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t`Close`}
          className="text-muted-foreground"
          onClick={close}
        >
          <X />
        </Button>
      </div>
      {picture ? (
        <span className="relative self-start">
          <img
            src={picture}
            alt={t`Screenshot`}
            className="h-9 w-14 rounded-md border border-border object-cover"
          />
          <button
            type="button"
            aria-label={t`Remove screenshot`}
            className="absolute -end-1.5 -top-1.5 grid size-4 place-items-center rounded-full bg-foreground text-background"
            onClick={() => setCapture(null)}
          >
            <X className="size-3" />
          </button>
        </span>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
        {problem ? (
          <Notice tone="error">{problem}</Notice>
        ) : (
          <ScreenHelperView
            state={state}
            onAnswer={(allow) => void session.answer(allow)}
            openSettings={ask.openSettings && ((page) => void ask.openSettings?.(page))}
          />
        )}
      </div>
      <div className="flex items-center justify-end gap-2">
        {live && !busy ? (
          <Button
            variant="secondary"
            size="sm"
            className="me-auto"
            onClick={() => void live("Lares")}
          >
            {t`Live`}
          </Button>
        ) : null}
        {bot && request && !busy ? (
          <Button variant="text" size="sm" onClick={() => void handOver()}>
            {t`Send to ${bot.name}`}
          </Button>
        ) : null}
        {state.status === "working" ? (
          <Button variant="secondary" size="sm" onClick={() => session.stop()}>
            {t`Stop`}
          </Button>
        ) : question.trim() && !busy ? (
          <Button size="sm" onClick={() => void run(question)}>
            {t`Do it`}
          </Button>
        ) : null}
      </div>
      <AiDataConsentPrompt />
    </main>
  );
}
