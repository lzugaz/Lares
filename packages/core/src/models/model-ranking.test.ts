import { describe, expect, it } from "vitest";
import type { BestCandidate } from "./model-ranking.js";
import { chooseBestModel, KEEP_MODEL_MS, modelTier, requestDifficulty } from "./model-ranking.js";

const model = (modelId: string, extra: Partial<BestCandidate> = {}): BestCandidate => ({
  provider: "p",
  modelId,
  credentialId: "one",
  local: false,
  images: true,
  reasoning: true,
  preferred: false,
  ...extra,
});
const small = model("small", { outputCost: 5 });
const mid = model("mid", { outputCost: 8 });
const strong = model("strong", { outputCost: 25 });
const premium = model("premium", { outputCost: 150 });
const unknown = model("unknown", { reasoning: false });
const blind = model("blind", { outputCost: 30, images: false });
const other = model("other", { credentialId: "two", outputCost: 15 });
const local = model("local", { local: true, images: false });
const localVision = model("local-vision", { local: true });
const all = [premium, small, strong, unknown, mid];
const now = new Date("2026-01-01T12:00:00Z");
const ago = (ms: number, modelId: string) => ({
  provider: "p",
  modelId,
  at: new Date(now.getTime() - ms),
});

describe("requestDifficulty", () => {
  const request = { text: "What time is it in Lima?", fromPerson: true, files: false };
  it.each([
    ["a short question", {}, "quick"],
    ["a long message", { text: "a".repeat(281) }, "hard"],
    ["several lines", { text: "1\n2\n3\n4\n5" }, "hard"],
    ["a code block", { text: "```js```" }, "hard"],
    ["a file", { files: true }, "hard"],
    ["scheduled or outside work", { fromPerson: false }, "hard"],
    ["a bot set to think hard", { thinkingLevel: "high" }, "hard"],
  ])("%s", (_name, change, expected) => {
    expect(requestDifficulty({ ...request, ...change })).toBe(expected);
  });
});

it("places a model the catalog cannot price in the middle", () => {
  expect([small, mid, strong, premium, unknown].map(modelTier)).toEqual([
    "light",
    "standard",
    "strong",
    "premium",
    "standard",
  ]);
});

describe("chooseBestModel", () => {
  it.each([
    ["easy gets the fast one", all, { need: "quick" }, "small", "quick"],
    ["hard gets the strong one, not the premium one", all, { need: "hard" }, "strong", "hard"],
    [
      "a picture gets one that sees",
      [blind, small],
      { need: "hard", pictures: true },
      "small",
      "picture",
    ],
    [
      "a chat stays on a strong model",
      all,
      { need: "quick", previous: ago(1000, "strong") },
      "strong",
      "kept",
    ],
    [
      "until the cache has gone",
      all,
      { need: "quick", previous: ago(KEEP_MODEL_MS, "strong") },
      "small",
      "quick",
    ],
    [
      "a harder turn moves up",
      all,
      { need: "hard", previous: ago(1000, "small") },
      "strong",
      "hard",
    ],
    [
      "a premium model is not held",
      all,
      { need: "hard", previous: ago(1000, "premium") },
      "strong",
      "hard",
    ],
    ["cloud work ignores local models", [local, small], { need: "quick" }, "small", "quick"],
    [
      "a local main model keeps it local",
      [small, local],
      { need: "hard", localOnly: true },
      "local",
      "hard",
    ],
    [
      "local only stays on the one set up",
      [localVision, { ...local, preferred: true }],
      { need: "hard" },
      "local",
      "hard",
    ],
    [
      "local pictures use one that sees",
      [{ ...local, preferred: true }, localVision],
      { need: "quick", pictures: true },
      "local-vision",
      "picture",
    ],
    [
      "and does not swap back",
      [{ ...local, preferred: true }, localVision],
      { need: "quick", previous: ago(KEEP_MODEL_MS * 9, "local-vision") },
      "local-vision",
      "kept",
    ],
  ] as const)("%s", (_name, candidates, input, expected, pick) => {
    const chosen = chooseBestModel(candidates, { pictures: false, now, ...input });
    expect([chosen?.model.modelId, chosen?.pick]).toEqual([expected, pick]);
  });

  it("falls back to another account first, never to a premium or cloud-from-local model", () => {
    const chosen = chooseBestModel([...all, other, local], { need: "hard", pictures: false, now });
    expect(chosen?.fallbacks.map((entry) => entry.modelId)).toEqual([
      "other",
      "mid",
      "unknown",
      "small",
    ]);
    const offline = chooseBestModel([local, small], {
      need: "hard",
      pictures: false,
      localOnly: true,
      now,
    });
    expect(offline?.fallbacks).toEqual([]);
  });

  it("has nothing to choose without a model that fits the need", () => {
    expect(chooseBestModel([blind], { need: "quick", pictures: true, now })).toBeUndefined();
  });
});
