import type { ModelRoleChoice } from "@lares/contracts";
import { creditOfferingFromConnectionId } from "@lares/contracts";
import { modelProviderDefinition } from "../models/model-provider-registry.js";
import { ORGANIZATION_MODEL_CONNECTION_PREFIX } from "../models/model-roles.js";
import type { AutoReviewCandidate } from "./auto-review-backups.js";

/**
 * Checkers on the connection that serves the run right now: known to work, so they are tried
 * when the chosen ones cannot answer, for example after that account reached its limit. The
 * provider's small review model comes first, then the run's own model. Only a connection the
 * member has; organization connections fund just the models they offer, so they are left out.
 */
export function servingReviewChoices(
  serving: { provider: string; id: string; connectionId?: string } | undefined,
): ModelRoleChoice[] {
  const connectionId = serving?.connectionId;
  if (!serving || !connectionId) return [];
  if (connectionId.startsWith(ORGANIZATION_MODEL_CONNECTION_PREFIX)) return [];
  const creditOfferingId = creditOfferingFromConnectionId(connectionId);
  // A credit offering funds one model; a personal connection also serves the provider's small one.
  const small = creditOfferingId
    ? undefined
    : modelProviderDefinition(serving.provider)?.reviewModel;
  return [...new Set([small ?? serving.id, serving.id])].map((modelId) => ({
    provider: serving.provider,
    modelId,
    ...(creditOfferingId ? { creditOfferingId } : { credentialId: connectionId }),
  }));
}

export function servingReviewCandidate(choice: ModelRoleChoice): AutoReviewCandidate {
  return {
    provider: choice.provider,
    model: choice.modelId,
    credentialId: choice.credentialId,
    creditOfferingId: choice.creditOfferingId,
    role: "backup",
    fallback: true,
  };
}
