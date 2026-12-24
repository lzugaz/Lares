import * as z from "zod";

/** The connector (and app slug) behind each kind of account a person connects by password. */
export const ACCOUNT_CONNECTOR_IDS = {
  email: "email_account",
  calendar: "calendar_account",
} as const;

export const AccountKindSchema = z.enum(["email", "calendar"]);
export type AccountKind = z.infer<typeof AccountKindSchema>;

/** The preset whose server addresses the person types in. */
export const OTHER_ACCOUNT_PRESET = "other";

const AccountPresetSchema = z.object({
  id: z.string(),
  /** A company name, shown as it is; empty for the "other" preset. */
  name: z.string(),
  /** Address domains that select this preset. */
  domains: z.array(z.string()),
  /** The provider's own page about app passwords. */
  passwordHelpUrl: z.url().optional(),
  /** Where the provider makes one, when it has a page of its own for that. */
  passwordUrl: z.url().optional(),
  /** Why an app password cannot reach this provider. */
  unsupported: z.enum(["google_calendar", "microsoft_calendar", "microsoft_mail"]).optional(),
});
export type AccountPreset = z.infer<typeof AccountPresetSchema>;

export const AccountFormSchema = z.object({
  kind: AccountKindSchema,
  presets: z.array(AccountPresetSchema),
});

const host = z.string().trim().max(253);
const port = z.number().int().min(1).max(65535);

export const ConnectAccountInputSchema = z.object({
  kind: AccountKindSchema,
  preset: z.string().min(1).max(32),
  email: z.email().max(254),
  password: z.string().min(1).max(1024),
  /** Only for the "other" preset, and only what `kind` needs. */
  imapHost: host.optional(),
  imapPort: port.optional(),
  smtpHost: host.optional(),
  smtpPort: port.optional(),
  calendarUrl: z.string().trim().max(2048).optional(),
});
export type ConnectAccountInput = z.infer<typeof ConnectAccountInputSchema>;
