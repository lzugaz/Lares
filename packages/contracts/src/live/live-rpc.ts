import { oc } from "@orpc/contract";
import { z } from "zod";
import { Id } from "../ids.js";

const session = z.object({ sessionId: Id });

export const liveRpc = {
  live: {
    /**
     * Lets one of your own bots use one computer until the session ends, idles out or the app
     * stops renewing it. `deviceId` is null for the computer this server itself runs on.
     */
    start: oc
      .input(z.object({ botId: Id, deviceId: z.string().min(1).max(64).nullable() }))
      .output(session),
    /** Keeps the session while the app runs; `spoke` also resets the idle timeout. */
    renew: oc
      .input(session.extend({ spoke: z.boolean().optional() }))
      .output(z.object({ active: z.boolean() })),
    /** Revokes the grant and stops the work said in it. */
    end: oc.input(session).output(z.object({ ok: z.literal(true) })),
  },
};
