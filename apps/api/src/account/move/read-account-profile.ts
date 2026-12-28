import type { SecretStore } from "@lares/adapter-kit";
import type { StoredModelSecret } from "@lares/adapters";
import {
  listPiCatalog,
  openVaultValue,
  parseModelSecret,
  voiceCatalogEntry,
} from "@lares/adapters";
import type { AccountExportProfile, AccountExportSecrets } from "@lares/contracts";
import { BotSecretAuth, VaultPolicy } from "@lares/contracts";
import { messagingProviderName } from "@lares/core";
import type { PrismaClient } from "@lares/db";
import { readJsonColumn, runAsSystem } from "@lares/db";
import { getLogger } from "@lares/logging";
import { localOllamaUrl } from "../../models/local-models.js";

export type AccountMoveDeps = { prisma: PrismaClient; secrets: SecretStore };

/** The deployment's own Ollama provider, whose bot pins name a model downloaded on this server. */
const DEPLOYMENT_LOCAL_PROVIDER = "local";

/**
 * The account's settings and the list of things a new computer must set up itself; with
 * `includeSecrets`, also the passwords and keys, for the caller to encrypt at once. Errors are
 * logged by row id only: nothing opened here may reach a log.
 */
export async function readAccountProfile(
  deps: AccountMoveDeps,
  userId: string,
  includeSecrets: boolean,
): Promise<{ profile: AccountExportProfile; secrets: AccountExportSecrets | null }> {
  return runAsSystem("read an account's settings for its own export", () =>
    read(deps, userId, includeSecrets),
  );
}

async function read(deps: AccountMoveDeps, userId: string, includeSecrets: boolean) {
  const { prisma } = deps;
  const own = { userId };
  const byAge = [{ createdAt: "asc" as const }, { id: "asc" as const }];
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const secrets: AccountExportSecrets = { models: [], voices: [], vault: [] };
  const connections: AccountExportProfile["connections"] = {
    models: [],
    voices: [],
    vault: [],
    apps: [],
    messaging: [],
  };

  const [about, rules, allowRules, roles, preferences, voicePreferences] = await Promise.all([
    prisma.userProfile.findUnique({ where: own }),
    prisma.userActionApprovalRule.findMany({
      where: { userId, effect: { in: ["require_approval", "deny"] } },
      orderBy: byAge,
    }),
    prisma.userActionApprovalRule.count({ where: { userId, effect: "always_allow" } }),
    prisma.userModelRoleChoice.findMany({
      where: own,
      orderBy: [{ role: "asc" }, { position: "asc" }],
    }),
    prisma.userModelPreference.findMany({ where: own, orderBy: { createdAt: "asc" } }),
    prisma.userVoicePreference.findMany({ where: own, orderBy: { createdAt: "asc" } }),
  ]);
  const spaceAllowRules = await prisma.actionApprovalRule.count({
    where: { createdByUserId: userId, effect: "always_allow" },
  });

  const localModels = new Set<string>();
  const localConnections = new Set<string>();
  const ollamaUrl = `${localOllamaUrl()}/v1`;
  for (const credential of await prisma.userModelCredential.findMany({
    where: own,
    orderBy: byAge,
  })) {
    let value: string | undefined;
    let secret: StoredModelSecret | undefined;
    try {
      const row = await prisma.secret.findFirstOrThrow({
        where: { id: credential.secretId, userId },
      });
      value = await deps.secrets.load(row.ciphertext, row.id);
      secret = parseModelSecret(value);
    } catch {
      getLogger().warn("account.export.connection_unreadable", { "credential.id": credential.id });
    }
    // A sign-in rotates its tokens and belongs to the computer that made it.
    const signIn = secret?.kind === "oauth" || secret?.kind === "cli";
    // An unrenamed connection is labelled with its provider's id, which isn't for the screen.
    const name =
      credential.label === credential.provider
        ? (providerNames().get(credential.provider) ?? credential.label)
        : credential.label;
    connections.models.push({ id: credential.id, name, signIn });
    if (secret?.kind === "openai_compatible" && isOllama(secret.baseUrl, ollamaUrl)) {
      localConnections.add(credential.id);
      for (const modelId of secret.enabledModelIds ?? []) localModels.add(modelId);
    }
    if (includeSecrets && value !== undefined && !signIn)
      secrets.models.push({
        id: credential.id,
        provider: credential.provider,
        label: credential.label,
        supportsImages: credential.supportsImages,
        value,
      });
  }
  for (const choice of [...roles, ...preferences])
    if (choice.credentialId && localConnections.has(choice.credentialId) && choice.modelId)
      localModels.add(choice.modelId);
  for (const bot of await prisma.bot.findMany({
    where: { userId, modelId: { not: null } },
    select: { modelProvider: true, modelId: true, modelCredentialId: true },
  }))
    if (
      bot.modelId &&
      (bot.modelProvider === DEPLOYMENT_LOCAL_PROVIDER ||
        (bot.modelCredentialId && localConnections.has(bot.modelCredentialId)))
    )
      localModels.add(bot.modelId);

  for (const credential of await prisma.userVoiceCredential.findMany({
    where: own,
    orderBy: byAge,
  })) {
    connections.voices.push({
      id: credential.id,
      name: voiceCatalogEntry(credential.provider)?.name ?? credential.provider,
    });
    if (!includeSecrets) continue;
    try {
      const row = await prisma.secret.findFirstOrThrow({
        where: { id: credential.secretId, userId },
      });
      secrets.voices.push({
        id: credential.id,
        provider: credential.provider,
        value: await deps.secrets.load(row.ciphertext, row.id),
      });
    } catch {
      getLogger().warn("account.export.voice_unreadable", { "credential.id": credential.id });
    }
  }

  const vault = await prisma.vaultCredential.findMany({
    // A Space being deleted is not exported, so neither is its vault.
    where: { userId, OR: [{ spaceId: null }, { space: { deletingAt: null } }] },
    orderBy: byAge,
    include: { bots: true, limits: true },
  });
  for (const item of vault) {
    connections.vault.push({ id: item.id, name: item.title || item.name });
    if (!includeSecrets) continue;
    try {
      secrets.vault.push({
        id: item.id,
        spaceId: item.spaceId,
        name: item.name,
        title: item.title,
        note: item.note,
        origin: item.origin,
        auth: readJsonColumn(
          BotSecretAuth,
          item.auth,
          { table: "vault_credentials", column: "auth", id: item.id },
          "reject",
        ),
        policy: VaultPolicy.parse(item.policy),
        alsoOn: item.alsoOn,
        value: await openVaultValue(prisma, deps.secrets, item),
        limitedIn: item.limits.map((limit) => limit.spaceId),
        botIds: item.bots.map((bot) => bot.botId),
      });
    } catch {
      getLogger().warn("account.export.vault_unreadable", { "credential.id": item.id });
    }
  }

  const [integrations, mcpServers, memory, identities, installations, folders] = await Promise.all([
    prisma.connection.findMany({ where: own, orderBy: byAge, select: { displayName: true } }),
    prisma.mcpServer.findMany({ where: own, orderBy: byAge, select: { name: true } }),
    prisma.spaceMemoryConfig.findMany({ where: own, select: { provider: true } }),
    prisma.messagingIdentity.findMany({ where: own, select: { provider: true } }),
    prisma.messagingInstallation.findMany({ where: own, select: { provider: true } }),
    prisma.userKnowledgeFolder.findMany({ where: own, orderBy: byAge }),
  ]);
  connections.apps = unique([
    ...integrations.map((row) => row.displayName),
    ...mcpServers.map((row) => row.name),
    ...memory.map((row) => row.provider),
  ]);
  connections.messaging = unique(
    [...identities, ...installations].map((row) => messagingProviderName(row.provider)),
  );

  const profile: AccountExportProfile = {
    settings: {
      timezone: user.timezone,
      location: user.location,
      locale: user.locale,
      labs: user.labs,
      composerModelPicker: user.composerModelPicker,
      streamReplies: user.streamReplies,
      notificationSounds: user.notificationSounds,
      botCalls: user.botCalls,
      awayBrief: user.awayBrief,
      avatarStyle: user.avatarStyle,
      botAvatarSet: user.botAvatarSet,
      privacyMode: user.privacyMode,
    },
    aboutMe: about?.content ?? "",
    approvalRules: rules.map((rule) => ({
      effect: rule.effect === "deny" ? "deny" : "require_approval",
      matchKind: rule.matchKind,
      matchValue: rule.matchValue,
    })),
    allowRulesLeftOut: allowRules + spaceAllowRules,
    modelRoles: roles.flatMap((row) =>
      row.credentialId
        ? [
            {
              role: row.role,
              position: row.position,
              provider: row.provider,
              modelId: row.modelId,
              thinkingLevel: row.thinkingLevel,
              connection: row.credentialId,
            },
          ]
        : [],
    ),
    modelPreferences: preferences.map((row) => ({
      connection: row.credentialId,
      modelId: row.modelId,
      thinkingLevel: row.thinkingLevel,
    })),
    voicePreferences: voicePreferences.map((row) => ({
      connection: row.credentialId,
      voiceId: row.voiceId,
      speechModel: row.speechModel,
      isDefault: row.isDefault,
    })),
    connections,
    localModels: [...localModels],
    knowledgeFolders: folders.map((folder) => folder.path),
  };
  return { profile, secrets: includeSecrets ? secrets : null };
}

function isOllama(baseUrl: string, configured: string): boolean {
  if (baseUrl.replace(/\/+$/, "") === configured) return true;
  return URL.canParse(baseUrl) && new URL(baseUrl).port === "11434";
}

function providerNames(): Map<string, string> {
  return new Map(
    listPiCatalog().map((entry) => [entry.provider, entry.providerName ?? entry.provider]),
  );
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}
