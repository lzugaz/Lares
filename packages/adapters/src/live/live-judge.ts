import type { AgentRunRequest, AgentRuntime, AgentRuntimeEvent } from "@lares/adapter-kit";
import { deadlineSignal, redactSecrets } from "@lares/core";
import { bestEffort } from "@lares/logging";
import { parseAutoReviewJudgeText } from "../approvals/auto-review.js";
import type { HostScreenAction, HostScreenObservation } from "../computers/screens/host-screen.js";
import { HOST_SCREEN_MAX_TREE_CHARS } from "../computers/screens/host-screen.js";
import { buildLiveJudgePrompt, LIVE_JUDGE_INSTRUCTIONS } from "./live-judge.prompt.js";

const TIMEOUT_MS = 20_000;
const MAX_ROWS_CHARS = HOST_SCREEN_MAX_TREE_CHARS + 500;
const MAX_ACTIONS_CHARS = 4_000;

export interface LiveJudge {
  runtime: AgentRuntime;
  /** The turn's own model: already cleared to see this screen, privacy mode included. */
  model: AgentRunRequest["model"];
  acceptsImages: boolean;
  onUsage: (event: Extract<AgentRuntimeEvent, { type: "usage" }>) => Promise<unknown>;
}

/**
 * Asks the model whether these steps need the person's tap. Anything but a clean "pass" asks:
 * an unreadable reply, a failure, a timeout, or steps too long to show whole.
 */
export async function liveActionPasses(
  judge: LiveJudge,
  input: {
    app: string;
    actions: readonly HostScreenAction[];
    observation: HostScreenObservation;
    secrets: string[];
    scope: { runId: string; spaceId: string; userId: string; botId: string; threadId: string };
    signal?: AbortSignal;
  },
): Promise<boolean> {
  const actions = redactSecrets(
    input.actions.map((action) => JSON.stringify(action)).join("\n"),
    input.secrets,
  );
  if (actions.length > MAX_ACTIONS_CHARS) return false;
  const rows = redactSecrets(input.observation.tree, input.secrets);
  // Cut rows could hide the element being clicked.
  if (rows.length > MAX_ROWS_CHARS) return false;
  const signal = deadlineSignal(TIMEOUT_MS, input.signal);
  const { runId, spaceId, userId, botId, threadId } = input.scope;
  const image = judge.acceptsImages ? input.observation.image : undefined;
  const reply = async () => {
    let text = "";
    for await (const event of judge.runtime.run(
      {
        botId,
        threadId,
        runId: `${runId}:live-judge`,
        usageOperationKind: "setup",
        onUsage: async (event) => {
          await judge.onUsage(event);
        },
        prompt: buildLiveJudgePrompt({
          app: input.app,
          title: input.observation.title,
          rows,
          actions,
        }),
        instructions: LIVE_JUDGE_INSTRUCTIONS,
        history: [],
        tools: [],
        model: judge.model,
        ...(image
          ? {
              currentTurnImages: [
                {
                  name: "window",
                  mimeType: image.mimeType,
                  data: Uint8Array.from(Buffer.from(image.data, "base64")),
                },
              ],
            }
          : {}),
      },
      {
        operationId: `live-judge:${runId}`,
        traceId: `live-judge:${runId}`,
        spaceId,
        userId,
        signal,
      },
    )) {
      if (event.type === "usage" && !event.accounted) await judge.onUsage(event);
      if (event.type === "done" && event.text) text = event.text.trim();
    }
    return text;
  };
  const text = await bestEffort("live.judge", reply());
  return Boolean(text) && parseAutoReviewJudgeText(text ?? "").decision === "pass";
}
