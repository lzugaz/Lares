import { ClientError } from "@lares/core";
import { storedMessageBlocks } from "@lares/db";
import {
  JOIN_MEETING,
  joinMeetingArgs,
  LEAVE_MEETING,
} from "../../meetings/meeting-chat.tool-definition.js";
import { meetingActor, personSentLink } from "../../meetings/meeting-chat-join.js";
import type { RunContext } from "../assembly/run-context.js";
import { messageBlocksText } from "../assembly/run-replies.prompt.js";
import type { ToolHandlers } from "./run-tool-gate.js";
import { preparePlaceCall } from "./run-tools-phone-calls.js";

const NOT_HERE = { error: "Joining a meeting needs the user's own chat with you." };

/** Why this run may not join this link, or undefined when it may. */
async function joinMeetingRefusal(ctx: RunContext, link: string) {
  const { deps, run, source } = ctx;
  if (!deps.chatMeetings || !source.meetingChat || !source.ownerStartedRun) return NOT_HERE;
  if (await ctx.trust.receivedOutsideMessage()) return NOT_HERE;
  const message = run.sourceMessageId
    ? await deps.prisma.message.findFirst({
        where: { id: run.sourceMessageId, role: "user" },
        select: { id: true, blocks: true },
      })
    : null;
  if (!message || !personSentLink(messageBlocksText(storedMessageBlocks(message)), link)) {
    return { error: "Ask the user to send the meeting link in a message to you." };
  }
  return undefined;
}

/** What the approval card says, so the person consents knowing what happens. */
function joinMeetingSummary(botName: string, link: string) {
  return {
    title: "Join this meeting?",
    lines: [
      link,
      `Joins as “${botName} (Lares notes)” and only listens.`,
      "Get permission to record and share the transcript with this Space.",
    ],
    onceOnly: true,
  };
}

/** The card for a call or a meeting join, checked before the person is asked. */
export async function prepareOwnCard(
  ctx: RunContext,
  name: "place_call" | "join_meeting",
  args: Record<string, unknown>,
) {
  if (name === "place_call") return preparePlaceCall(ctx, args);
  const link = String(args.link ?? "").trim();
  return (
    (await joinMeetingRefusal(ctx, link)) ?? {
      args: { link },
      summary: joinMeetingSummary(ctx.bot.name, link),
    }
  );
}

export const meetingToolHandlers: ToolHandlers = {
  async [JOIN_MEETING](ctx, call) {
    const input = joinMeetingArgs.safeParse(call.args);
    if (!input.success) return call.finish({ error: "Pass the meeting link." });
    const refused = await joinMeetingRefusal(ctx, input.data.link);
    if (refused) return call.finish(refused);
    try {
      await ctx.deps.chatMeetings!.join(meetingActor(ctx.run), ctx.bot.id, input.data.link, true);
    } catch (error) {
      if (!(error instanceof ClientError)) throw error;
      return call.finish({ error: error.message });
    }
    return call.finish({ ok: true, status: "joining" });
  },
  async [LEAVE_MEETING](ctx, call) {
    const meetings = ctx.deps.chatMeetings;
    if (!meetings || !ctx.source.meetingChat) return call.finish(NOT_HERE);
    const actor = meetingActor(ctx.run);
    const { meetings: rows } = await meetings.list(actor, ctx.bot.id);
    const open = rows.filter(({ status }) => ["joining", "waiting", "joined"].includes(status));
    for (const { id } of open) await meetings.leave(actor, id);
    return call.finish(open.length ? { ok: true } : { error: "You are not in a meeting." });
  },
};
