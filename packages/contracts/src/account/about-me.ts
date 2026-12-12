import * as z from "zod";
import { Id } from "../ids.js";

/** One remembered fact: a line of a memory document, found again by its position. */
const AboutMeEntrySchema = z.object({
  line: z.number().int().nonnegative(),
  text: z.string(),
});

export const AboutMeSchema = z.object({
  /** The city or area from Settings, which every bot reads. */
  location: z.string().nullable(),
  /** Facts about the person that all their bots share. */
  profile: z.object({
    revision: z.number().int().nonnegative(),
    entries: z.array(AboutMeEntrySchema),
  }),
  /** What each bot keeps privately about them, grouped by bot. */
  bots: z.array(
    z.object({
      spaceId: Id,
      spaceName: z.string(),
      botId: Id,
      botName: z.string(),
      documents: z.array(
        z.object({
          id: Id,
          revision: z.number().int().positive(),
          /** Entries that ended and were moved out of the bot's active memory. */
          archived: z.boolean(),
          entries: z.array(AboutMeEntrySchema),
        }),
      ),
    }),
  ),
});
export type AboutMe = z.infer<typeof AboutMeSchema>;

export const AboutMeEditInput = z.object({
  /** A bot's private memory document; omitted for the shared profile. */
  documentId: Id.optional(),
  revision: z.number().int().nonnegative(),
  line: z.number().int().nonnegative(),
  /** The entry's new text; null deletes it. */
  content: z.string().trim().min(1).max(500).nullable(),
});

/** The lines of a memory document that hold something, with their positions. */
export function aboutMeEntries(content: string): Array<z.infer<typeof AboutMeEntrySchema>> {
  return content
    .replace(/\r\n/g, "\n")
    .split("\n")
    .flatMap((text, line) => (text.trim() ? [{ line, text: text.trim() }] : []));
}

/** `content` with the entry at `line` replaced, or removed when `text` is null; null if no entry is there. */
export function withAboutMeEntry(
  content: string,
  line: number,
  text: string | null,
): string | null {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  if (!lines[line]?.trim()) return null;
  if (text === null) lines.splice(line, 1);
  else lines[line] = text.replace(/\s*\n\s*/g, " ");
  return lines.join("\n");
}
