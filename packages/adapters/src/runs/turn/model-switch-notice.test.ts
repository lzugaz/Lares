import type { ModelSwitch } from "@lares/contracts";
import { modelSwitchReason } from "@lares/core";
import { describe, expect, it, vi } from "vitest";
import type { RunContext } from "../assembly/run-context.js";
import { announceModelSwitch } from "./model-switch-notice.js";

const change: ModelSwitch = {
  from: { provider: "anthropic", modelId: "first" },
  to: { provider: "google", modelId: "second" },
  reason: "limit",
};
const notice = { blocks: [{ kind: "meta", text: "x", modelSwitch: change }] };
const reply = (provider: string, modelId: string) => ({
  blocks: [{ kind: "text", text: "hi" }],
  modelProvider: provider,
  modelId,
});

async function announced(recent: unknown[]) {
  const publish = vi.fn(async () => null);
  const ctx = {
    deps: { prisma: { message: { findMany: async () => recent } } },
    run: {},
    runId: "run",
    bot: { id: "bot" },
    thread: { id: "thread" },
  } as unknown as RunContext;
  await announceModelSwitch(ctx, change, publish);
  return publish.mock.calls.length === 1;
}

describe("model switch notice", () => {
  it("is said once while the old model stays used up, and again after it answers", async () => {
    expect(await announced([])).toBe(true);
    expect(await announced([reply("google", "second"), notice])).toBe(false);
    expect(await announced([reply("anthropic", "first"), notice])).toBe(true);
  });

  it("reads a limit and a refused sign-in from the provider's error", () => {
    expect(modelSwitchReason('429 {"error":{"type":"rate_limit_error"}}')).toBe("limit");
    expect(modelSwitchReason('401 {"error":{"type":"authentication_error"}}')).toBe("sign_in");
    expect(modelSwitchReason(undefined)).toBe("error");
  });
});
