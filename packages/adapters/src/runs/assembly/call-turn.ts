import { isCallClientNonce } from "@lares/core";
import type { RunHold } from "../lifecycle/run-attempt.js";

/** Whether the person said this turn on a live call. */
export async function answersCall(
  deps: Pick<RunHold["deps"], "prisma">,
  run: Pick<RunHold["run"], "trigger" | "sourceMessageId">,
) {
  if ((run.trigger !== "user" && run.trigger !== "follow_up") || !run.sourceMessageId) return false;
  const source = await deps.prisma.message.findUnique({
    where: { id: run.sourceMessageId },
    select: { clientNonce: true },
  });
  return isCallClientNonce(source?.clientNonce);
}
