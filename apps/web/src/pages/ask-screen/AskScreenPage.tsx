import type { DesktopAskScreenCapture, DesktopAskScreenComputer } from "@lares/contracts";
import { newClientId } from "@lares/core";
import { bestEffort } from "@lares/logging/best-effort";
import { BotAvatar, Button, OptionSelect, Textarea } from "@lares/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, AudioLines, Mic, Square, X } from "lucide-react";
import type { ChangeEvent, KeyboardEvent } from "react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Navigate } from "react-router-dom";
import { AiDataConsentPrompt } from "../../components/call/AiDataConsentPrompt";
import { Notice } from "../../components/Notice";
import {
  dictation,
  noTranscriberMessage,
  transcriptionLanguage,
  webSpeechAvailable,
} from "../../lib/calls/dictation";
import { chooseMicrophone, chosenMicrophone } from "../../lib/calls/dictation-engine";
import { sendWords } from "../../lib/calls/dictation-messages";
import { pendingVoiceConsent, subscribeVoiceConsent } from "../../lib/calls/voice-consent";
import { desktopBridge } from "../../lib/platform/desktop";
import { useQueryUserId, useSpaceQueries } from "../../lib/query/query";
import { rpc } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";
import { useEventListener } from "../../lib/use-event-listener";
import { useMicLevel } from "../live/use-mic-level";
import { ScreenHelperView } from "../screen-helper/ScreenHelperView";
import { screenHelperApi } from "../screen-helper/screen-helper-api";
import {
  createScreenHelperSession,
  isWholeScreenRequest,
} from "../screen-helper/screen-helper-session";
import { createHeldTalk } from "./held-talk";

/** Held at least this long, the microphone button is let go of to send. */
const HOLD_MS = 500;
/** How long the box listens for a first word before it says it heard none. */
const UNHEARD_MS = 4_000;
/** What opens over the box needs this much window: a consent dialog, the list of microphones. */
const DIALOG_HEIGHT = 460;
const LIST_HEIGHT = 360;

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
  /** Set when a page of Settings fixes what is wrong with listening. */
  const [voiceFix, setVoiceFix] = useState(false);
  const [heard, setHeard] = useState<"idle" | "listening" | "transcribing">("idle");
  const listening = heard !== "idle";
  const sendWord = sendWords().at(-1)!;
  const level = useMicLevel(heard === "listening");
  /** Offered when the microphone in use gave no sound at all. */
  const [microphones, setMicrophones] = useState<{ value: string; label: string }[]>([]);
  const input = useRef<HTMLTextAreaElement>(null);
  /** What is still to be timed: the microphone opening, then the first step of what was said. */
  const timing = useRef<{ listening: boolean; spokeAt: number }>({ listening: false, spokeAt: 0 });
  /** When the microphone button was pressed to start, for a hold that ends as it is let go. */
  const heldSince = useRef(0);
  const busy = state.status === "working" || state.status === "asking";
  // A picture is only needed where the computer itself can't be looked at.
  const picture = computer?.allowed ? null : (capture?.image ?? null);
  /** What listening calls, as of now: it can end long after the render that started it. */
  const latest = useRef({ voiceStatus, startListening, run });
  useEffect(() => {
    latest.current = { voiceStatus, startListening, run };
  });
  const [talk] = useState(() =>
    createHeldTalk({
      ready: () => latest.current.voiceStatus(),
      listen: (status: Voice | undefined, held) =>
        latest.current.startListening(held ? "hold" : "endpoint", status),
      send: () => {
        if (dictation.state.status === "listening") dictation.submitHold({ lastWords: true });
      },
      tapped: () => dictation.awaitPause(),
    }),
  );

  const quiet = useCallback(() => {
    talk.stop();
    dictation.stop();
  }, [talk]);

  // Each time the shortcut opens the box it starts afresh.
  useEffect(() => {
    const open = () => {
      session.reset();
      quiet();
      setQuestion("");
      setProblem("");
      setVoiceFix(false);
      setMicrophones([]);
      setCapture(null);
      void ask.take().then(setCapture);
      void ask.computer?.().then((found) => {
        setComputer(found);
        if (found?.allowed) session.prepare({ deviceId: found.deviceId });
      });
      input.current?.focus();
      timing.current = { listening: true, spokeAt: 0 };
      void bestEffort("listen as the box opens", talk.opened(ask.held));
    };
    open();
    return ask.onShow(open);
  }, [ask, session, quiet, talk]);
  useEffect(() => ask.onRelease?.((send) => talk.released(send)), [ask, talk]);
  const deviceId = computer?.allowed ? computer.deviceId : undefined;
  useEffect(
    () =>
      dictation.subscribe(({ status, transcript, error, silentMicrophone }) => {
        setHeard(status);
        if (timing.current.listening && dictation.recording) {
          timing.current.listening = false;
          void ask.timing?.("listening");
        }
        if (transcript) setQuestion(transcript);
        // Nothing is done while the shortcut is down: letting go says it was meant.
        if (transcript && deviceId !== undefined && !talk.down())
          session.hear(transcript, { deviceId });
        if (error) setProblem(error);
        if (silentMicrophone) void bestEffort("list the microphones", findMicrophones());
      }),
    [ask, session, deviceId, talk],
  );
  async function findMicrophones() {
    const found = await navigator.mediaDevices.enumerateDevices?.();
    setMicrophones(
      (found ?? [])
        .filter((device) => device.kind === "audioinput" && device.label && device.deviceId)
        .map((device) => ({ value: device.deviceId, label: device.label })),
    );
  }
  const stepped = state.steps.length > 0;
  useEffect(() => {
    const { spokeAt } = timing.current;
    if (!stepped || !spokeAt) return;
    timing.current.spokeAt = 0;
    void ask.timing?.("first-step", Date.now() - spokeAt);
  }, [ask, stepped]);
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

  /** The box goes away for Settings, so it stops listening first. */
  function openSettings(page: Parameters<NonNullable<AskScreen["openSettings"]>>[0]) {
    quiet();
    void ask.openSettings?.(page);
  }

  function close() {
    quiet();
    session.reset();
    void ask.close();
  }
  useEventListener(window, "keydown", (event) => {
    if (event.key !== "Escape") return;
    if (busy || state.status === "paused") {
      quiet();
      session.stop();
    } else if (listening) quiet();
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
    setVoiceFix(false);
    setMicrophones([]);
    if (!status) return setProblem(t`Lares could not be reached to listen. Type instead.`);
    if (!status.transcribe && !webSpeechAvailable()) {
      setVoiceFix(true);
      return setProblem(noTranscriberMessage());
    }
    // The local transcriber loads while the person is still speaking.
    if (status.transcribe)
      void bestEffort(
        "load the transcriber",
        rpc.voice.warm({ listeningOnly: true, language: transcriptionLanguage() }),
      );
    void dictation.listen({
      mode,
      transcribe: Boolean(status.transcribe),
      near: true,
      complete: isWholeScreenRequest,
      sendWords: sendWords(),
      unheardMs: UNHEARD_MS,
      reportEmpty: true,
      ...(status.liveTranscription ? { partials: "pause" as const } : {}),
      onFinal: (text) => {
        if (!text.trim()) {
          if (!dictation.state.error) setProblem(t`Didn't catch that. Try again, or type instead.`);
          return;
        }
        timing.current.spokeAt = dictation.lastVoiceAt;
        // The picture may have arrived since listening started.
        void latest.current.run(text);
      },
    });
  }
  function listen() {
    if (listening) return quiet();
    talk.stop();
    void voiceStatus().then((status) => latest.current.startListening("endpoint", status));
  }
  /** A box that has only just loaded may not know yet what can transcribe. */
  async function voiceStatus() {
    const options = queries.voice.status.queryOptions();
    const known = client.getQueryData(options.queryKey);
    if (known?.transcribe) return known;
    // Asked again: a provider may have been connected in the app's window since.
    return bestEffort(
      "read the voice status to listen",
      client.fetchQuery({ ...options, staleTime: 0 }),
    );
  }

  // A desktop app with `resize` shows the box as a see-through window the page shapes: a pill
  // that grows with what it has to show. Older ones show a fixed, opaque rectangle.
  const resize = ask.resize;
  const card = useRef<HTMLDivElement>(null);
  const consent = useSyncExternalStore(subscribeVoiceConsent, pendingVoiceConsent, () => null);
  const room = consent ? DIALOG_HEIGHT : problem && microphones.length > 1 ? LIST_HEIGHT : 0;
  useLayoutEffect(() => {
    if (!resize) return;
    const roots = [document.documentElement, document.body, document.getElementById("root")];
    for (const root of roots) root?.style.setProperty("background", "transparent");
    return () => {
      for (const root of roots) root?.style.removeProperty("background");
    };
  }, [resize]);
  useLayoutEffect(() => {
    const element = card.current;
    if (!resize || !element) return;
    const observer = new ResizeObserver(() => void resize(Math.max(element.offsetHeight, room)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [resize, room]);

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

  const field = {
    ref: input,
    "aria-label": t`What to do`,
    placeholder:
      heard === "listening"
        ? t`Listening. Say “${sendWord}”, or pause.`
        : heard === "transcribing"
          ? t`Writing down what you said`
          : t`Open Chrome and a new tab`,
    value: question,
    onChange: (event: ChangeEvent<HTMLTextAreaElement>) => {
      // Typing takes over from speaking.
      if (listening) quiet();
      setProblem("");
      setQuestion(event.target.value);
    },
    onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
      event.preventDefault();
      // Enter says "that was all" sooner than any silence can.
      if (listening && (!question.trim() || question === dictation.state.transcript))
        dictation.submitHold();
      else void run(question);
    },
  };

  const microphone = (className: string) => (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={listening ? t`Stop listening` : t`Speak`}
      aria-pressed={listening}
      className={`${className} ${listening ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
      // Grows with the voice, so the person sees they are heard.
      style={{ scale: String(1 + level * 0.35) }}
      onPointerDown={(event) => {
        if (event.button) return;
        heldSince.current = listening ? 0 : Date.now();
        if (!listening) listen();
      }}
      onPointerUp={() => {
        if (heldSince.current && Date.now() - heldSince.current >= HOLD_MS) dictation.submitHold();
      }}
      onClick={() => {
        // A press that started listening goes on listening; keyboards only click.
        if (!heldSince.current) listen();
        heldSince.current = 0;
      }}
    >
      <Mic />
    </Button>
  );

  const closeButton = (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={t`Close`}
      className="text-muted-foreground"
      onClick={close}
    >
      <X />
    </Button>
  );

  const screenshot = picture ? (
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
  ) : null;

  const feedback = problem ? (
    <div className="flex flex-col items-end gap-2">
      <Notice tone="error" className="w-full">
        {problem}
      </Notice>
      {microphones.length > 1 ? (
        <OptionSelect
          aria-label={t`Microphone`}
          size="sm"
          value={chosenMicrophone() || null}
          placeholder={t`Choose a microphone`}
          options={microphones}
          onValueChange={(id) => {
            chooseMicrophone(id);
            listen();
          }}
        />
      ) : null}
      {voiceFix && ask.openSettings ? (
        <Button size="sm" onClick={() => openSettings("voice")}>
          {t`Open settings`}
        </Button>
      ) : null}
    </div>
  ) : (
    <ScreenHelperView
      state={state}
      onAnswer={(allow) => void session.answer(allow)}
      openSettings={ask.openSettings && openSettings}
    />
  );

  function openLive() {
    quiet();
    void live?.("Lares");
  }

  if (resize)
    return (
      <main className="flex h-screen flex-col justify-end text-foreground">
        <div
          ref={card}
          className="flex shrink-0 flex-col overflow-hidden rounded-[29px] border border-border bg-background [app-region:drag]"
        >
          {/* Above the field, so the box grows upwards and the field stays where it is. */}
          <div
            className="flex max-h-80 flex-col gap-3 overflow-y-auto px-4 pt-3 [app-region:no-drag] empty:p-0"
            aria-live="polite"
          >
            {screenshot}
            {feedback}
            {bot && request && !question.trim() && !busy ? (
              <Button variant="text" size="sm" className="self-end" onClick={() => void handOver()}>
                {t`Send to ${bot.name}`}
              </Button>
            ) : null}
          </div>
          <div className="flex items-end gap-1 p-1.5 ps-4">
            <Textarea
              {...field}
              rows={1}
              className="max-h-32 min-h-0 min-w-0 flex-1 resize-none rounded-none border-0 bg-transparent px-0 py-2.5 [app-region:no-drag] focus-visible:ring-0 dark:bg-transparent"
            />
            <div className="flex h-11 items-center gap-1 *:[app-region:no-drag]">
              {microphone("rounded-full")}
              {bot && question.trim() && !busy ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="rounded-full"
                  aria-label={t`Send to ${bot.name}`}
                  title={t`Send to ${bot.name}`}
                  onClick={() => void handOver()}
                >
                  <BotAvatar color={bot.color} identity={bot.id} size={22} />
                </Button>
              ) : null}
              {state.status === "working" ? (
                <Button
                  variant="secondary"
                  size="icon-sm"
                  className="rounded-full"
                  aria-label={t`Stop`}
                  title={t`Stop`}
                  onClick={() => session.stop()}
                >
                  <Square className="fill-current" />
                </Button>
              ) : question.trim() && !busy ? (
                <Button
                  size="icon-sm"
                  className="rounded-full"
                  aria-label={t`Do it`}
                  title={t`Do it`}
                  onClick={() => void run(question)}
                >
                  <ArrowUp />
                </Button>
              ) : live && !busy ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="rounded-full text-muted-foreground"
                  aria-label={t`Live`}
                  title={t`Live`}
                  onClick={openLive}
                >
                  <AudioLines />
                </Button>
              ) : null}
              {closeButton}
            </div>
          </div>
        </div>
        <AiDataConsentPrompt />
      </main>
    );

  return (
    <main className="flex h-screen flex-col gap-3 bg-background p-3 text-foreground">
      <div className="flex items-start gap-1">
        <div className="relative min-w-0 flex-1">
          <Textarea {...field} className="min-h-16 resize-none pe-11" />
          {microphone("absolute end-1.5 top-1.5")}
        </div>
        {closeButton}
      </div>
      {screenshot}
      <div className="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
        {feedback}
      </div>
      <div className="flex items-center justify-end gap-2">
        {live && !busy ? (
          <Button variant="secondary" size="sm" className="me-auto" onClick={openLive}>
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
