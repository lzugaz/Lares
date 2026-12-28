import { oc } from "@orpc/contract";
import * as z from "zod";
import { BotAvatarSetSchema } from "../bots/bot-avatar.js";
import { Id } from "../ids.js";
import { WaitingEntrySchema } from "./waiting.js";

/** A finished piece of work: `detail` is the routine's name or the start of the bot's reply. */
const AwayDoneSchema = WaitingEntrySchema.omit({ need: true });
export type AwayDone = z.infer<typeof AwayDoneSchema>;

/** What happened between the person leaving and coming back, a few lines of each. */
const AwayBriefSchema = z.object({
  /** When the absence began; marks this brief as seen. */
  since: z.string(),
  /** The personal assistant giving the brief, or null when the account has none. */
  assistant: z
    .object({ botId: Id, name: z.string(), color: z.string(), avatarSet: BotAvatarSetSchema })
    .nullable(),
  needs: z.array(WaitingEntrySchema),
  failed: z.array(WaitingEntrySchema),
  done: z.array(AwayDoneSchema),
  /** How many more each part holds than it lists. */
  more: z.object({ needs: z.number(), failed: z.number(), done: z.number() }),
});
export type AwayBrief = z.infer<typeof AwayBriefSchema>;

const Result = z.object({ brief: AwayBriefSchema.nullable() });

export const awayRpc = {
  away: {
    /** Reads the brief without counting as activity, so an unattended reload changes nothing. */
    get: oc.output(Result),
    /** The person did something just now. Returns the brief when that ended an absence. */
    touch: oc.output(Result),
    /** The brief that began at `since` has been seen, on every device. */
    seen: oc.input(z.object({ since: z.string() })).output(z.object({ ok: z.literal(true) })),
  },
};
