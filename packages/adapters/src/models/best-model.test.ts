import type { PrismaClient } from "@lares/db";
import { describe, expect, it } from "vitest";
import { aiRecipient } from "./ai-consent.js";
import { loadBestCandidates } from "./best-model.js";
import { bestModelForRun } from "./best-run.js";
import { providerModelCards } from "./model-vision.js";

const secrets: Record<string, unknown> = {
  cloud: {
    kind: "openai_compatible",
    baseUrl: "https://models.example.com/v1",
    apiKey: "key",
    enabledModelIds: ["remote-a", "remote-b"],
  },
  home: {
    kind: "openai_compatible",
    baseUrl: "http://127.0.0.1:11434/v1",
    enabledModelIds: ["home-a"],
  },
  cli: { kind: "cli", enabledModelIds: ["cli-a"] },
};

function deps(options: { privacy?: boolean; declined?: string[] } = {}) {
  const prisma = {
    userModelCredential: {
      findMany: async () =>
        Object.keys(secrets).map((id) => ({
          id,
          provider: id === "cli" ? "claude-code" : "openai-compatible",
          secretId: id,
        })),
    },
    userModelPreference: { findMany: async () => [{ credentialId: "home", modelId: "home-a" }] },
    aiDataDecline: {
      findMany: async () => (options.declined ?? []).map((recipientKey) => ({ recipientKey })),
    },
    user: { findUnique: async () => ({ privacyMode: options.privacy === true }) },
    secret: {
      findFirst: async ({ where }: { where: { id: string } }) => ({ ciphertext: where.id }),
    },
  } as unknown as PrismaClient;
  return {
    prisma,
    secretStore: { load: async (ciphertext: string) => JSON.stringify(secrets[ciphertext]) },
  };
}

const ids = async (input: Parameters<typeof deps>[0]) =>
  (await loadBestCandidates(deps(input), { userId: "u", spaceId: "s" })).map((m) => m.modelId);

describe("loadBestCandidates", () => {
  it("offers the member's own models, without command-line sign-ins", async () => {
    expect(await ids({})).toEqual(["remote-a", "remote-b", "home-a"]);
  });

  it("leaves only local models in privacy mode", async () => {
    expect(await ids({ privacy: true })).toEqual(["home-a"]);
  });

  it("leaves out a recipient the member declined", async () => {
    const declined = aiRecipient({
      provider: "openai-compatible",
      baseUrl: "https://models.example.com/v1",
      use: "model",
    })!.key;
    expect(await ids({ declined: [declined] })).toEqual(["home-a"]);
  });
});

/** One paid account and one local server, as a run sees them. */
function runDeps(messages: unknown[] = []) {
  const stored: Record<string, unknown> = {
    account: { kind: "api_key", key: "key" },
    home: secrets.home,
  };
  const providers: Record<string, string> = { account: "anthropic", home: "openai-compatible" };
  const credential = (id: string) => ({
    id,
    userId: "u",
    provider: providers[id]!,
    secretId: id,
    label: id,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  });
  const prisma = {
    userModelCredential: {
      findMany: async () => Object.keys(providers).map(credential),
      findFirst: async ({ where }: { where: { id: string } }) => ({
        ...credential(where.id),
        userPreferences: [],
      }),
    },
    userModelPreference: {
      findMany: async () => [],
      findFirst: async () => null,
    },
    aiDataDecline: { findMany: async () => [] },
    user: { findUnique: async () => ({ privacyMode: false }) },
    secret: {
      findFirst: async ({ where }: { where: { id: string } }) => ({ ciphertext: where.id }),
    },
    message: { findMany: async () => messages },
  } as unknown as PrismaClient;
  return {
    prisma,
    secretStore: { load: async (ciphertext: string) => JSON.stringify(stored[ciphertext]) },
  };
}

const turn = (text: string) =>
  ({
    records: {
      thread: { id: "t" },
      bot: { id: "b" },
      main: null,
      modelLocked: false,
      modelChoice: { modelProvider: "lares", modelId: "best", thinkingLevel: null },
    },
    saved: {},
    turnContext: { turnBlocks: [{ kind: "text", text }] },
  }) as unknown as Parameters<typeof bestModelForRun>[1];

const run = { userId: "u", spaceId: "s", trigger: "user" };

describe("a run under Best for the job", () => {
  const cost = (modelId: string) =>
    providerModelCards("anthropic").find((card) => card.id === modelId)!.cost.output;

  it("uses a cheaper model for a quick question than for a long task, and stays put", async () => {
    const quick = await bestModelForRun(runDeps(), turn("Hi there"), run, undefined);
    const hard = await bestModelForRun(runDeps(), turn("a".repeat(400)), run, undefined);
    expect(cost(quick.selected!.id)).toBeLessThan(cost(hard.selected!.id));
    expect([quick.record!(false), hard.record!(false), hard.record!(true)]).toEqual([
      { modelPick: "quick" },
      { modelPick: "hard" },
      { modelPick: null },
    ]);
    // Reviews fall back to the strong model, whatever this request used.
    expect(quick.reviewModel).toEqual(hard.reviewModel);
    // The local model is never mixed into connected cloud ones.
    expect(quick.next!.every((model) => model.provider === "anthropic")).toBe(true);

    const reply = {
      id: "m",
      botId: "b",
      blocks: [],
      modelProvider: "anthropic",
      modelId: hard.selected!.id,
      createdAt: new Date(),
    };
    const next = await bestModelForRun(runDeps([reply]), turn("Thanks"), run, undefined);
    expect(next.selected!.id).toBe(hard.selected!.id);
    expect(next.record!(false)).toEqual({ modelPick: "kept" });
  });

  it("leaves a locked or ordinary model alone", async () => {
    const locked = turn("Hi");
    locked.records.modelLocked = true;
    expect(await bestModelForRun(runDeps(), locked, run, undefined)).toEqual({});
    const ordinary = turn("Hi");
    ordinary.records.modelChoice = {
      modelProvider: "anthropic",
      modelId: "some-model",
      thinkingLevel: null,
    };
    expect(await bestModelForRun(runDeps(), ordinary, run, undefined)).toEqual({});
  });
});
