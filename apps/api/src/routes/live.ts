import { stopThreadRuns } from "@lares/adapters";
import { endLive, renewLive, startLive } from "../live/live-sessions.js";
import { resolveThreadTarget } from "../threads/thread-target.js";
import type { RouterContext } from "./context.js";

export function liveRoutes(ctx: RouterContext) {
  const { deps, authed } = ctx;
  return {
    live: {
      start: authed.live.start.handler(({ context, input }) =>
        startLive(deps, context.actor, input),
      ),
      renew: authed.live.renew.handler(({ context, input }) =>
        renewLive(deps, context.actor, input),
      ),
      end: authed.live.end.handler(async ({ context, input }) => {
        const session = await endLive(deps, context.actor, input.sessionId);
        if (session) {
          const target = await resolveThreadTarget(deps.prisma, context.actor, {
            botId: session.botId,
          });
          if (target.threadId === session.threadId) {
            // Typed tasks, routines and queued follow-ups never used the grant, so they go on.
            await stopThreadRuns(deps, context.actor, target, { liveSessionId: session.id });
          }
        }
        return { ok: true as const };
      }),
    },
  };
}
