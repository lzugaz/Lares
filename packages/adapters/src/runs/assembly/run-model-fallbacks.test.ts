import { describe, expect, it, vi } from "vitest";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import { otherAccountChoices } from "./run-model-fallbacks.js";

const run = { userId: "user-1" };
const model = {
  provider: "openrouter",
  modelId: "model-a",
  credentialId: "cred-1",
  thinkingLevel: null,
};
const prismaWith = (findMany: unknown) =>
  ({ userModelCredential: { findMany } }) as unknown as ExecutorDeps["prisma"];

describe("otherAccountChoices", () => {
  it("offers the same model on each of the user's other accounts", async () => {
    const findMany = vi.fn(async () => [{ id: "cred-2" }]);
    await expect(otherAccountChoices(prismaWith(findMany), run, model)).resolves.toEqual([
      { provider: "openrouter", modelId: "model-a", credentialId: "cred-2" },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: "user-1", id: { not: "cred-1" } }),
      }),
    );
  });

  it("offers none when the run is not on a personal account", async () => {
    const findMany = vi.fn();
    await expect(
      otherAccountChoices(prismaWith(findMany), run, { ...model, credentialId: undefined }),
    ).resolves.toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});
