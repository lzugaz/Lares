import { oc } from "@orpc/contract";
import { z } from "zod";

export const OWNER_PHONE_PATTERN = /^\+[1-9]\d{7,14}$/;

const OwnerContactChannelSchema = z.enum(["off", "text", "call"]);
export type OwnerContactChannel = z.infer<typeof OwnerContactChannelSchema>;

const OwnerContactStatusSchema = z.object({
  /** Phone providers this server can connect, with their display names. */
  providers: z.array(z.object({ id: z.string(), name: z.string() })),
  connected: z.boolean(),
  phoneNumber: z.string().optional(),
  /** False until the owner enters the code sent to their number. */
  verified: z.boolean(),
  notify: OwnerContactChannelSchema,
});
export type OwnerContactStatus = z.infer<typeof OwnerContactStatusSchema>;

/** The signed-in user's own phone: how their bots text or call them when they need them. */
export const ownerContactRpc = {
  ownerContact: {
    status: oc.output(OwnerContactStatusSchema),
    /** Saves the provider account and number, then texts a code to the number. */
    connect: oc
      .input(
        z.object({
          provider: z.string().min(1).max(40),
          accountSid: z.string().trim().min(1).max(100),
          authToken: z.string().trim().min(1).max(200),
          fromNumber: z.string().trim().regex(OWNER_PHONE_PATTERN),
          phoneNumber: z.string().trim().regex(OWNER_PHONE_PATTERN),
        }),
      )
      .output(OwnerContactStatusSchema),
    verify: oc
      .input(
        z.object({
          code: z
            .string()
            .trim()
            .regex(/^\d{6}$/),
        }),
      )
      .output(OwnerContactStatusSchema),
    setNotify: oc
      .input(z.object({ channel: OwnerContactChannelSchema }))
      .output(OwnerContactStatusSchema),
    disconnect: oc.output(OwnerContactStatusSchema),
  },
};
