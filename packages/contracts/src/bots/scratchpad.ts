import * as z from "zod";
import { ConversationModeSchema, Id } from "../ids.js";

export const ScratchpadItemStatusSchema = z.enum(["open", "parked", "done"]);

export const SCRATCHPAD_NOTES_MAX_LENGTH = 4_000;
export const MAX_SCRATCHPAD_STEPS = 20;
export const SCRATCHPAD_STEP_MAX_LENGTH = 200;

/** The plan of a goal, in order. Open work without one is a plain item. */
export const ScratchpadStepsSchema = z
  .array(
    z.object({
      title: z.string().trim().min(1).max(SCRATCHPAD_STEP_MAX_LENGTH),
      done: z.boolean().default(false),
    }),
  )
  .max(MAX_SCRATCHPAD_STEPS);
export type ScratchpadStep = z.infer<typeof ScratchpadStepsSchema>[number];

export const ScratchpadItemSchema = z.object({
  id: Id,
  botId: Id,
  title: z.string(),
  status: ScratchpadItemStatusSchema,
  notes: z.string(),
  /** Absent from older servers. */
  steps: ScratchpadStepsSchema.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ScratchpadItem = z.infer<typeof ScratchpadItemSchema>;

/** Trimmed like the bot name, so a blank title is refused instead of stored. */
export const ScratchpadItemTitle = z.string().trim().min(1).max(200);

export const CreateScratchpadItemInput = z.object({
  botId: Id,
  title: ScratchpadItemTitle,
  status: ScratchpadItemStatusSchema.default("open"),
  notes: z.string().max(SCRATCHPAD_NOTES_MAX_LENGTH).default(""),
  /** The mode the member drafted under, so a switch since refuses the item instead of moving it. */
  conversationMode: ConversationModeSchema.optional(),
});
