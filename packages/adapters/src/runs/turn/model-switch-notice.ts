import type { MessageModel, ModelSwitch } from "@lares/contracts";
import { messageModel } from "@lares/core";
import { storedMessageBlocks } from "@lares/db";
import { bestEffort } from "@lares/logging";
import type { RunContext } from "../assembly/run-context.js";
import { publishMessage } from "../assembly/run-messages.js";

/** How far back an identical notice counts as already said. */
const RECENT_REPLIES = 10;

const sameModel = (left: MessageModel | undefined, right: MessageModel) =>
  left?.provider === right.provider && left.modelId === right.modelId;

/**
 * Says in the chat, once, that the bot moved to another model or account. A model that stays
 * used up sends every reply the same way, so the line is not repeated until the old model has
 * answered again. A label only: failing to write it never fails the run.
 */
export async function announceModelSwitch(
  ctx: RunContext,
  change: ModelSwitch,
  publish: typeof publishMessage = publishMessage,
): Promise<void> {
  const { deps, run, runId, bot, thread } = ctx;
  await bestEffort(
    "run.model_switch_notice",
    (async () => {
      const recent = await deps.prisma.message.findMany({
        where: { threadId: thread.id, botId: bot.id, role: "bot" },
        orderBy: { seq: "desc" },
        take: RECENT_REPLIES,
      });
      for (const message of recent) {
        const said = storedMessageBlocks(message).find(
          (block) => block.kind === "meta" && block.modelSwitch,
        );
        if (said?.kind === "meta" && said.modelSwitch) {
          const { from, to } = said.modelSwitch;
          if (sameModel(from, change.from) && sameModel(to, change.to)) return;
          break;
        }
        // The old model has answered since, so leaving it again is news.
        const wrote = messageModel(message);
        if (!sameModel(change.from, change.to) && sameModel(wrote, change.from)) break;
      }
      await publish(
        deps,
        { ...run, id: runId, botId: bot.id, threadId: thread.id },
        "bot",
        [{ kind: "meta", text: "Switched to another model.", modelSwitch: change }],
        false,
      );
    })(),
  );
}
