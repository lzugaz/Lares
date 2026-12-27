import type {
  AgentRunRequest,
  AgentRuntime,
  AgentRuntimeEvent,
  RealtimeFanout,
} from "@lares/adapter-kit";
import { AI_CONSENT_REQUIRED } from "@lares/contracts";
import type { ActionApprovalRule } from "@lares/core";
import {
  MISSING_MODEL_RUN_ERROR,
  PrivacyModeError,
  resolveActionApprovalDetail,
} from "@lares/core";
import type { PrismaClient } from "@lares/db";
import { listApprovalRules, memberHasModelAccess, recordUsage } from "@lares/db";
import { getLogger } from "@lares/logging";
import {
  USER_COMPUTER_ACT_TOOL,
  USER_COMPUTER_OBSERVE_TOOL,
} from "../computers/host/user-computer-tools.js";
import type { UserDeviceGateway } from "../computers/host/user-device-protocol.js";
import { HostedModelCreditsRequiredError } from "../models/credits/model-credit-observer.js";
import { HelperStopped } from "./screen-helper-computer.js";

export interface ScreenHelperDeps {
  prisma: PrismaClient;
  devices?: Pick<UserDeviceGateway, "connected" | "request">;
  runtime: AgentRuntime;
  realtime: RealtimeFanout;
  /** The model the person chose for themselves; no bot is involved. */
  resolveModel: (scope: Scope) => Promise<HelperModel>;
  billingEnabled?: boolean;
}

export type Scope = { userId: string; spaceId: string };
type HelperModel = AgentRunRequest["model"];

const MAX_REPLY_TOKENS = 2_048;
/** Thinking counts as output, so a task thought through needs more room. */
const MAX_HARD_REPLY_TOKENS = 8_192;

/** The person's own rules for screen tools hold here too: a block refuses, "ask first" asks. */
export async function approvalFor(prisma: PrismaClient, scope: Scope): Promise<boolean> {
  const rules = (await listApprovalRules(prisma, scope)) as ActionApprovalRule[];
  const decisions = [USER_COMPUTER_ACT_TOOL, USER_COMPUTER_OBSERVE_TOOL].map(
    (toolName) => resolveActionApprovalDetail({ toolName, rules }).decision,
  );
  if (decisions.includes("deny")) throw new HelperStopped("blocked");
  return decisions.includes("ask");
}

/** A model that never thinks unless told to still gets a little room on a hard task. */
export function thinkingModel(chosen: HelperModel): HelperModel {
  const { thinkingLevel, maxTokens } = chosen;
  return {
    ...chosen,
    thinkingLevel: !thinkingLevel || thinkingLevel === "off" ? "low" : thinkingLevel,
    maxTokens: Math.min(maxTokens ?? MAX_HARD_REPLY_TOKENS, MAX_HARD_REPLY_TOKENS),
  };
}

export function quickModel(chosen: HelperModel): HelperModel {
  return {
    ...chosen,
    thinkingLevel: "off",
    maxTokens: Math.min(chosen.maxTokens ?? MAX_REPLY_TOKENS, MAX_REPLY_TOKENS),
  };
}

export async function modelFor(deps: ScreenHelperDeps, scope: Scope): Promise<HelperModel> {
  if (deps.billingEnabled && !(await memberHasModelAccess(deps.prisma, scope)))
    throw new HelperStopped("model_access");
  try {
    return await deps.resolveModel(scope);
  } catch (error) {
    if (error instanceof PrivacyModeError) throw new HelperStopped("privacy");
    if (error instanceof HostedModelCreditsRequiredError) throw new HelperStopped("model_access");
    const message = error instanceof Error ? error.message : "";
    if (message === MISSING_MODEL_RUN_ERROR) throw new HelperStopped("model");
    if (message === AI_CONSENT_REQUIRED) throw new HelperStopped("model_consent");
    getLogger().warn("screen_helper.model_unavailable", { error });
    throw new HelperStopped("model_failed");
  }
}

export function usageRecorder(deps: ScreenHelperDeps, scope: Scope, id: string) {
  return async (event: Extract<AgentRuntimeEvent, { type: "usage" }>) => {
    await recordUsage(deps.prisma, event, { ...scope, operationId: id, operationKind: "answer" });
  };
}
