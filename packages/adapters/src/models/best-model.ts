import { totalmem } from "node:os";
import type { SecretStore } from "@lares/adapter-kit";
import type { MessageBlock } from "@lares/contracts";
import { isModelImageBlock } from "@lares/contracts";
import type { BestCandidate, BestRequest } from "@lares/core";
import {
  chooseBestModel,
  latestModelChoices,
  modelOptionKey,
  requestDifficulty,
} from "@lares/core";
import type { PrismaClient } from "@lares/db";
import { privacyModeOn, storedMessageBlocks } from "@lares/db";
import { catalogModelFor } from "@lares/hardware";
import { aiRecipient } from "./ai-consent.js";
import { servedLocally } from "./endpoints/openai-compatible-url.js";
import { seesHostHardware } from "./list-models.js";
import { declinedAiRecipientKeys } from "./model-ai-recipient.js";
import { modelProviderAllowed, modelProviderAllowlist } from "./model-provider-allowlist.js";
import { parseModelSecret } from "./model-secret.js";
import { connectionModelSettings } from "./model-settings.js";
import { providerModelCards } from "./model-vision.js";

type Deps = { prisma: PrismaClient; secretStore: Pick<SecretStore, "load"> };
type Scope = { userId: string; spaceId: string };

/** Past this many models, a connection is a marketplace: only the ones set up on it are picked. */
const MAX_WHOLE_CONNECTION_MODELS = 40;
/** How far back a chat's pictures still ask for a model that sees. */
const PICTURE_MESSAGES = 20;

/**
 * The connected models "Best for the job" may use: the member's own connections only (never
 * shared, credit or command-line ones), minus what policy, privacy mode, a declined data
 * recipient or this computer's memory rules out.
 */
export async function loadBestCandidates(deps: Deps, scope: Scope): Promise<BestCandidate[]> {
  const { prisma, secretStore } = deps;
  const [credentials, preferences, declined, privacy] = await Promise.all([
    prisma.userModelCredential.findMany({
      where: { userId: scope.userId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, provider: true, secretId: true },
    }),
    prisma.userModelPreference.findMany({
      where: { userId: scope.userId },
      select: { credentialId: true, modelId: true },
    }),
    declinedAiRecipientKeys(prisma, scope),
    privacyModeOn(prisma, scope.userId),
  ]);
  const allowlist = modelProviderAllowlist();
  const memory = seesHostHardware() ? totalmem() : undefined;
  const perConnection = await Promise.all(
    credentials.map(async ({ id: credentialId, provider, secretId }) => {
      if (!modelProviderAllowed(allowlist, provider)) return [];
      const row = await prisma.secret.findFirst({
        where: { id: secretId, userId: scope.userId, spaceId: null },
        select: { ciphertext: true },
      });
      if (!row) return [];
      let secret: ReturnType<typeof parseModelSecret>;
      try {
        secret = parseModelSecret(await secretStore.load(row.ciphertext, secretId));
      } catch {
        // An unreadable connection cannot run anything, so it is not a candidate.
        return [];
      }
      // A command-line sign-in cannot be switched to or from within a reply.
      if (secret.kind === "cli" || (secret.kind === "oauth" && secret.reconnectRequired)) return [];
      const baseUrl = secret.kind === "openai_compatible" ? secret.baseUrl : undefined;
      const local = servedLocally({ provider, baseUrl });
      if (privacy && !local) return [];
      const recipient = aiRecipient({ provider, baseUrl, use: "model" });
      if (recipient && declined.has(recipient.key)) return [];
      const own = preferences
        .filter((preference) => preference.credentialId === credentialId)
        .flatMap((preference) => preference.modelId ?? []);
      const cards = secret.kind === "openai_compatible" ? [] : providerModelCards(provider);
      const listed =
        secret.kind === "openai_compatible"
          ? (secret.enabledModelIds ?? [])
          : cards.length > MAX_WHOLE_CONNECTION_MODELS
            ? []
            : latestModelChoices(
                cards.map((card) => ({
                  key: modelOptionKey(provider, card.id),
                  label: card.name,
                  modelLabel: card.name,
                  provider,
                  modelId: card.id,
                })),
                "",
              ).latest.map((choice) => choice.modelId!);
      return [...new Set([...own, ...listed])].flatMap((modelId): BestCandidate[] => {
        const card = cards.find((entry) => entry.id === modelId);
        const settings =
          secret.kind === "openai_compatible"
            ? connectionModelSettings(secret, provider, modelId, { defaultModel: own[0] ?? null })
            : {};
        const size = local ? catalogModelFor(modelId)?.sizeBytes : undefined;
        if (memory && size && size > memory) return [];
        return [
          {
            provider,
            modelId,
            credentialId,
            local,
            images: card ? card.input.includes("image") : settings.images === true,
            reasoning: card?.reasoning ?? settings.reasoning === true,
            ...(card?.cost.output ? { outputCost: card.cost.output } : {}),
            preferred: own.includes(modelId),
          },
        ];
      });
    }),
  );
  return perConnection.flat();
}

type BestModelRequest = Omit<BestRequest, "text"> & {
  text?: string;
  pictures?: boolean;
  previous?: { provider: string; modelId: string; at: Date };
  localOnly?: boolean;
};

/**
 * The model for one request, decided from stored facts without calling any model. Without a
 * request, the model that stands for the choice: the one a hard question would get.
 */
export async function resolveBestModel(
  deps: Deps,
  scope: Scope,
  request: BestModelRequest = { fromPerson: false, files: false },
) {
  return chooseBestModel(await loadBestCandidates(deps, scope), {
    need: requestDifficulty({ ...request, text: request.text ?? "" }),
    pictures: request.pictures === true,
    previous: request.previous,
    localOnly: request.localOnly,
    now: new Date(),
  });
}

/** What a chat's turn says about which model it needs, and which model answered it last. */
export async function bestTurnRequest(
  prisma: PrismaClient,
  turn: {
    threadId: string;
    botId: string;
    trigger: string;
    thinkingLevel?: string | null;
    blocks: readonly MessageBlock[] | undefined;
  },
): Promise<BestModelRequest> {
  const recent = await prisma.message.findMany({
    where: { threadId: turn.threadId },
    orderBy: { seq: "desc" },
    take: PICTURE_MESSAGES,
  });
  const reply = recent.find(
    (message) => message.botId === turn.botId && message.modelProvider && message.modelId,
  );
  const blocks = turn.blocks ?? [];
  return {
    text: blocks.flatMap((block) => (block.kind === "text" ? [block.text] : [])).join("\n"),
    fromPerson: turn.trigger === "user" || turn.trigger === "follow_up",
    files: blocks.some((block) => block.kind === "file"),
    thinkingLevel: turn.thinkingLevel,
    pictures: [blocks, ...recent.map((message) => storedMessageBlocks(message))].some((list) =>
      list.some(isModelImageBlock),
    ),
    ...(reply
      ? {
          previous: {
            provider: reply.modelProvider!,
            modelId: reply.modelId!,
            at: reply.createdAt,
          },
        }
      : {}),
  };
}
