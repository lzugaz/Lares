import * as z from "zod";
import { Id } from "../ids.js";

/** The longest space search query the server accepts, in UTF-16 units (JavaScript string length). */
export const SEARCH_QUERY_MAX_LENGTH = 200;

export const SearchHitKindSchema = z.enum(["conversation", "message", "file", "link", "routine"]);

export const SearchHitSchema = z
  .object({
    kind: SearchHitKindSchema,
    botId: Id.optional(),
    botName: z.string().optional(),
    groupId: Id.optional(),
    groupName: z.string().optional(),
    title: z.string(),
    snippet: z.string(),
    messageId: Id.optional(),
    seq: z.number().int().nonnegative().optional(),
    artifactId: Id.optional(),
    routineId: Id.optional(),
    url: z.string().optional(),
    /** When a matched message was sent. */
    createdAt: z.string().optional(),
  })
  .superRefine((input, ctx) => {
    const hasBot = Boolean(input.botId);
    const hasGroup = Boolean(input.groupId);
    if (hasBot === hasGroup) {
      ctx.addIssue({
        code: "custom",
        message: "Provide exactly one of botId or groupId",
        path: ["botId"],
      });
    }
  });
export type SearchHit = z.infer<typeof SearchHitSchema>;

export const SearchQueryOutputSchema = z.object({
  // Bot and group names (10), files and routines (8), then a page of messages (20).
  hits: z.array(SearchHitSchema).max(38),
  /** Send back as `cursor` for older matching messages; null once there are none. */
  nextCursor: z.string().nullable(),
});
