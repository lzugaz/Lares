import type { Actor, SettingsScope, VoiceStatus } from "@lares/contracts";
import { accountPreferencesChangesScope } from "@lares/db";
import type { RouterContext } from "../routes/context.js";
import {
  createLiveCalls,
  endLiveCall,
  liveCallStatus,
  setLiveCall,
  startLiveCall,
} from "./live-call.js";
import { effectiveVoiceStatus } from "./voice.js";

/** The voice routes for live calls, and what they add to the voice status. */
export function liveCallRoutes({ deps, authed }: RouterContext) {
  const calls = deps.liveCalls ?? createLiveCalls();
  const status = async (actor: Actor, voice: VoiceStatus, scope?: SettingsScope) => ({
    ...voice,
    ...(await liveCallStatus(deps, actor, scope)),
  });
  return {
    status,
    handlers: {
      setLiveCall: authed.voice.setLiveCall.handler(async ({ context, input }) => {
        await setLiveCall(deps, calls, context.actor, input);
        await deps.events.publishSpaceChange?.(
          accountPreferencesChangesScope(context.actor.userId),
          "preferences",
        );
        return status(context.actor, await effectiveVoiceStatus(deps, context.actor));
      }),
      startLiveCall: authed.voice.startLiveCall.handler(async ({ context, input }) =>
        startLiveCall(deps, calls, context.actor, { ...input, signal: context.signal }),
      ),
      endLiveCall: authed.voice.endLiveCall.handler(async ({ context, input }) => {
        await endLiveCall(deps, calls, context.actor, input);
        return { ok: true as const };
      }),
    },
  };
}
