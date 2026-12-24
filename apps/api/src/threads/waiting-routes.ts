import { waitingPath, waitingStates } from "@lares/adapters";
import { resolveBotAvatarSet } from "@lares/contracts";
import { runAsSystem } from "@lares/db";
import type { RouterContext } from "../routes/context.js";

/** What is waiting on the signed-in user: only their own, in Spaces they still belong to. */
export function waitingRoutes(ctx: RouterContext) {
  const { deps, authed } = ctx;
  return {
    waiting: {
      list: authed.waiting.list.handler(async ({ context }) => {
        const states = await runAsSystem("list what waits on a person across their Spaces", () =>
          waitingStates(deps.prisma, context.actor.userId),
        );
        return {
          entries: states.map((state) => ({
            id: state.item.id,
            need: state.need,
            detail: state.detail,
            spaceId: state.item.spaceId,
            path: waitingPath(state),
            botId: state.bot.id,
            botName: state.bot.name,
            botColor: state.bot.color,
            botAvatarSet: resolveBotAvatarSet(state.bot.avatarSet),
            since: state.item.since.toISOString(),
          })),
        };
      }),
    },
  };
}
