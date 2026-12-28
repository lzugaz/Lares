import type { AdapterContext, SecretStore } from "@lares/adapter-kit";
import {
  assertAllowedOpenAiCompatibleUrl,
  assertHttpsForKeyedOpenAiCompatibleUrl,
  assertModelProviderAllowed,
  parseModelSecret,
  storeBotSecret,
  voiceCatalogEntry,
} from "@lares/adapters";
import type {
  AccountExportProfile,
  AccountExportSecrets,
  AccountImportActions,
  Actor,
} from "@lares/contracts";
import { LabFeatureSchema, resolveBotAvatarSet } from "@lares/contracts";
import type { PrismaClient } from "@lares/db";
import { runAsSystem, setSpaceSettingOverride } from "@lares/db";
import { getLogger } from "@lares/logging";

export type RestoreDeps = {
  prisma: PrismaClient;
  secrets: SecretStore;
  /** Whether model servers on this computer or its network may be connected. */
  allowPrivateEndpoint: boolean;
};

/** Where the archive's Spaces and bots ended up. */
export type ImportedIds = {
  spaces: Map<string, string>;
  bots: Map<string, { id: string; spaceId: string }>;
  /** Imported bots whose own model ran on a connection of the source account. */
  botConnections: Array<{ botId: string; connection: string }>;
};

/**
 * Applies the account's own settings and, when the passphrase opened them, its passwords and keys.
 * Runs after every Space imported, and each item stands alone: one that cannot be restored is left
 * for the person to add again rather than undoing the import. Failures are logged without values.
 */
export function restoreAccount(
  deps: RestoreDeps,
  actor: Actor,
  profile: AccountExportProfile,
  secrets: AccountExportSecrets | null,
  imported: ImportedIds,
): Promise<{ actions: AccountImportActions; secretsRestored: number }> {
  return runAsSystem("restore an account's settings from its own export", () =>
    new AccountRestore(deps, actor, profile, imported).run(secrets),
  );
}

class AccountRestore {
  /** Source connection id to the connection that holds it here. */
  private readonly models = new Map<string, string>();
  private readonly voices = new Map<string, string>();
  private readonly vault = new Set<string>();

  constructor(
    private readonly deps: RestoreDeps,
    private readonly actor: Actor,
    private readonly profile: AccountExportProfile,
    private readonly imported: ImportedIds,
  ) {}

  async run(secrets: AccountExportSecrets | null) {
    await this.attempt("settings", () => this.settings());
    for (const model of secrets?.models ?? []) await this.attempt("model", () => this.model(model));
    for (const voice of secrets?.voices ?? []) await this.attempt("voice", () => this.voice(voice));
    for (const item of secrets?.vault ?? [])
      await this.attempt("vault", () => this.vaultItem(item));
    await this.attempt("model_choices", () => this.modelChoices());
    await this.attempt("voice_choices", () => this.voiceChoices());

    const { connections } = this.profile;
    const actions: AccountImportActions = {
      signIn: [
        ...connections.models.filter((model) => model.signIn).map((model) => model.name),
        ...connections.apps,
      ],
      addKeys: [
        ...connections.models.filter((model) => !model.signIn && !this.models.has(model.id)),
        ...connections.voices.filter((voice) => !this.voices.has(voice.id)),
        ...connections.vault.filter((item) => !this.vault.has(item.id)),
      ].map((entry) => entry.name),
      messaging: connections.messaging,
      localModels: this.profile.localModels,
      folders: this.profile.knowledgeFolders,
      allowRulesLeftOut: this.profile.allowRulesLeftOut,
    };
    return {
      actions,
      secretsRestored: this.models.size + this.voices.size + this.vault.size,
    };
  }

  private async attempt(what: string, restore: () => Promise<void>) {
    try {
      await restore();
    } catch (error) {
      // Only the error's kind: a message can quote the value that failed.
      getLogger().warn("account.import.restore_failed", {
        what,
        error: error instanceof Error ? error.name : typeof error,
      });
    }
  }

  private async settings() {
    const { prisma } = this.deps;
    const userId = this.actor.userId;
    const { settings, aboutMe, approvalRules } = this.profile;
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { labs: true },
    });
    const labs = settings.labs.filter((lab) => LabFeatureSchema.safeParse(lab).success);
    await prisma.user.update({
      where: { id: userId },
      data: {
        ...(settings.timezone && isTimezone(settings.timezone)
          ? { timezone: settings.timezone }
          : {}),
        ...(settings.location ? { location: settings.location.slice(0, 200) } : {}),
        ...(settings.locale ? { locale: settings.locale.slice(0, 35) } : {}),
        labs: [...new Set([...user.labs, ...labs])],
        composerModelPicker: settings.composerModelPicker,
        streamReplies: settings.streamReplies,
        notificationSounds: settings.notificationSounds,
        avatarStyle: settings.avatarStyle.slice(0, 40),
        botAvatarSet: resolveBotAvatarSet(settings.botAvatarSet),
        // Only ever turned off: an import never lets bots ring someone who stopped them.
        ...(settings.botCalls === false ? { botCalls: false } : {}),
        ...(settings.awayBrief === false ? { awayBrief: false } : {}),
        // Only ever turned on: an import never loosens what this account already keeps private.
        ...(settings.privacyMode ? { privacyMode: true } : {}),
      },
    });
    if (aboutMe.trim()) {
      const about = await prisma.userProfile.findUnique({ where: { userId } });
      if (!about) await prisma.userProfile.create({ data: { userId, content: aboutMe } });
      else if (!about.content.trim())
        await prisma.userProfile.update({
          where: { userId },
          data: { content: aboutMe, revision: { increment: 1 } },
        });
    }
    if (approvalRules.length)
      await prisma.userActionApprovalRule.createMany({
        data: approvalRules.map((rule) => ({ userId, ...rule })),
        skipDuplicates: true,
      });
  }

  private context(): AdapterContext {
    return {
      operationId: "account-import",
      traceId: "account-import",
      spaceId: this.actor.spaceId,
      userId: this.actor.userId,
      signal: new AbortController().signal,
    };
  }

  /** The secret row for `value`, sealed with this install's own key. */
  private async seal(value: string, kind: "model" | "voice") {
    const stored = await this.deps.secrets.put(value, this.context());
    return {
      id: stored.id,
      userId: this.actor.userId,
      spaceId: null,
      kind,
      ciphertext: stored.ciphertext,
    };
  }

  private async model(model: AccountExportSecrets["models"][number]) {
    const { prisma } = this.deps;
    const userId = this.actor.userId;
    assertModelProviderAllowed(model.provider);
    const parsed = parseModelSecret(model.value);
    // Sign-ins are never exported; one in a file was not written by Lares.
    if (parsed.kind !== "api_key" && parsed.kind !== "openai_compatible") return;
    if (parsed.kind === "openai_compatible") {
      const url = assertAllowedOpenAiCompatibleUrl(parsed.baseUrl, {
        allowPrivate: this.deps.allowPrivateEndpoint,
      });
      assertHttpsForKeyedOpenAiCompatibleUrl(
        url,
        parsed.apiKey,
        Object.keys(parsed.headers ?? {}).length > 0,
      );
    }
    const existing = await prisma.userModelCredential.findFirst({
      where: { userId, provider: model.provider, label: model.label },
      select: { id: true },
    });
    // A connection already here under that name is kept as it is.
    if (existing) {
      this.models.set(model.id, existing.id);
      return;
    }
    const secret = await this.seal(model.value, "model");
    const credential = await prisma.$transaction(async (tx) => {
      await tx.secret.create({ data: secret });
      return tx.userModelCredential.create({
        data: {
          userId,
          provider: model.provider,
          label: model.label,
          secretId: secret.id,
          supportsImages: model.supportsImages,
        },
      });
    });
    this.models.set(model.id, credential.id);
  }

  private async voice(voice: AccountExportSecrets["voices"][number]) {
    const { prisma } = this.deps;
    const userId = this.actor.userId;
    if (!voiceCatalogEntry(voice.provider)) return;
    const existing = await prisma.userVoiceCredential.findFirst({
      where: { userId, provider: voice.provider },
      select: { id: true },
    });
    if (existing) {
      this.voices.set(voice.id, existing.id);
      return;
    }
    const secret = await this.seal(voice.value, "voice");
    const credential = await prisma.$transaction(async (tx) => {
      await tx.secret.create({ data: secret });
      return tx.userVoiceCredential.create({
        data: { userId, provider: voice.provider, secretId: secret.id },
      });
    });
    this.voices.set(voice.id, credential.id);
  }

  private async vaultItem(item: AccountExportSecrets["vault"][number]) {
    const { prisma } = this.deps;
    const userId = this.actor.userId;
    const spaceId = item.spaceId === null ? null : this.imported.spaces.get(item.spaceId);
    // Its Space did not come across, so neither does the credential.
    if (spaceId === undefined) return;
    if (spaceId) await setSpaceSettingOverride(prisma, { userId, spaceId }, "credentials", true);
    const owner = { userId, spaceId: spaceId ?? this.actor.spaceId };
    await storeBotSecret({
      prisma,
      secretStore: this.deps.secrets,
      scope: { ...owner, vault: spaceId ? "space" : "account" },
      destination: { name: item.name, origin: item.origin, auth: item.auth } as Parameters<
        typeof storeBotSecret
      >[0]["destination"],
      plaintext: item.value,
      // "allow" is the default, and some kinds of item refuse to have it spelled out.
      ...(item.policy === "allow" ? {} : { policy: item.policy }),
      title: item.title,
      note: item.note,
      ...(item.alsoOn.length ? { alsoOn: item.alsoOn } : {}),
      createOnly: true,
    });
    const credential = await prisma.vaultCredential.findFirstOrThrow({
      where: { userId, spaceId, name: item.name },
      select: { id: true },
    });
    const limits = item.limitedIn.flatMap((source) => this.imported.spaces.get(source) ?? []);
    const bots = item.botIds.flatMap((source) => this.imported.bots.get(source) ?? []);
    try {
      await prisma.$transaction(async (tx) => {
        await tx.vaultCredentialLimit.createMany({
          data: limits.map((limited) => ({
            userId,
            spaceId: limited,
            credentialId: credential.id,
          })),
        });
        await tx.vaultCredentialBot.createMany({
          data: bots
            .filter((bot) => limits.includes(bot.spaceId))
            .map((bot) => ({
              userId,
              spaceId: bot.spaceId,
              botId: bot.id,
              credentialId: credential.id,
            })),
        });
      });
    } catch (error) {
      // Without its limits the credential would be open to every bot, so it does not stay.
      await prisma.vaultCredential.delete({ where: { id: credential.id } });
      throw error;
    }
    this.vault.add(item.id);
  }

  /** The account's model choices, only where this account has none of its own. */
  private async modelChoices() {
    const { prisma } = this.deps;
    const userId = this.actor.userId;
    for (const { botId, connection } of this.imported.botConnections) {
      const credentialId = this.models.get(connection);
      if (credentialId)
        await prisma.bot.updateMany({
          where: { id: botId, userId, modelProvider: { not: null } },
          data: { modelCredentialId: credentialId },
        });
    }
    const taken = new Set(
      (await prisma.userModelRoleChoice.findMany({ where: { userId } })).map((row) => row.role),
    );
    const positions = new Map<string, number>();
    const roles = this.profile.modelRoles.flatMap(({ connection, ...choice }) => {
      const credentialId = this.models.get(connection);
      if (!credentialId || taken.has(choice.role)) return [];
      const position = positions.get(choice.role) ?? 0;
      positions.set(choice.role, position + 1);
      return [{ ...choice, position, credentialId, userId }];
    });
    if (roles.length) await prisma.userModelRoleChoice.createMany({ data: roles });
    if (await prisma.userModelPreference.count({ where: { userId } })) return;
    const preferences = this.profile.modelPreferences.flatMap(({ connection, ...preference }) => {
      const credentialId = this.models.get(connection);
      return credentialId ? [{ ...preference, credentialId, userId }] : [];
    });
    if (preferences.length)
      await prisma.userModelPreference.createMany({ data: preferences, skipDuplicates: true });
  }

  private async voiceChoices() {
    const { prisma } = this.deps;
    const userId = this.actor.userId;
    if (await prisma.userVoicePreference.count({ where: { userId } })) return;
    const preferences = this.profile.voicePreferences.flatMap(({ connection, ...preference }) => {
      const credentialId = this.voices.get(connection);
      return credentialId ? [{ ...preference, credentialId, userId }] : [];
    });
    if (preferences.length)
      await prisma.userVoicePreference.createMany({ data: preferences, skipDuplicates: true });
  }
}

function isTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
