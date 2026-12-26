import { answerScreenHelper, prepareScreenHelper, runScreenHelper } from "@lares/adapters";
import { ClientError } from "@lares/core";
import type { RouterContext } from "../routes/context.js";
import { HEARTBEAT, withHeartbeats } from "../routes/shared.js";

export function screenHelperRoutes(ctx: RouterContext) {
  const { deps, authed } = ctx;
  const helper = () => {
    if (!deps.screenHelper)
      throw new ClientError("BAD_REQUEST", "This server can't use a computer's screen.");
    return { ...deps.screenHelper, prisma: deps.prisma };
  };
  return {
    screenHelper: {
      run: authed.screenHelper.run.handler(async function* ({ context, input }) {
        const { userId, spaceId } = context.actor;
        const running = helper();
        const events = withHeartbeats(context, (signal) =>
          runScreenHelper(running, { userId, spaceId }, input, signal),
        );
        for await (const event of events)
          yield event === HEARTBEAT ? { type: "alive" as const } : event;
      }),
      prepare: authed.screenHelper.prepare.handler(async ({ context, input, signal }) => {
        const { userId, spaceId } = context.actor;
        await prepareScreenHelper(helper(), { userId, spaceId }, input, signal);
        return { ok: true as const };
      }),
      answer: authed.screenHelper.answer.handler(async ({ context, input }) => {
        await answerScreenHelper(helper().realtime, context.actor.userId, input);
        return { ok: true as const };
      }),
    },
  };
}
