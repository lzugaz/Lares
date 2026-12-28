import type { AgentRunRequest } from "@lares/adapter-kit";
import type { MessageBlock } from "@lares/contracts";
import { isBestModel } from "@lares/contracts";
import { findModelCredentialById } from "@lares/db";
import type { TurnContext } from "../runs/assembly/run-assembly-history.js";
import type { RunRecords, SavedTurn } from "../runs/assembly/run-assembly-records.js";
import { bestTurnRequest, resolveBestModel } from "./best-model.js";
import { mainModelServedLocally } from "./main-model-locality.js";
import { resolveMemberMainModel } from "./model-roles.js";

type Deps = Parameters<typeof resolveMemberMainModel>[0];
type Run = { userId: string; spaceId: string; trigger: string };
type RunParts = { records: RunRecords; saved: SavedTurn; turnContext: TurnContext };

/**
 * A run under "Best for the job": the model for this request, and the steady one its reviews fall
 * back to. Empty for every other run. A resumed turn keeps its saved model, so only the latter.
 */
export async function bestModelForRun(
  deps: Deps,
  { records, saved, turnContext }: RunParts,
  run: Run,
  deploymentProvider: string | undefined,
) {
  const { modelChoice: choice, modelLocked: locked } = records;
  const resumed = Boolean(saved.pinnedTurnModels);
  if (locked) return {};
  const chosen = isBestModel(choice.modelProvider, choice.modelId);
  // A resumed turn loads no main model, so it is read here.
  const main =
    resumed && !choice.modelProvider ? await resolveMemberMainModel(deps, run) : records.main;
  if (!chosen && (choice.modelProvider || !main?.best)) return {};
  const steady = await resolveBestModel(deps, run);
  const reviewModel = steady && {
    provider: steady.model.provider,
    id: steady.model.modelId,
    connectionId: steady.model.credentialId,
  };
  if (resumed) return { reviewModel };
  const best = await resolveBestModel(deps, run, {
    ...(await bestTurnRequest(deps.prisma, {
      threadId: records.thread.id,
      botId: records.bot.id,
      trigger: run.trigger,
      thinkingLevel: choice.thinkingLevel,
      blocks: turnContext.turnBlocks,
    })),
    // A bot's own choice never takes a local main model's work to a cloud one.
    localOnly:
      chosen &&
      Boolean(main && !main.best) &&
      (await mainModelServedLocally(deps, run.userId, main, deploymentProvider ?? main!.provider)),
  });
  if (!best) return { reviewModel };
  const { provider, modelId, credentialId, reasoning } = best.model;
  return {
    pick: best,
    reviewModel,
    next: best.fallbacks.map((model) => ({
      provider: model.provider,
      modelId: model.modelId,
      credentialId: model.credentialId,
    })),
    // A model it fell back to is explained by the line saying the bot switched.
    record: (switched: boolean) => ({ modelPick: switched ? null : best.pick }),
    selected: {
      provider,
      id: modelId,
      thinkingLevel: (reasoning
        ? choice.thinkingLevel
        : null) as AgentRunRequest["model"]["thinkingLevel"],
      credential: await findModelCredentialById(deps.prisma, run, credentialId, provider),
      connectionId: credentialId,
      fixedPersonalConnection: undefined,
    },
  };
}
