import type { MessageModel, ModelCatalogEntry, ModelSwitchReason } from "@lares/contracts";
import { isBestModel, ModelPickSchema } from "@lares/contracts";
import { shortModelName } from "../bots/bot-model.js";
import { normalizeRunError } from "../runs/run-error.js";

/** The model a stored message row or a run names, when it names one. */
export function messageModel(row: {
  modelProvider?: string | null;
  modelId?: string | null;
  modelPick?: string | null;
}): MessageModel | undefined {
  if (!row.modelProvider || !row.modelId || isBestModel(row.modelProvider, row.modelId))
    return undefined;
  const pick = ModelPickSchema.safeParse(row.modelPick);
  return {
    provider: row.modelProvider,
    modelId: row.modelId,
    ...(pick.success ? { pick: pick.data } : {}),
  };
}

/** A model's friendly name from the catalog; a model outside it keeps the id its picker shows. */
export function modelDisplayName(
  catalog: readonly ModelCatalogEntry[] | undefined,
  model: MessageModel,
): string {
  const entry = catalog?.find(
    (item) => item.provider === model.provider && item.id === model.modelId,
  );
  return shortModelName(entry?.label) ?? model.modelId;
}

/** Why a model was left, from the provider's error. */
export function modelSwitchReason(error: string | undefined): ModelSwitchReason {
  if (!error) return "error";
  const { kind } = normalizeRunError(error);
  if (kind === "rate" || kind === "spending" || kind === "credit" || kind === "key") return "limit";
  return kind === "auth" ? "sign_in" : "error";
}

type ModelMessage = { id: string; runId?: string; model?: MessageModel };

/**
 * The model the working runs are on: each run's latest message that names one, else the run's
 * own. None when unknown or when several bots are on different models.
 */
export function workingModel(
  runs: readonly { id: string; modelProvider?: string | null; modelId?: string | null }[],
  messages: readonly ModelMessage[],
): MessageModel | undefined {
  const models = runs.map(
    (run) =>
      messages.findLast((message) => message.runId === run.id && message.model)?.model ??
      messageModel(run),
  );
  const [first] = models;
  return models.every(
    (model) => model?.provider === first?.provider && model?.modelId === first?.modelId,
  )
    ? first
    : undefined;
}

/** Replies whose next message, from the same sender and model, carries the label for both. */
export function repeatedModelMessageIds(
  messages: readonly (ModelMessage & { blocks: readonly { kind: string }[] })[],
  continuedIds: ReadonlySet<string>,
): Set<string> {
  const repeated = new Set<string>();
  for (const [index, message] of messages.entries()) {
    const next = messages[index + 1];
    if (
      message.model &&
      next?.model &&
      continuedIds.has(next.id) &&
      next.blocks.some((block) => block.kind === "text" || block.kind === "progress") &&
      next.model.provider === message.model.provider &&
      next.model.modelId === message.model.modelId
    )
      repeated.add(message.id);
  }
  return repeated;
}
