import type { Bot, DesktopAskScreenCapture, ThreadSnapshot } from "@lares/contracts";
import { isRunWorking, newClientId, speechFromBlocks } from "@lares/core";
import { Button, OptionSelect, Spinner, Textarea } from "@lares/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { Notice } from "../../components/Notice";
import { uploadArtifactFile } from "../../lib/pages/artifact-open";
import { desktopBridge } from "../../lib/platform/desktop";
import { useQueryUserId } from "../../lib/query/query";
import { rpc } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";
import { useEventListener } from "../../lib/use-event-listener";
import { useAskThread } from "./use-ask-thread";

const LAST_BOT_KEY = "lares.askScreenBot";

/** The answer the bot's run has written so far, and whether it is still writing or waits on the person. */
function answerOf(thread: ThreadSnapshot | null, runId: string | null) {
  if (!thread || !runId) return { text: "", working: Boolean(runId), waiting: false };
  const text = thread.messages
    .filter((message) => message.role === "bot" && message.runId === runId)
    .map((message) => speechFromBlocks(message.blocks))
    .filter(Boolean)
    .join("\n\n");
  const run = [thread.run, ...(thread.activeRuns ?? [])].find(
    (candidate) => candidate?.id === runId,
  );
  return {
    text,
    working: isRunWorking(run?.status),
    waiting: run?.status === "waiting_input",
  };
}

/** The floating box the Ask about my screen shortcut opens: one question about the window in front. */
export function AskScreenPage() {
  const ask = desktopBridge()?.askScreen;
  if (!ask) return <Navigate to="/app" replace />;
  return <AskScreenBox ask={ask} />;
}

function AskScreenBox({
  ask,
}: {
  ask: NonNullable<NonNullable<ReturnType<typeof desktopBridge>>["askScreen"]>;
}) {
  const { t } = useLingui();
  const live = desktopBridge()?.live?.open;
  const userId = useQueryUserId();
  const bots = useQuery({
    queryKey: [`user:${userId ?? ""}`, "askScreenBots"],
    queryFn: () => rpc.bots.list(),
  });
  const choices = (bots.data ?? [])
    .filter((bot: Bot) => !bot.archivedAt)
    .sort((a: Bot, b: Bot) => b.updatedAt.localeCompare(a.updatedAt));
  const [chosen, setChosen] = useState<string | null>(() => localStorage.getItem(LAST_BOT_KEY));
  const botId = choices.find((bot) => bot.id === chosen)?.id ?? choices[0]?.id ?? null;
  const [capture, setCapture] = useState<DesktopAskScreenCapture | null>(null);
  const [withImage, setWithImage] = useState(true);
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const thread = useAskThread(botId);
  const answer = answerOf(thread, runId);

  // Each time the shortcut opens the box it starts a new question about what is in front now.
  useEffect(() => {
    const open = () => {
      setQuestion("");
      setRunId(null);
      setProblem("");
      setWithImage(true);
      setCapture(null);
      void ask.take().then(setCapture);
      input.current?.focus();
    };
    open();
    return ask.onShow(open);
  }, [ask]);
  useEventListener(window, "keydown", (event) => {
    if (event.key === "Escape") void ask.close();
  });

  async function send(text: string, attach: boolean) {
    if (!botId || !text.trim() || sending) return;
    setSending(true);
    setProblem("");
    try {
      const image = attach && capture?.image ? capture.image : null;
      // In plain words, before anything is sent, when this bot may not see a picture.
      if (image) await rpc.threads.shareScreen({ botId, state: "check" });
      const clientNonce = newClientId();
      const artifactIds: string[] = [];
      if (image) {
        const file = await (await fetch(image)).blob();
        const artifact = await uploadArtifactFile(
          { botId },
          file,
          { name: "screen.jpg", mimeType: "image/jpeg", clientNonce: `ask-screen:${clientNonce}` },
          null,
        );
        artifactIds.push(artifact.id);
      }
      const receipt = await rpc.threads.send({
        botId,
        text,
        clientNonce,
        ...(artifactIds.length ? { artifactIds } : {}),
      });
      setRunId(receipt.runId);
      setQuestion("");
    } catch (error) {
      setProblem(errorText(error, t`Could not send that`));
    } finally {
      setSending(false);
    }
  }

  return (
    <main className="flex h-screen flex-col gap-3 bg-background p-3 text-foreground">
      <div className="flex items-center gap-2">
        <OptionSelect
          aria-label={t`Bot`}
          className="min-w-0 flex-1"
          value={botId}
          options={choices.map((bot) => ({ value: bot.id, label: bot.name }))}
          onValueChange={(next) => {
            localStorage.setItem(LAST_BOT_KEY, next);
            setChosen(next);
            setRunId(null);
          }}
        />
        {capture?.image && withImage ? (
          <span className="relative shrink-0">
            <img
              src={capture.image}
              alt={t`Screenshot`}
              className="h-9 w-14 rounded-md border border-border object-cover"
            />
            <button
              type="button"
              aria-label={t`Remove screenshot`}
              className="absolute -end-1.5 -top-1.5 grid size-4 place-items-center rounded-full bg-foreground text-background"
              onClick={() => setWithImage(false)}
            >
              <X className="size-3" />
            </button>
          </span>
        ) : null}
      </div>
      {capture?.needsPermission ? (
        <Notice tone="error">
          {t`Allow Lares to record your screen in System Settings, then try again.`}
        </Notice>
      ) : null}
      <Textarea
        ref={input}
        aria-label={t`Your question`}
        placeholder={
          capture?.kind === "screen" ? t`Ask about your screen` : t`Ask about this window`
        }
        className="min-h-16 resize-none"
        value={question}
        disabled={sending}
        onChange={(event) => setQuestion(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void send(question, withImage);
          }
        }}
      />
      {problem ? <Notice tone="error">{problem}</Notice> : null}
      <div
        className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap text-body"
        dir="auto"
        aria-live="polite"
      >
        {answer.text}
        {answer.working || sending ? <Spinner className="mt-2" /> : null}
        {answer.waiting ? (
          <p className="mt-2 text-muted-foreground">{t`Approve it in Lares to continue.`}</p>
        ) : null}
      </div>
      <div className="flex items-center justify-end gap-2">
        {live && botId ? (
          <Button
            variant="secondary"
            size="sm"
            className="me-auto"
            onClick={() => void live(botId)}
          >
            {t`Live`}
          </Button>
        ) : null}
        {runId && !answer.working ? (
          <Button
            variant="secondary"
            size="sm"
            disabled={sending}
            onClick={() => void send(t`Do that for me.`, false)}
          >
            {t`Do it for me`}
          </Button>
        ) : null}
        {runId && botId ? (
          <Button variant="secondary" size="sm" onClick={() => void ask.openChat({ botId })}>
            {t`Open in Lares`}
          </Button>
        ) : null}
        <Button
          size="sm"
          disabled={sending || !question.trim() || !botId}
          onClick={() => void send(question, withImage)}
        >
          {t`Send`}
        </Button>
      </div>
    </main>
  );
}
