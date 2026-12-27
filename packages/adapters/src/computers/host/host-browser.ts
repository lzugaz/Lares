import type { PageBrowserResult } from "@lares/adapter-kit";
import { MAX_BROWSER_UPLOAD_FILES } from "@lares/adapter-kit";
import { z } from "zod";

const text = z.string().max(100_000);
const ref = z.string().max(32);
const downloads = z.string().max(4096).optional();

/**
 * The page commands this computer's browser takes. Steps that carry a saved login, card or pay
 * token lose the value here: the browser on a person's own computer never types one.
 */
export const hostBrowserCommand = z.discriminatedUnion("command", [
  z.object({ command: z.literal("navigate"), url: z.url({ protocol: /^https?$/ }), downloads }),
  z.object({ command: z.literal("snapshot"), query: z.string().max(200).optional(), downloads }),
  z.object({
    command: z.literal("act"),
    actions: z
      .array(
        z.union([
          z.object({
            kind: z.literal("click"),
            ref,
            approved: z.boolean().optional(),
            site: z.string().max(300).optional(),
            label: z.string().max(1000).optional(),
            amount: z.string().max(200).optional(),
            total: z.string().max(200).optional(),
          }),
          z.object({
            kind: z.literal("upload"),
            ref,
            paths: z.array(z.string().max(4096)).min(1).max(MAX_BROWSER_UPLOAD_FILES),
            roots: z.array(z.string().max(4096)).max(8).optional(),
          }),
          z
            .object({ kind: z.enum(["fill", "type", "pay_token"]), origin: z.string() })
            .transform(() => ({ kind: "saved" as const })),
          z.object({ kind: z.literal("saved") }),
          z.object({ kind: z.enum(["fill", "type"]), ref, text }),
        ]),
      )
      .min(1)
      .max(24),
    downloads,
  }),
  z.object({
    command: z.literal("purchase_check"),
    actions: z
      .array(z.object({ kind: z.string().max(32), ref: ref.optional() }))
      .max(24)
      .optional(),
  }),
]);
export type HostBrowserCommand = z.infer<typeof hostBrowserCommand>;

export interface HostBrowserScope {
  /** Whose signed-in browser: one profile per bot computer, never the person's own. */
  profile: string;
  /** The running bot, which keeps a tab of its own in a browser its team shares. */
  session: string;
  /** The bot's workspace on this computer: uploads come from it and downloads go to it. */
  workspace: string;
  signal: AbortSignal;
}

/** The browser installed on this computer, in a window and profile of the bot's own. */
export interface HostBrowser {
  run(scope: HostBrowserScope, request: HostBrowserCommand): Promise<PageBrowserResult>;
  /** Closes a bot computer's browser and deletes its profile with every sign-in. */
  forget(profile: string): Promise<void>;
  close(): Promise<void>;
}
