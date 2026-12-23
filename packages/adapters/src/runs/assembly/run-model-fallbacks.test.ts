import { describe, expect, it, vi } from "vitest";
import { aiRecipient } from "../../models/ai-consent.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import { otherAccountChoices } from "./run-model-fallbacks.js";

const run = { userId: "user-1", spaceId: "space" };
const model = {
  provider: "openrouter",
  modelId: "model-a",
  credentialId: "cred-1",
  thinkingLevel: null,
};
const depsWith = (findMany: unknown, declined: string[] = []) =>
  ({
    prisma: {
      userModelCredential: { findMany, findFirst: async () => null },
      aiDataDecline: {
        findMany: async () => declined.map((recipientKey) => ({ recipientKey })),
      },
      modelProviderCredential: { findFirst: async () => null },
    },
    secretStore: { load: async () => "" },
  }) as unknown as ExecutorDeps;

describe("otherAccountChoices", () => {
  it("offers the same model on each of the user's other accounts", async () => {
    const findMany = vi.fn(async () => [{ id: "cred-2" }]);
    await expect(otherAccountChoices(depsWith(findMany), run, model)).resolves.toEqual([
      { provider: "openrouter", modelId: "model-a", credentialId: "cred-2" },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: "user-1", id: { not: "cred-1" } }),
      }),
    );
  });

  it("offers no account whose AI provider the member declined", async () => {
    const recipient = aiRecipient({ provider: "openrouter", use: "model" })!;
    const deps = depsWith(async () => [{ id: "cred-2" }], [recipient.key]);
    await expect(otherAccountChoices(deps, run, model)).resolves.toEqual([]);
  });

  it("offers none when the run is not on a personal account", async () => {
    const findMany = vi.fn();
    await expect(
      otherAccountChoices(depsWith(findMany), run, { ...model, credentialId: undefined }),
    ).resolves.toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});
