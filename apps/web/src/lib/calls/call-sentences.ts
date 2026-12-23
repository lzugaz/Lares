import type { ThreadMessage } from "@lares/contracts";

/** One sentence after another, with a full stop only where the first has no ending of its own. */
export function thenSay(first: string, next: string): string {
  return /[.!?…]["'”’)\]]*\s*$/.test(first) ? `${first.trimEnd()} ${next}` : `${first}. ${next}`;
}

/** The live message shows a tool at work, so the next words are a while off. */
export function replyHeldByTool(live: ThreadMessage | undefined): boolean {
  return Boolean(
    live?.blocks.some(
      (block) =>
        block.kind === "steps" ||
        (block.kind === "progress" && (block.activity || block.pendingToolNames?.length)),
    ),
  );
}
