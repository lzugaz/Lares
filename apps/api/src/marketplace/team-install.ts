import type {
  Actor,
  BotTeam,
  BotTeamMember,
  ConnectionCatalogItem,
  MessageBlock,
} from "@lares/contracts";
import { BOT_TEMPLATE_CHANGED } from "@lares/contracts";
import { renameRoutineSkillMentions } from "@lares/core";
import type { createRepos, Prisma, PrismaClient } from "@lares/db";
import {
  appendEventInTransaction,
  createThreadMessageInTransaction,
  insertGroup,
  lockSpaceForContentCreation,
  withTransactionRetry,
} from "@lares/db";
import { bestEffort } from "@lares/logging";
import { ORPCError } from "@orpc/server";
import type { AgentImportServices, ImportedBotRequest } from "../bots/agent-import.js";
import { savedTimeZone, writeImportedBot } from "../bots/agent-import.js";
import {
  holdSkills,
  templateAppCards,
  templatePlan,
  unchangedSkills,
} from "../bots/bot-templates.js";
import type { MarketplaceSource } from "./marketplace-source.js";
import { botTeamDigest } from "./marketplace-source.js";
import {
  installedTeamGroups,
  releaseTeamKeys,
  TEAM_SOURCE,
  teamKey,
  teamRecord,
} from "./team-records.js";

/** Three bots with their skills and routines take longer than one. */
const INSTALL_TIMEOUT = { maxWait: 10_000, timeout: 30_000 };

type TeamInstallServices<PreparedKey = unknown> = {
  imports: AgentImportServices<PreparedKey>;
  createBot: ReturnType<typeof createRepos>["createBot"];
  source: MarketplaceSource;
  appCatalog: () => Promise<ConnectionCatalogItem[]>;
};

/** One member, written the way a template's bot is: paused routines and a setup checklist. */
function memberRequest(
  services: AgentImportServices,
  actor: Actor,
  member: BotTeamMember,
): ImportedBotRequest {
  let reusedRows: Parameters<typeof holdSkills>[1] = [];
  const request: ImportedBotRequest = {
    digest: "",
    name: member.name,
    description: member.summary,
    selection: {
      instructions: ["instructions"],
      memory: [],
      skills: member.skills.map((skill) => skill.name),
      model: false,
      mcpServers: [],
      routines: member.routines.map((_, index) => `routine-${index}`),
      apiKeys: [],
      leftovers: [],
      workspaceFiles: [],
    },
    build: async () => {
      const built = templatePlan(
        { ...member, description: member.summary },
        await savedTimeZone(services.prisma, actor),
      );
      const { reused, rows } = await unchangedSkills(services.prisma, actor, member.skills);
      reusedRows = rows;
      built.plan.skills = built.plan.skills.filter((skill) => !reused.has(skill.id));
      request.selection.skills = built.plan.skills.map((skill) => skill.id);
      for (const [id, routine] of built.routineInputs) {
        built.routineInputs.set(id, {
          ...routine,
          prompt: renameRoutineSkillMentions(routine.prompt, reused),
        });
      }
      return built;
    },
    beforeWrite: (tx) => holdSkills(tx, reusedRows),
  };
  return request;
}

/** The lead's walkthrough, then a card for each app a member wants that isn't connected. */
async function postWelcome(
  tx: Prisma.TransactionClient,
  actor: Actor,
  chat: { threadId: string; leadBotId: string },
  messages: MessageBlock[][],
) {
  let seq = 0;
  for (const blocks of messages) {
    const message = await createThreadMessageInTransaction(tx, {
      threadId: chat.threadId,
      role: "bot",
      botId: chat.leadBotId,
      blocks,
    });
    const event = await appendEventInTransaction(tx, {
      spaceId: actor.spaceId,
      threadId: chat.threadId,
      botId: chat.leadBotId,
      type: "thread.message.created",
      payload: { messageId: message.id, role: "bot", blocks },
    });
    seq = event.seq;
  }
  return seq;
}

/**
 * Installs the team the person was shown: bots, skills, paused routines and the group chat in one
 * transaction, so a failure leaves nothing behind. Installing again returns the existing team.
 */
export async function installTeam<PreparedKey>(
  services: TeamInstallServices<PreparedKey>,
  actor: Actor,
  input: { teamId: string; version: number; digest: string },
): Promise<{ groupId: string; created: boolean }> {
  const { imports } = services;
  const prisma: PrismaClient = imports.prisma;
  const existing = async (db: Parameters<typeof installedTeamGroups>[0]) =>
    (await installedTeamGroups(db, actor, [input.teamId])).get(input.teamId);
  const installed = await existing(prisma);
  if (installed) return { groupId: installed, created: false };

  const team: BotTeam = await services.source.team(input.teamId);
  if (team.version !== input.version || botTeamDigest(team) !== input.digest) {
    throw new ORPCError("PRECONDITION_FAILED", {
      message: "This team changed. Look at it again before installing it.",
      data: { reason: BOT_TEMPLATE_CHANGED },
    });
  }
  const apps = [...new Set(team.members.flatMap((member) => member.apps))];
  const catalog = apps.length ? await services.appCatalog() : [];

  // Told only after the commit: nothing may see a team that could still roll back.
  const after: Array<() => Promise<unknown>> = [];
  const result = await withTransactionRetry(() => {
    after.length = 0;
    return prisma.$transaction(async (tx) => {
      // Holds back a second install of the same team until this one commits.
      await lockSpaceForContentCreation(tx, { spaceId: actor.spaceId, userId: actor.userId });
      const raced = await existing(tx);
      if (raced) return { groupId: raced, created: false };
      await releaseTeamKeys(tx, actor, team.id);
      const within: AgentImportServices<PreparedKey> = {
        ...imports,
        createBot: (owner, bot) => services.createBot(owner, { ...bot, transaction: tx }),
        notifyThread: async (threadId, seq) => {
          after.push(() => imports.notifyThread(threadId, seq));
        },
        announceRoutine: async (...args) => {
          after.push(() => imports.announceRoutine(...args));
        },
      };
      const botIds: string[] = [];
      for (const member of team.members) {
        const { bot } = await writeImportedBot(
          within,
          actor,
          memberRequest(within as AgentImportServices, actor, member),
        );
        botIds.push(bot.id);
      }
      const { groupId, threadId } = await insertGroup(tx, actor, { name: team.groupName, botIds });
      const cards = templateAppCards({ apps }, catalog);
      const seq = await postWelcome(tx, actor, { threadId, leadBotId: botIds[0]! }, [
        [{ kind: "text", text: team.welcome }],
        ...(cards.length ? [cards] : []),
      ]);
      after.push(() => imports.notifyThread(threadId, seq));
      for (const [index, member] of team.members.entries()) {
        await tx.agentImport.updateMany({
          where: { spaceId: actor.spaceId, userId: actor.userId, botId: botIds[index]! },
          data: {
            source: TEAM_SOURCE,
            importKey: teamKey(team.id, index === 0 ? undefined : member.id),
            created: teamRecord(groupId, index === 0),
          },
        });
      }
      return { groupId, created: true };
    }, INSTALL_TIMEOUT);
  });
  for (const tell of after) await bestEffort("installed team notice", tell());
  return result;
}
