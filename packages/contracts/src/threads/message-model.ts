import * as z from "zod";

/** Why "Best for the job" used the model it did. */
export const ModelPickSchema = z.enum(["quick", "hard", "picture", "kept"]);
export type ModelPick = z.infer<typeof ModelPickSchema>;

/** The model that wrote a bot's message. Never the connection or account it ran on. */
export const MessageModelSchema = z.object({
  provider: z.string(),
  modelId: z.string(),
  pick: ModelPickSchema.optional(),
});
export type MessageModel = z.infer<typeof MessageModelSchema>;

const ModelSwitchReasonSchema = z.enum(["limit", "sign_in", "error"]);
export type ModelSwitchReason = z.infer<typeof ModelSwitchReasonSchema>;

/** A run that moved to another model or account, and why. Clients word the line themselves. */
export const ModelSwitchSchema = z.object({
  from: MessageModelSchema,
  to: MessageModelSchema,
  reason: ModelSwitchReasonSchema,
});
export type ModelSwitch = z.infer<typeof ModelSwitchSchema>;
