import * as z from "zod";
import { Id } from "../ids.js";

export const KnowledgeFoldersSchema = z.object({
  /** False where the server may not read folders: the deployment has not turned it on. */
  enabled: z.boolean(),
  folders: z.array(
    z.object({
      id: Id,
      path: z.string(),
      files: z.number().int().nonnegative(),
      passages: z.number().int().nonnegative(),
      /** Files left out because they are hidden, credentials, too large or not plain text. */
      skipped: z.number().int().nonnegative(),
      /** More files than the index holds. */
      truncated: z.boolean(),
      /** This server cannot read the folder. */
      unreadable: z.boolean(),
    }),
  ),
});
export type KnowledgeFolders = z.infer<typeof KnowledgeFoldersSchema>;

export const KnowledgeFolderAddInput = z.object({ path: z.string().trim().min(1).max(1024) });
