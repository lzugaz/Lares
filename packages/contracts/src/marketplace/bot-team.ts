import * as z from "zod";
import { BOT_INSTRUCTIONS_MAX_LENGTH, BOT_NAME_MAX_LENGTH } from "../bots/bot.js";
import { BotTemplateSchema } from "../bots/bot-template.js";

/** Import keys a team's bots are recorded under; agent imports cannot use them. */
export const BOT_TEAM_IMPORT_KEY_PREFIX = "team:";

const BOT_TEAM_MEMBER_MIN = 2;
const BOT_TEAM_MEMBER_MAX = 3;

const { id: slug, skills, routines, apps } = BotTemplateSchema.shape;

const oneLine = z.string().min(1).max(120);

/** Translated name and summary by locale, such as `pt-BR`. English is the file's own. */
const translations = z
  .record(
    z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/),
    z.strictObject({
      name: z.string().min(1).max(BOT_NAME_MAX_LENGTH).optional(),
      summary: oneLine.optional(),
    }),
  )
  .optional();

/**
 * Control, direction-override and invisible characters would let a downloaded file install text
 * its preview does not show. Joiners stay: scripts and emoji need them.
 */
const HIDDEN_CHARACTERS =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing them is the point.
  /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u200B\u2028-\u202E\u2060-\u2064\u2066-\u206F\uFEFF\u{E0000}-\u{E007F}]/u;

function hidesText(value: unknown): boolean {
  if (typeof value === "string") return HIDDEN_CHARACTERS.test(value);
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([key, item]) => hidesText(key) || hidesText(item));
}

const NO_HIDDEN_TEXT = { message: "Hidden characters are not allowed." };

const BotTeamMemberSchema = z.strictObject({
  id: slug,
  name: z.string().min(1).max(BOT_NAME_MAX_LENGTH),
  /** What the bot does, in one line; also how its teammates see it. */
  summary: oneLine,
  instructions: z.string().min(1).max(BOT_INSTRUCTIONS_MAX_LENGTH),
  skills,
  routines,
  apps,
});
export type BotTeamMember = z.infer<typeof BotTeamMemberSchema>;

function unique(values: string[]): boolean {
  return new Set(values.map((value) => value.toLowerCase())).size === values.length;
}

/**
 * A ready-made team, downloaded from the website and so untrusted: bots that share a group chat.
 * Strict at every level, with no field for keys, memory, history, models, servers, code or a
 * turned-on routine.
 */
export const BotTeamSchema = z
  .strictObject({
    id: slug,
    /** Bumped on any content change, so an install from an older preview is refused. */
    version: z.number().int().positive(),
    /** The lead's name. */
    name: z.string().min(1).max(BOT_NAME_MAX_LENGTH),
    summary: oneLine,
    translations,
    groupName: z.string().min(1).max(BOT_NAME_MAX_LENGTH),
    /** The lead's first message in the group chat. Plain text: no links, images or markup. */
    welcome: z
      .string()
      .min(1)
      .max(1200)
      .refine((text) => !/\]\s*[([:]|<|:\/\/|www\./i.test(text), "No links or markup."),
    /** The first is the lead, the one the person talks to. */
    members: z.array(BotTeamMemberSchema).min(BOT_TEAM_MEMBER_MIN).max(BOT_TEAM_MEMBER_MAX),
  })
  .refine((team) => !hidesText(team), NO_HIDDEN_TEXT)
  .refine((team) => team.members[0]?.name === team.name, "The lead has the team's name.")
  .refine(
    (team) =>
      unique(team.members.map((member) => member.id)) &&
      unique(team.members.map((member) => member.name)) &&
      unique(team.members.flatMap((member) => member.skills.map((skill) => skill.name))),
    "Members and skills need different names.",
  );
export type BotTeam = z.infer<typeof BotTeamSchema>;

export const BotTeamSummarySchema = z.strictObject({
  id: slug,
  version: z.number().int().positive(),
  name: z.string().min(1).max(BOT_NAME_MAX_LENGTH),
  summary: oneLine,
  translations,
});
type BotTeamSummary = z.infer<typeof BotTeamSummarySchema>;

/** `marketplace/index.json` on the website: what Marketplace lists before a team is opened. */
export const BotTeamIndexSchema = z
  .strictObject({ teams: z.array(BotTeamSummarySchema).max(50) })
  .refine((index) => !hidesText(index), NO_HIDDEN_TEXT)
  .refine((index) => unique(index.teams.map((team) => team.id)), "Team ids must differ.");
export type BotTeamIndex = z.infer<typeof BotTeamIndexSchema>;

/** A team's name and summary in `locale`, falling back to the file's English. */
export function botTeamCopy(
  team: Pick<BotTeamSummary, "name" | "summary" | "translations">,
  locale: string,
): { name: string; summary: string } {
  const found = team.translations?.[locale] ?? team.translations?.[locale.split("-")[0]!];
  return { name: found?.name ?? team.name, summary: found?.summary ?? team.summary };
}
