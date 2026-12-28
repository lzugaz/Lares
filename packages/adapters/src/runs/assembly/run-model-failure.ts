import { backOffRoutineAfterAccountError } from "../../routines/routine-backoff.js";
import { pauseRoutineAfterRepeatedFailures } from "../../routines/routine-failure-pause.js";
import type { RunHold } from "../lifecycle/run-attempt.js";
import { failRunBeforeTurn } from "../lifecycle/run-lifecycle.js";

/** Fails a run whose model cannot start. */
export function modelFailureFor(hold: RunHold, botName: string) {
  const { deps, run, attempt, workerId, fence } = hold;
  // A missing or refused connection of the user's own fails every scheduled run alike.
  return async (message: string, accountFailure = false) => {
    const failed = await failRunBeforeTurn(
      deps,
      run,
      botName,
      { attemptId: attempt.id, workerId, fence },
      message,
    );
    if (failed && run.trigger === "routine" && run.routineId) {
      const ref = { routineId: run.routineId, userId: run.userId };
      if (accountFailure) await backOffRoutineAfterAccountError(deps, ref);
      // The model setup the user chose cannot start, which only they can change.
      await pauseRoutineAfterRepeatedFailures(deps, {
        ...ref,
        spaceId: run.spaceId,
        botId: run.botId,
      });
    }
  };
}
