import type { MessageBlock } from "@lares/contracts";
import type { PrismaClient } from "@lares/db";
import { describe, expect, it } from "vitest";
import { buildApprovalAskBlock } from "../approvals/approval-ask.js";
import { helpPushAction } from "./push-action.js";

function action(blocks: MessageBlock[], body: string, status = "waiting_input") {
  const prisma = {
    run: { findUnique: async () => ({ status }) },
    message: { findMany: async () => [{ id: "message-1", blocks }] },
  } as unknown as PrismaClient;
  return helpPushAction(prisma, { runId: "run-1", body });
}

const card = { runId: "run-1", messageId: "message-1" };
const question = (extra: Record<string, unknown> = {}): MessageBlock => ({
  kind: "ask",
  text: "Which day?",
  status: "pending",
  ...extra,
});

describe("helpPushAction", () => {
  const approval = (tool: string, args: Record<string, unknown>) =>
    buildApprovalAskBlock("effect-1", tool, args, []) as Extract<MessageBlock, { kind: "ask" }>;

  it("offers Allow once only when the card shows nothing the push does not", async () => {
    const plain = approval("computer_reset", {});
    const body = plain.text.slice("Allow ".length, -1);
    expect(await action([plain], body)).toEqual({ type: "approval", ...card });
    // Arguments on the card, a title naming more than the push, or an ask-every-time action.
    expect(await action([{ ...plain, detail: "to: someone@example.test" }], body)).toEqual({
      type: "review",
    });
    expect(await action([plain], "Something else")).toEqual({ type: "review" });
    expect(
      await action(
        [
          {
            ...plain,
            actions: [
              { id: "allow", label: "Allow once" },
              { id: "deny", label: "Deny" },
            ],
          } as MessageBlock,
        ],
        body,
      ),
    ).toEqual({ type: "review" });
  });

  it("never offers a purchase, a password or a secret", async () => {
    const plain = approval("computer_reset", {});
    const body = plain.text.slice("Allow ".length, -1);
    const receipt = {
      items: [{ name: "Tea", amount: "3" }],
      total: "3",
      amountSource: "page" as const,
    };
    expect(await action([{ ...plain, receipt }], body)).toEqual({ type: "review" });
    for (const purpose of ["password", "api_key", "otp"] as const)
      expect(await action([question({ input: "secret", purpose })], "Which day?")).toEqual({
        type: "review",
      });
  });

  it("offers up to three short choices, otherwise a reply", async () => {
    const choices = (count: number, label = "Day") =>
      Array.from({ length: count }, (_, i) => ({ id: `c${i}`, label: `${label} ${i}` }));
    expect(await action([question({ actions: choices(3) })], "Which day?")).toEqual({
      type: "choices",
      ...card,
      choices: choices(3),
    });
    const reply = { type: "question", ...card };
    expect(await action([question({ actions: choices(4) })], "Which day?")).toEqual(reply);
    expect(await action([question({ actions: choices(2, "x".repeat(40)) })], "Which day?")).toEqual(
      reply,
    );
    expect(await action([question()], "Which day?")).toEqual(reply);
  });

  it("opens the app for an answered card, and replies to a finished turn's question", async () => {
    const answered = question({ status: "answered" });
    expect(await action([answered], "Which day?")).toEqual({ type: "review" });
    expect(await action([{ kind: "text", text: "Which day?" }], "x", "completed")).toEqual({
      type: "message",
    });
  });
});
