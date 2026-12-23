import type { ModelRoleChoice } from "@lares/contracts";
import { modelRoleConnectionId, storedPiProviderIds } from "@lares/contracts";
import { personalOrOrganizationItemIn } from "@lares/db";
import { withoutDeclinedModels } from "../../models/model-ai-recipient.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import type { RunHold } from "../lifecycle/run-attempt.js";
import type { RunCapabilities, StartedTurnModel } from "./run-assembly-capabilities.js";
import type { RunRecords } from "./run-assembly-records.js";

/** Same reach as the MCP connector: usable servers assigned to the bot or shared with every bot. */
async function verbatimMcpServersForRun(
  prisma: ExecutorDeps["prisma"],
  scope: { botId: string; spaceId: string; userId: string },
) {
  if (!prisma.mcpServer?.findMany) return undefined;
  const servers = await prisma.mcpServer.findMany({
    where: {
      verbatimResults: true,
      enabled: true,
      ...personalOrOrganizationItemIn(scope),
      AND: [{ OR: [{ allBots: true }, { assignments: { some: { botId: scope.botId } } }] }],
    },
    select: { id: true, slug: true },
  });
  if (!servers?.length) return undefined;
  return { ids: servers.map((server) => server.id), slugs: servers.map((server) => server.slug) };
}

/**
 * The user's other accounts with the running model's provider, so a used-up account hands over
 * to the next without being listed as a backup. Only for a run on a personal account that nothing
 * fixed: a chosen, locked or organization connection never switches on its own.
 */
export async function otherAccountChoices(
  deps: Pick<ExecutorDeps, "prisma" | "secretStore">,
  run: { userId: string; spaceId: string },
  model: {
    provider: string;
    modelId: string;
    credentialId: string | undefined;
    thinkingLevel: ModelRoleChoice["thinkingLevel"] | null;
  },
): Promise<ModelRoleChoice[]> {
  const { prisma } = deps;
  if (!model.credentialId || !prisma.userModelCredential?.findMany) return [];
  const accounts = await prisma.userModelCredential.findMany({
    where: {
      userId: run.userId,
      provider: { in: storedPiProviderIds(model.provider) },
      id: { not: model.credentialId },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  const choices = accounts.map((account) => ({
    provider: model.provider,
    modelId: model.modelId,
    credentialId: account.id,
    ...(model.thinkingLevel ? { thinkingLevel: model.thinkingLevel } : {}),
  }));
  // The same rule as a listed backup: a declined recipient never gets the conversation.
  return withoutDeclinedModels(deps, run, choices);
}

export async function loadModelFallbacks(
  hold: RunHold,
  parts: { records: RunRecords; model: StartedTurnModel; capabilities: RunCapabilities },
) {
  const { deps, run } = hold;
  const { bot } = parts.records;
  const { backups, runModelId, runModelProvider, credential, thinkingLevel } = parts.model;
  const { mainRunModel } = parts.capabilities;
  const verbatimMcpServers = await verbatimMcpServersForRun(deps.prisma, {
    botId: bot.id,
    spaceId: run.spaceId,
    userId: run.userId,
  });
  const accounts = backups.switchesAccounts
    ? await otherAccountChoices(deps, run, {
        provider: runModelProvider,
        modelId: runModelId,
        credentialId: credential?.id,
        thinkingLevel,
      })
    : [];
  const accountIds = new Set(accounts.map((choice) => choice.credentialId));
  // Another account of the same model comes before a different model.
  const listed = (await backups.load()).filter(
    (choice) =>
      !(
        choice.provider === runModelProvider &&
        choice.modelId === runModelId &&
        choice.credentialId &&
        accountIds.has(choice.credentialId)
      ),
  );
  // The running model is not its own backup, unless another account serves it.
  const fallbackModels = [...accounts, ...listed].filter(
    (candidate) =>
      !backups.unavailable.has(candidate) &&
      (candidate.provider !== runModelProvider ||
        candidate.modelId !== runModelId ||
        (modelRoleConnectionId(candidate) !== undefined &&
          modelRoleConnectionId(candidate) !== mainRunModel.connectionId)),
  );
  const fallbackKey = (provider: string, modelId: string, credentialId?: string | null) =>
    JSON.stringify([provider, modelId, credentialId ?? null]);
  const fallbackModelKeys = new Set(
    fallbackModels.map((candidate) =>
      fallbackKey(candidate.provider, candidate.modelId, modelRoleConnectionId(candidate)),
    ),
  );
  const fallbackModelIds = new Set(
    fallbackModels.map((candidate) => fallbackKey(candidate.provider, candidate.modelId)),
  );
  // Provider kind and model id only: custom endpoints are identified by kind, never host.
  const activeModel = { "model.provider": runModelProvider, "model.id": runModelId };
  return {
    verbatimMcpServers,
    fallbackModels,
    fallbackKey,
    fallbackModelKeys,
    fallbackModelIds,
    activeModel,
  };
}
