import { runAsSystem } from "@lares/db";
import type { RouterContext } from "../routes/context.js";
import { awayBrief, seeAway, touchAway } from "./away-brief.js";

/** "While you were away": only ever about the signed-in user, in Spaces they still belong to. */
export function awayRoutes(ctx: RouterContext) {
  const { deps, authed } = ctx;
  const brief = async (userId: string) => ({
    brief: await runAsSystem("brief a person on their absence across their Spaces", () =>
      awayBrief(deps.prisma, userId),
    ),
  });
  return {
    away: {
      get: authed.away.get.handler(({ context }) => brief(context.actor.userId)),
      touch: authed.away.touch.handler(async ({ context }) => {
        const { userId } = context.actor;
        await runAsSystem("record that a person is here", () => touchAway(deps.prisma, userId));
        return brief(userId);
      }),
      seen: authed.away.seen.handler(async ({ context, input }) => {
        const { userId } = context.actor;
        const since = new Date(input.since);
        if (!Number.isNaN(since.getTime())) {
          await runAsSystem("mark an absence seen", () => seeAway(deps.prisma, userId, since));
        }
        return { ok: true as const };
      }),
    },
  };
}
