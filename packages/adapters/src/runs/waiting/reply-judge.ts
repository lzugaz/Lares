import type { AgentRunRequest, AgentRuntime, AgentRuntimeEvent } from "@lares/adapter-kit";
import { deadlineSignal } from "@lares/core";
import { getLogger } from "@lares/logging";
import {
  buildReplyWaitingPrompt,
  REPLY_WAITING_INSTRUCTIONS,
  REPLY_WAITING_RUBRIC_VERSION,
} from "./reply-judge.prompt.js";

const TIMEOUT_MS = 15_000;
/** A question sits at the end of a reply, so the end is what is kept. */
const MAX_REPLY_CHARS = 2_000;

interface ReplyJudge {
  runtime: AgentRuntime;
  /** The turn's own model, already cleared to read this chat. */
  model: AgentRunRequest["model"];
  onUsage: (event: Extract<AgentRuntimeEvent, { type: "usage" }>) => Promise<unknown>;
}

/**
 * Whether a finished reply leaves the task waiting on the person. Anything but a clean WAITING,
 * including a failure or timeout, counts as done, which keeps the ordinary notification.
 */
export async function replyWaitsOnPerson(
  judge: ReplyJudge,
  reply: string,
  scope: { runId: string; spaceId: string; userId: string; botId: string; threadId: string },
): Promise<boolean> {
  const { runId, spaceId, userId, botId, threadId } = scope;
  const operationId = `reply-waiting:${runId}`;
  try {
    let text = "";
    for await (const event of judge.runtime.run(
      {
        botId,
        threadId,
        runId: `${runId}:reply-waiting`,
        usageOperationKind: "setup",
        onUsage: async (event) => {
          await judge.onUsage(event);
        },
        prompt: buildReplyWaitingPrompt(reply.slice(-MAX_REPLY_CHARS)),
        instructions: REPLY_WAITING_INSTRUCTIONS,
        history: [],
        tools: [],
        model: judge.model,
      },
      {
        operationId,
        traceId: operationId,
        spaceId,
        userId,
        signal: deadlineSignal(TIMEOUT_MS),
      },
    )) {
      if (event.type === "usage" && !event.accounted) await judge.onUsage(event);
      if (event.type === "done" && event.text) text = event.text;
    }
    return text.trim().toUpperCase().replace(/\.$/, "") === "WAITING";
  } catch (error) {
    getLogger().warn("reply_waiting.judge_failed", {
      rubric: REPLY_WAITING_RUBRIC_VERSION,
      "run.id": runId,
      error,
    });
    return false;
  }
}
