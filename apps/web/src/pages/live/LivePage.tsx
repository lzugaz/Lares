import type { Bot } from "@lares/contracts";
import { narrateTool } from "@lares/core";
import { Button } from "@lares/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { AiDataConsentPrompt } from "../../components/call/AiDataConsentPrompt";
import { Notice } from "../../components/Notice";
import { pendingVoiceConsent, subscribeVoiceConsent } from "../../lib/calls/voice-consent";
import { desktopBridge } from "../../lib/platform/desktop";
import { useQueryUserId, useSpaceQueries } from "../../lib/query/query";
import { rpc } from "../../lib/query/rpc";
import { useEventListener } from "../../lib/use-event-listener";
import { useAskThread } from "../ask-screen/use-ask-thread";
import type { LiveBridge } from "./live-deps";
import { liveDeps } from "./live-deps";
import type { LiveEngine } from "./live-engine";
import { createLiveEngine } from "./live-engine";
import { useMicLevel } from "./use-mic-level";

/** The floating Live bar: what the bot hears and does, and the person's say over it. */
export function LivePage() {
  const live = desktopBridge()?.live;
  if (!live) return <Navigate to="/app" replace />;
  return <LiveBar live={live} />;
}

function LiveBar({ live }: { live: LiveBridge }) {
  const userId = useQueryUserId();
  const queries = useSpaceQueries();
  const [params] = useSearchParams();
  const bots = useQuery({
    queryKey: [`user:${userId ?? ""}`, "liveBots"],
    queryFn: () => rpc.bots.list(),
  });
  const voice = useQuery(queries.voice.status.queryOptions());
  const wanted = params.get("bot") ?? localStorage.getItem("lares.askScreenBot");
  const choices = (bots.data ?? [])
    .filter((bot: Bot) => !bot.archivedAt)
    .sort((a: Bot, b: Bot) => b.updatedAt.localeCompare(a.updatedAt));
  const bot = choices.find((candidate) => candidate.id === wanted) ?? choices[0];
  const botId = bot?.id;
  const botName = bot?.name;
  // Voice settings that could not be read leave on-device listening and a silent bot.
  const voiceKnown = voice.isFetched;
  const ready = Boolean(voice.data?.ready);
  const transcribe = Boolean(voice.data?.transcribe);
  const [engine, setEngine] = useState<LiveEngine | null>(null);
  useEffect(() => {
    if (!botId || !botName || !voiceKnown) return;
    const next = createLiveEngine(
      liveDeps(live, { id: botId, name: botName }, { ready, transcribe }),
    );
    setEngine(next);
    void next.start();
    return () => void next.end();
  }, [live, botId, botName, voiceKnown, ready, transcribe]);
  useEventListener(window, "pagehide", () => void engine?.end());
  return (
    <>
      {engine && botName ? (
        <LiveControls
          engine={engine}
          botId={botId ?? null}
          botName={botName}
          spoken={ready}
          onExpand={live.expand}
        />
      ) : null}
      <AiDataConsentPrompt />
    </>
  );
}

function LiveControls({
  engine,
  botId,
  botName,
  spoken,
  onExpand,
}: {
  engine: LiveEngine;
  botId: string | null;
  botName: string;
  spoken: boolean;
  onExpand: LiveBridge["expand"];
}) {
  const { t } = useLingui();
  const state = useSyncExternalStore(engine.subscribe, engine.state);
  const thread = useAskThread(botId);
  useEffect(() => engine.onThread(thread), [engine, thread]);
  const consent = useSyncExternalStore(subscribeVoiceConsent, pendingVoiceConsent);
  // Small unless there is something to read or tap: a reply nobody can say is read here.
  const expanded = Boolean(
    state.approval ||
      state.problem ||
      state.waitingElsewhere ||
      consent ||
      (!spoken && state.reply),
  );
  useEffect(() => void onExpand(expanded), [expanded, onExpand]);
  const failed = state.phase === "failed";
  const level = useMicLevel(!failed && state.phase !== "starting" && state.phase !== "ended");
  const doing = state.approval
    ? t`Waiting for your approval`
    : state.phase === "starting"
      ? t`Starting`
      : failed
        ? t`Could not start`
        : state.phase === "paused"
          ? t`Paused while you use your computer`
          : state.phase === "working"
            ? toolLine(state.tool)
            : t`Listening`;

  function toolLine(tool: string | null) {
    if (tool === "user_computer_observe") return t`Looking at the screen`;
    if (tool === "user_computer_act") return t`Using your computer`;
    if (tool === "user_computer_point") return t`Pointing`;
    if (tool === "user_computer_shell") return t`Running a command`;
    return (tool && narrateTool(tool)) || t`Working`;
  }

  return (
    <main className="flex h-screen flex-col justify-center gap-2 overflow-hidden bg-background px-3 py-2 text-foreground">
      <div className="flex items-center gap-3 [app-region:drag]">
        <span
          aria-hidden
          className="size-3 shrink-0 rounded-full bg-primary transition-transform"
          style={{ transform: `scale(${1 + level})` }}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-body font-medium">{botName}</p>
          <p className="truncate text-body-sm text-muted-foreground" aria-live="polite">
            {doing}
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          className="[app-region:no-drag]"
          onClick={() => void engine.end()}
        >
          {failed ? t`Close` : t`Stop`}
        </Button>
      </div>
      {state.problem ? <Notice tone="error">{state.problem}</Notice> : null}
      {failed ? (
        <Button size="sm" className="self-end" onClick={() => void engine.start()}>
          {t`Try again`}
        </Button>
      ) : null}
      {state.approval || state.waitingElsewhere || state.reply ? (
        <div className="min-h-0 flex-1 overflow-y-auto text-body-sm" dir="auto">
          {state.approval ? (
            <>
              <p className="font-medium">{state.approval.text}</p>
              <p className="whitespace-pre-wrap break-words text-muted-foreground">
                {state.approval.detail}
              </p>
            </>
          ) : state.waitingElsewhere ? (
            <p>{t`Answer it in Lares to continue.`}</p>
          ) : (
            <p className="text-muted-foreground">{state.reply}</p>
          )}
        </div>
      ) : null}
      {state.approval ? (
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={() => void engine.answer("deny")}>
            {t`Skip`}
          </Button>
          <Button size="sm" onClick={() => void engine.answer("allow")}>
            {t`Approve`}
          </Button>
        </div>
      ) : null}
    </main>
  );
}
