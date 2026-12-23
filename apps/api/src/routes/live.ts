import { endLive, renewLive, startLive } from "../live/live-sessions.js";
import { stopThreadRuns } from "../threads/thread-stop.js";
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
          if (target.threadId === session.threadId)
            await stopThreadRuns(deps, context.actor, target);
        }
        return { ok: true as const };
      }),
    },
  };
}
