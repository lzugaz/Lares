import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CreateRoutineInput } from "../routines/routine.js";
import { BotTeamIndexSchema, BotTeamSchema, botTeamCopy } from "./bot-team.js";

/** The files the website serves; an invalid one would be refused by every server. */
const folder = path.resolve(import.meta.dirname, "../../../../site/public/marketplace");
const read = (file: string) => JSON.parse(readFileSync(path.join(folder, file), "utf8"));

const index = BotTeamIndexSchema.parse(read("index.json"));
const teams = index.teams.map((entry) => BotTeamSchema.parse(read(`${entry.id}.json`)));

/** Connection catalog apps a team may ask for. */
const CATALOG_APPS = [
  "github",
  "gmail",
  "googlecalendar",
  "googledocs",
  "googledrive",
  "googlesheets",
  "notion",
  "slack",
];

describe("website team files", () => {
  it("lists every team file, with the file's own name, summary and version", () => {
    const files = readdirSync(folder).filter((file) => file !== "index.json");
    expect(files.sort()).toEqual(index.teams.map((entry) => `${entry.id}.json`).sort());
    expect(teams.map(({ id, version, name, summary }) => ({ id, version, name, summary }))).toEqual(
      index.teams.map(({ id, version, name, summary }) => ({ id, version, name, summary })),
    );
  });

  it("only asks for catalog apps, and only mentions skills the same bot brings", () => {
    for (const member of teams.flatMap((team) => team.members)) {
      expect(CATALOG_APPS).toEqual(expect.arrayContaining(member.apps));
      for (const routine of member.routines) {
        CreateRoutineInput.parse({ ...routine, botId: "bot", timezone: "UTC", active: false });
        const named = member.skills.filter((skill) => routine.prompt.includes(`@${skill.name}`));
        expect(named.length, `${member.name}: ${routine.name}`).toBeGreaterThan(0);
      }
    }
  });
});

describe("team schema", () => {
  const team = teams[0]!;
  const [lead, second, ...rest] = team.members;
  const withLead = (change: object) => ({
    ...team,
    members: [{ ...lead, ...change }, second, ...rest],
  });

  it.each([
    ["a key", { ...team, apiKeys: [{ provider: "x", value: "y" }] }],
    ["a server", withLead({ mcpServers: [] })],
    ["memory", withLead({ memory: "remember this" })],
    ["a turned-on routine", withLead({ routines: [{ ...lead!.routines[0], active: true }] })],
    ["code", withLead({ skills: [{ ...lead!.skills[0], files: { "run.sh": "echo" } }] })],
    ["one bot", { ...team, members: [lead] }],
    ["four bots", { ...team, members: [...team.members, { ...second, id: "x", name: "X" }] }],
    ["a lead under another name", withLead({ name: "Somebody else" })],
    ["invisible text", withLead({ instructions: "Hello\u{E0041}" })],
    ["reordered text", withLead({ instructions: "Hello \u202Edlrow" })],
    ["a link in the first message", { ...team, welcome: "See [here](https://example.com)" }],
    ["an image in the first message", { ...team, welcome: "![x][y]" }],
  ])("refuses %s", (_name, value) => {
    expect(BotTeamSchema.safeParse(value).success).toBe(false);
  });

  it("keeps the joiners that scripts and emoji need", () => {
    expect(BotTeamSchema.safeParse(withLead({ instructions: "می‌شود 👩‍💻" })).success).toBe(true);
  });

  it("uses a translated name or summary where the file has one", () => {
    const translated = { ...team, translations: { pt: { summary: "Resumo" } } };
    expect(botTeamCopy(translated, "pt-BR")).toEqual({ name: team.name, summary: "Resumo" });
    expect(botTeamCopy(translated, "de")).toEqual({ name: team.name, summary: team.summary });
  });
});
