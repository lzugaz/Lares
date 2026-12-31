import type { PushAction } from "@lares/adapter-kit";
import type { MessageBlock } from "@lares/contracts";
import { AGENT_IMPORT_ASK_ACTION_ID } from "@lares/contracts";
import { isApprovalAskBlock, isSecretAskBlock } from "@lares/core";
import type { PrismaClient } from "@lares/db";
import { storedMessageBlocks } from "@lares/db";
import { openCardName } from "../runs/waiting/waiting-state.js";

/** More or longer choices than a pulled-down notification can show are answered by typing. */
const MAX_CHOICES = 3;
const MAX_CHOICE_CHARS = 30;
/** A push shows this much of a message; a longer question is not answered from its buttons. */
const MAX_SHOWN_CHARS = 180;

type AskBlock = Extract<MessageBlock, { kind: "ask" }>;

/**
 * Whether the notification shows everything the approval card does, and the card is a routine
 * one. A card that asks every time (a purchase, something destructive) offers no "always".
 */
function isPlainApproval(ask: AskBlock, body: string): boolean {
  const ids = new Set(ask.actions?.map((action) => action.id));
  return (
    isApprovalAskBlock(ask) &&
    ids.has("always") &&
    [...ids].every((id) => id === "allow" || id === "always" || id === "deny") &&
    ask.actions?.find((action) => action.id === "allow")?.label === "Allow once" &&
    ask.text === `Allow ${body}?` &&
    Array.from(body).length <= MAX_SHOWN_CHARS &&
    !ask.detail &&
    !ask.outgoingDraft &&
    !ask.receipt &&
    !ask.instructionUpdate &&
    !ask.settingsUpdate &&
    !ask.routineUpdate &&
    !ask.input &&
    !ask.credential &&
    !ask.site &&
    !ask.anySite
  );
}

function askAction(ask: AskBlock, body: string, runId: string, messageId: string): PushAction {
  const review: PushAction = { type: "review" };
  if (ask.approvalEffectId) {
    return isPlainApproval(ask, body) ? { type: "approval", runId, messageId } : review;
  }
  if (isSecretAskBlock(ask) || ask.input === "secret" || ask.credential) return review;
  if (ask.moreQuestions?.length) return review;
  // That choice opens a flow in the app.
  if (ask.actions?.some((action) => action.id === AGENT_IMPORT_ASK_ACTION_ID)) return review;
  const choices = ask.actions ?? [];
  const fits =
    choices.length > 0 &&
    choices.length <= MAX_CHOICES &&
    choices.every((choice) => Array.from(choice.label).length <= MAX_CHOICE_CHARS) &&
    !ask.detail &&
    ask.text === body &&
    Array.from(body).length <= MAX_SHOWN_CHARS;
  return fits
    ? {
        type: "choices",
        runId,
        messageId,
        choices: choices.map(({ id, label }) => ({ id, label })),
      }
    : { type: "question", runId, messageId };
}

/**
 * What a "needs you" push may offer, read from the card the run actually stored. Anything this
 * cannot classify only opens the app.
 */
export async function helpPushAction(
  prisma: PrismaClient,
  input: { runId: string; body: string },
): Promise<PushAction> {
  const run = await prisma.run.findUnique({
    where: { id: input.runId },
    select: { status: true },
  });
  if (!run) return { type: "review" };
  const messages = await prisma.message.findMany({
    where: { runId: input.runId, role: "bot" },
    orderBy: { seq: "desc" },
    take: 5,
  });
  for (const message of messages) {
    const blocks = storedMessageBlocks(message);
    for (const block of blocks) {
      if (block.kind === "tool_question" && block.status === "pending") return { type: "review" };
      if (block.kind === "ask" && block.status !== "answered") {
        return askAction(block, input.body, input.runId, message.id);
      }
    }
    if (openCardName(blocks) !== null) return { type: "review" };
  }
  // A finished reply that ends in a question is answered by writing back.
  return { type: run.status === "completed" ? "message" : "review" };
}
