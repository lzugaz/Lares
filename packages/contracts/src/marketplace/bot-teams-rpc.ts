import { oc } from "@orpc/contract";
import * as z from "zod";
import { BotTemplateSchema } from "../bots/bot-template.js";
import { Id } from "../ids.js";
import { BotTeamSchema, BotTeamSummarySchema } from "./bot-team.js";

const teamId = BotTemplateSchema.shape.id;
/** Of the file's content, so only what was shown is installed. */
const digest = z.string().regex(/^[0-9a-f]{64}$/);

const BotTeamListingSchema = BotTeamSummarySchema.extend({
  /** The group chat of the installed team, while it exists. */
  groupId: Id.nullable(),
});
export type BotTeamListing = z.infer<typeof BotTeamListingSchema>;

const BotTeamPreviewSchema = z.object({
  team: BotTeamSchema,
  digest,
  groupId: Id.nullable(),
});
export type BotTeamPreview = z.infer<typeof BotTeamPreviewSchema>;

export const botTeamsRpc = {
  botTeams: {
    /** `unavailable` when the team list could not be downloaded or read. */
    list: oc.output(z.object({ teams: z.array(BotTeamListingSchema), unavailable: z.boolean() })),
    get: oc.input(z.strictObject({ teamId })).output(BotTeamPreviewSchema),
    install: oc
      .input(
        z.strictObject({
          teamId,
          /** The version and content the user saw. */
          version: z.number().int().positive(),
          digest,
        }),
      )
      .output(
        z.object({
          groupId: Id,
          /** False when the team was already installed and was returned instead. */
          created: z.boolean(),
        }),
      ),
    /** Archives the team's group chat and bots; restoring the group brings them back. */
    remove: oc.input(z.strictObject({ teamId })).output(z.object({ ok: z.literal(true) })),
  },
};
