import { oc } from "@orpc/contract";
import * as z from "zod";
import { BotAvatarSetSchema } from "../bots/bot-avatar.js";
import { Id } from "../ids.js";

/** What a bot is waiting on the person for. */
const WaitingNeedSchema = z.enum([
  "approval",
  "answer",
  "signin",
  "takeover",
  "connect",
  "reply",
  "failure",
]);
export type WaitingNeed = z.infer<typeof WaitingNeedSchema>;

export const WaitingEntrySchema = z.object({
  id: Id,
  need: WaitingNeedSchema,
  /** The question, app name or error; empty for approvals, whose card says what they do. */
  detail: z.string(),
  spaceId: Id,
  /** The app path that opens the exact spot. */
  path: z.string(),
  botId: Id,
  botName: z.string(),
  botColor: z.string(),
  botAvatarSet: BotAvatarSetSchema,
  since: z.string(),
});
export type WaitingEntry = z.infer<typeof WaitingEntrySchema>;

/** Everything waiting on the signed-in person, across their Spaces, oldest first. */
export const waitingRpc = {
  waiting: {
    list: oc.output(z.object({ entries: z.array(WaitingEntrySchema) })),
  },
};
