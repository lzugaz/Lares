type WaitingSnapshot = {
  activeRuns?: readonly { id: string; status: string; userId?: string }[];
  messages: readonly {
    runId?: string;
    blocks: readonly { kind: string; status?: string; approvalEffectId?: string }[];
  }[];
};

/** What a paused run of this person's is waiting for them to do, if one is. */
export function waitingOnYou(
  snapshot: WaitingSnapshot | null | undefined,
  meId: string | undefined,
): "approval" | "answer" | "takeover" | null {
  const run = snapshot?.activeRuns?.find(
    (candidate) =>
      (candidate.status === "waiting_input" || candidate.status === "waiting_takeover") &&
      (!candidate.userId || candidate.userId === meId),
  );
  if (!snapshot || !run) return null;
  if (run.status === "waiting_takeover") return "takeover";
  const ask = snapshot.messages
    .findLast((message) => message.runId === run.id)
    ?.blocks.findLast(
      (block) =>
        block.kind === "mcp_approval" || (block.kind === "ask" && block.status !== "answered"),
    );
  return ask?.kind === "mcp_approval" || ask?.approvalEffectId ? "approval" : "answer";
}
