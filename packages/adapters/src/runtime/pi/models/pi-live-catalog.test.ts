import { DEFAULT_MODEL_CONTEXT_WINDOW } from "@lares/contracts";
import type { Deferred } from "@lares/core/test-async";
import { deferred } from "@lares/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REASONING_MODEL_MAX_TOKENS } from "../pi-runtime-limits.js";
import { cardOutputCeiling, resolveRuntimeModel } from "../pi-runtime-models.js";
import { CodexCatalogCache } from "./pi-codex-catalog.js";
import { liveModelCatalogEnabled } from "./pi-live-cache.js";
import {
  applyProviderLiveCatalog,
  liveCatalogEntry,
  ProviderCatalogCache,
  providerLiveCatalogsForSpace,
  savedCatalogSelections,
} from "./pi-live-catalog.js";
import { isChatModelId } from "./pi-live-model.js";
import { listPiCatalog, probeCatalogProviderModels } from "./pi-models.js";

const provider = "openai";
const base = listPiCatalog();
const bundled = base.filter((entry) => entry.provider === provider);
const ids = bundled.map((entry) => entry.id);
const added = "gpt-future-chat";
const credential = {
  provider,
  secretId: "secret-test",
  version: "version-1",
  access: async () => ({ apiKey: "fake-key-never-in-cache-key" }),
};
const auth = {
  byProvider: { openai: "api_key" as const },
  byModel: {},
  secretIdByProvider: { openai: credential.secretId },
};
const merge = (live: string[], selected = new Set<string>()) =>
  applyProviderLiveCatalog(base, auth, new Map([[credential.secretId, live]]), selected);
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("live catalog merge and execution", () => {
  it("keeps saved models when another connection disappears during the catalog read", async () => {
    const prisma = {
      userModelCredential: {
        findMany: vi.fn().mockResolvedValue([
          { provider: "openai", userPreferences: [] },
          {
            provider: "openai",
            userPreferences: [{ modelId: "gpt-saved" }, { modelId: null }],
          },
        ]),
      },
      userModelPreference: {
        findMany: vi.fn().mockResolvedValue([{ modelId: "gpt-detached", credential: undefined }]),
      },
      bot: { findMany: vi.fn().mockResolvedValue([]) },
      routine: { findMany: vi.fn().mockResolvedValue([]) },
      userModelRoleChoice: { findMany: vi.fn().mockResolvedValue([]) },
      spaceModelRoleChoice: { findMany: vi.fn().mockResolvedValue([]) },
      deploymentSettings: { findFirst: vi.fn().mockResolvedValue(null) },
    };

    await expect(
      savedCatalogSelections(
        prisma as unknown as Parameters<typeof savedCatalogSelections>[0],
        "user-test",
      ),
    ).resolves.toEqual(new Set(["openai:gpt-saved"]));
    expect(prisma.userModelCredential.findMany).toHaveBeenCalledWith({
      where: { userId: "user-test" },
      select: { provider: true, userPreferences: { select: { modelId: true } } },
    });
  });

  it("recomputes recommendations for live IDs instead of inheriting a sibling's flag", () => {
    expect(liveCatalogEntry("openai-codex", "gpt-6.2-sol")?.recommended).toBe(true);
    expect(liveCatalogEntry("openai-codex", "gpt-future-chat")?.recommended).toBe(false);
  });

  it("defaults probing on and honors the deployment off switch", () => {
    expect(liveModelCatalogEnabled({})).toBe(true);
    expect(liveModelCatalogEnabled({ LARES_LIVE_MODEL_CATALOG: " off " })).toBe(false);
  });

  it.each(["off", "OFF", "false", "False", "0", "no", "NO"])("reads %s as off", (value) => {
    expect(liveModelCatalogEnabled({ LARES_LIVE_MODEL_CATALOG: value })).toBe(false);
  });

  it.each(["on", "ON", "true", "1", "yes", "Yes", "", "  "])("reads %j as on", (value) => {
    expect(liveModelCatalogEnabled({ LARES_LIVE_MODEL_CATALOG: value })).toBe(true);
  });

  it.each(["disabled", "of", "2", "nope"])("refuses %s, naming the variable", (value) => {
    expect(() => liveModelCatalogEnabled({ LARES_LIVE_MODEL_CATALOG: value })).toThrow(
      /LARES_LIVE_MODEL_CATALOG/,
    );
  });
  it("skips credential reads and both provider transports when probing is off", async () => {
    vi.stubEnv("LARES_LIVE_MODEL_CATALOG", "off");
    const probe = vi.fn();
    const cache = new ProviderCatalogCache({ probe });
    expect(await cache.read(credential)).toBeUndefined();
    expect(probe).not.toHaveBeenCalled();
    const findMany = vi.fn();
    const load = vi.fn();
    expect(
      await providerLiveCatalogsForSpace(
        { secret: { findMany } } as unknown as Parameters<typeof providerLiveCatalogsForSpace>[0],
        { load },
        { userId: "user-test", spaceId: "space-test" },
        auth,
        cache,
      ),
    ).toEqual(new Map());
    expect(findMany).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    const fetch = vi.fn();
    const accessToken = vi.fn();
    expect(
      await new CodexCatalogCache({ fetch }).read("user-test", {
        accountId: "account-test",
        accessToken,
      }),
    ).toBeUndefined();
    expect(accessToken).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("keeps configured OpenRouter limits and defaults ahead of sibling inference", () => {
    vi.stubEnv("PI_DEFAULT_PROVIDER", "openrouter");
    vi.stubEnv("PI_DEFAULT_MODEL", " vendor/future-chat ");
    const configured = resolveRuntimeModel({
      provider: "openrouter",
      id: "vendor/future-chat",
      contextWindow: 32_768,
      maxTokens: 4096,
    }).model;
    expect(configured).toMatchObject({ reasoning: true, contextWindow: 32_768, maxTokens: 4096 });
    const scripted = resolveRuntimeModel({ provider: "scripted", id: "scripted" }).model;
    expect(scripted).toMatchObject({
      id: "vendor/future-chat",
      reasoning: true,
      contextWindow: DEFAULT_MODEL_CONTEXT_WINDOW,
      maxTokens: REASONING_MODEL_MAX_TOKENS,
    });
  });
  it("gives a live-only model the default window and bounded output cap instead of an unrelated sibling's", () => {
    const unrelated = resolveRuntimeModel({ provider: "openrouter", id: "vendor/new-chat:free" });
    expect(unrelated.hasCardCeiling).toBe(false);
    expect(unrelated.model?.contextWindow).toBe(DEFAULT_MODEL_CONTEXT_WINDOW);
    expect(unrelated.model?.maxTokens).toBeLessThanOrEqual(REASONING_MODEL_MAX_TOKENS);
    expect(unrelated.model?.maxTokens).toBeLessThan(unrelated.model!.contextWindow);
    expect(cardOutputCeiling(unrelated.model!, unrelated.hasCardCeiling)).toBeUndefined();
    const preset = resolveRuntimeModel({
      provider: "openrouter",
      id: "@preset/deepseek-v4-1-flash-fp8",
    });
    expect(preset.hasCardCeiling).toBe(false);
    expect(preset.model?.contextWindow).toBe(DEFAULT_MODEL_CONTEXT_WINDOW);
    expect(preset.model?.maxTokens).toBeLessThanOrEqual(REASONING_MODEL_MAX_TOKENS);
    expect(cardOutputCeiling(preset.model!, preset.hasCardCeiling)).toBeUndefined();
    const listedSibling = resolveRuntimeModel({ provider: "openai", id: "gpt-4o" });
    const sibling = listedSibling.model!;
    expect(listedSibling.hasCardCeiling).toBe(true);
    expect(cardOutputCeiling(sibling, listedSibling.hasCardCeiling)).toBe(sibling.maxTokens);
    const dated = resolveRuntimeModel({ provider: "openai", id: "gpt-4o-2099-01-01" });
    expect(dated.hasCardCeiling).toBe(true);
    expect(dated.model?.contextWindow).toBe(sibling.contextWindow);
    expect(dated.model?.maxTokens).toBe(sibling.maxTokens);
    expect(cardOutputCeiling(dated.model!, dated.hasCardCeiling)).toBe(sibling.maxTokens);
  });
  it("keeps bundled metadata, hides retired models, preserves saved models and appends runnable additions", () => {
    const retired = ids[0]!;
    const saved = ids[1]!;
    const live = [...ids.slice(2), added, "text-embedding-future", "gpt-image-future"];
    const merged = merge(live, new Set([`${provider}:${saved}`]));
    expect(merged.some((entry) => entry.provider === provider && entry.id === retired)).toBe(false);
    expect(merged.find((entry) => entry.provider === provider && entry.id === saved)).toBe(
      bundled[1],
    );
    expect(merged.find((entry) => entry.provider === provider && entry.id === ids[2])).toBe(
      bundled[2],
    );
    const entries = merged.filter((entry) => entry.provider === provider);
    expect(entries.at(-1)).toMatchObject({
      id: added,
      providerName: "OpenAI",
      live: true,
      images: false,
      reasoning: false,
    });
    expect(entries.some((entry) => /embedding|gpt-image/.test(entry.id))).toBe(false);
    const result = resolveRuntimeModel({ provider, id: added, apiKey: "fake-key" });
    expect(result.model).toMatchObject({ id: added, provider, input: ["text"], reasoning: false });
    expect(result.model?.api).toMatch(/^openai-(completions|responses)$/);
    expect(result.model?.baseUrl).toBe("https://api.openai.com/v1");
    expect(result.model?.contextWindow).toBeGreaterThan(0);
    expect(result.model?.maxTokens).toBeGreaterThan(0);
  });
  it("keeps a saved live-only model after retirement and preserves unrelated ordering", () => {
    const selected = new Set([`${provider}:${added}`]);
    const merged = merge(ids, selected);
    expect(merged.find((entry) => entry.provider === provider && entry.id === added)).toMatchObject(
      { live: true },
    );
    expect(merged.filter((entry) => entry.provider !== provider)).toEqual(
      base.filter((entry) => entry.provider !== provider),
    );
  });
  it("retains a configured OpenRouter PI_DEFAULT_MODEL preset absent from the live list", async () => {
    vi.stubEnv("PI_DEFAULT_PROVIDER", "openrouter");
    vi.stubEnv("PI_DEFAULT_MODEL", "@preset/deepseek-v4-1-flash-fp8");
    vi.resetModules();
    const [{ listPiCatalog: freshCatalog }, { applyProviderLiveCatalog: freshApply }] =
      await Promise.all([import("./pi-models.js"), import("./pi-live-catalog.js")]);
    const configured = freshCatalog();
    const orIds = configured
      .filter((entry) => entry.provider === "openrouter" && entry.catalogProbe)
      .map((entry) => entry.id);
    const merged = freshApply(
      configured,
      {
        byProvider: { openrouter: "api_key" },
        byModel: {},
        secretIdByProvider: { openrouter: "secret-or" },
      },
      new Map([["secret-or", orIds]]),
    );
    const preset = merged.find(
      (entry) => entry.provider === "openrouter" && entry.id === "@preset/deepseek-v4-1-flash-fp8",
    );
    expect(preset).toMatchObject({
      live: true,
      contextWindow: DEFAULT_MODEL_CONTEXT_WINDOW,
    });
    expect(preset?.maxTokens).toBeUndefined();
  });
  it("does not retire or add through a disconnected per-model override", () => {
    const scoped = {
      ...auth,
      byModel: { openai: { [added]: "disconnected" as const, [ids[0]!]: "disconnected" as const } },
    };
    const merged = applyProviderLiveCatalog(
      base,
      scoped,
      new Map([[credential.secretId, [...ids.slice(1), added]]]),
    );
    expect(merged.some((entry) => entry.provider === provider && entry.id === added)).toBe(false);
    expect(merged.find((entry) => entry.provider === provider && entry.id === ids[0])).toBe(
      bundled[0],
    );
  });
  it("falls back unchanged for missing, empty or implausible lists", () => {
    expect(applyProviderLiveCatalog(base, auth, new Map())).toEqual(base);
    expect(merge([])).toEqual(base);
    expect(merge([ids[0]!, added])).toEqual(base);
  });
  it("does not overlay OAuth, disconnected, or another credential's slots", () => {
    expect(
      applyProviderLiveCatalog(
        base,
        { ...auth, byProvider: { openai: "oauth" } },
        new Map([[credential.secretId, [...ids, added]]]),
      ),
    ).toEqual(base);
    expect(
      applyProviderLiveCatalog(base, auth, new Map([["other-secret", [...ids, added]]])),
    ).toEqual(base);
  });
  it.each([
    "text-embedding-3",
    "tts-1",
    "tts_1",
    "whisper-1",
    "transcribe",
    "gpt-audio",
    "gpt-realtime",
    "dall-e-3",
    "gpt-image-1",
    "moderation-latest",
    "rerank-3",
    "vendor/flux-dev",
    "imagen-4",
    "text-to-speech",
    "sora-2",
    "veo-3",
    "gemini-2.5-flash-image",
    "grok-2-image-1212",
    "mistral-ocr-latest",
    "davinci-002",
    "babbage-002",
    "gpt-3.5-turbo-instruct",
    "computer-use-preview",
  ])("filters non-chat id %s", (id) => expect(isChatModelId(id)).toBe(false));
  it.each([
    "gpt-future-chat",
    "vendor/llama-new",
    "deepseek-chat",
    "o9",
    "Mistral-7B-Instruct-v0.3",
    "grok-2-vision-1212",
  ])("allows chat id %s", (id) => expect(isChatModelId(id)).toBe(true));
});

describe("provider catalog cache", () => {
  it("never loads or probes credentials for an unpinned provider", async () => {
    const probe = vi.fn(async () => ids);
    const access = vi.fn(async () => ({ apiKey: "fake-key" }));
    const cache = new ProviderCatalogCache({ enabled: true, probe });
    expect(
      await cache.read({ ...credential, provider: "openai-compatible", access }),
    ).toBeUndefined();
    expect(access).not.toHaveBeenCalled();
    expect(probe).not.toHaveBeenCalled();
  });

  it("dedupes cold reads, caches success, refreshes stale immediately, and never keys by raw key", async () => {
    let now = 0;
    const probe = vi.fn(async () => [...ids, added]);
    const cache = new ProviderCatalogCache({ enabled: true, probe, now: () => now, ttlMs: 100 });
    const [a, b] = await Promise.all([cache.read(credential), cache.read(credential)]);
    expect(a).toEqual(b);
    expect(probe).toHaveBeenCalledTimes(1);
    await cache.read(credential);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(
      [
        ...(cache as unknown as { cache: { entries: Map<string, unknown> } }).cache.entries.keys(),
      ].join(),
    ).not.toContain("fake-key-never-in-cache-key");
    now = 101;
    expect(await cache.read(credential)).toEqual(a);
    await vi.waitFor(() => expect(probe).toHaveBeenCalledTimes(2));
    cache.invalidate(provider);
    await cache.read(credential);
    expect(probe).toHaveBeenCalledTimes(3);
    await cache.read({ ...credential, version: "version-2" });
    expect(probe).toHaveBeenCalledTimes(4);
  });
  it.each(["failure", "empty", "implausible"])(
    "negative caches %s and retries after its short TTL",
    async (kind) => {
      let now = 0;
      const probe = vi.fn(async () => {
        if (kind === "failure") throw new Error("fake-secret-error");
        return kind === "empty" ? [] : [ids[0]!];
      });
      const cache = new ProviderCatalogCache({
        enabled: true,
        probe,
        now: () => now,
        failureTtlMs: 100,
      });
      expect(await cache.read(credential)).toBeUndefined();
      expect(await cache.read(credential)).toBeUndefined();
      expect(probe).toHaveBeenCalledTimes(1);
      now = 101;
      expect(await cache.read(credential)).toBeUndefined();
      await vi.waitFor(() => expect(probe).toHaveBeenCalledTimes(2));
    },
  );
  it("bounds cold latency and cuts off a hung probe; invalidation prevents its result returning", async () => {
    vi.useFakeTimers();
    let finish!: Deferred<string[]>;
    const probe = vi.fn(() => {
      finish = deferred<string[]>();
      return finish.promise;
    });
    const cache = new ProviderCatalogCache({
      enabled: true,
      probe,
      waitMs: 1_500,
      deadlineMs: 5_000,
    });
    const read = cache.read(credential);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(await read).toBeUndefined();
    cache.invalidate(provider);
    finish.resolve(ids);
    await vi.advanceTimersByTimeAsync(0);
    expect(
      (cache as unknown as { cache: { entries: Map<string, unknown> } }).cache.entries.size,
    ).toBe(0);
    const second = cache.read(credential);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await second).toBeUndefined();
    expect(probe).toHaveBeenCalledTimes(2);
  });
  it("bounds entries", async () => {
    const cache = new ProviderCatalogCache({
      enabled: true,
      probe: async () => ids,
      maxEntries: 2,
    });
    for (const secretId of ["one", "two", "three"]) await cache.read({ ...credential, secretId });
    expect(
      (cache as unknown as { cache: { entries: Map<string, unknown> } }).cache.entries.size,
    ).toBe(2);
  });
});

describe("provider model lists", () => {
  const listed = (body: unknown) =>
    vi.fn<typeof fetch>().mockImplementation(async () => Response.json(body));

  it("reads Anthropic's list with its own headers, and runs a new version on the newest card", async () => {
    const fetchImpl = listed({ data: [{ type: "model", id: "claude-sonnet-9" }], has_more: false });
    await expect(
      probeCatalogProviderModels({ provider: "anthropic", apiKey: "fake-key" }, fetchImpl),
    ).resolves.toEqual(["claude-sonnet-9"]);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe("https://api.anthropic.com/v1/models?limit=1000");
    expect(init?.headers).toMatchObject({ "x-api-key": "fake-key" });
    const run = resolveRuntimeModel({ provider: "anthropic", id: "claude-sonnet-9" });
    const newest = resolveRuntimeModel({ provider: "anthropic", id: "claude-sonnet-5-6" }).model!;
    expect(run.hasCardCeiling).toBe(true);
    expect(run.model).toEqual({ ...newest, id: "claude-sonnet-9", name: "claude-sonnet-9" });
  });

  it("pages Google's list, keeps chat models and never puts the key in the address", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      // The first call checks the key.
      .mockResolvedValueOnce(Response.json({ models: [] }))
      .mockResolvedValueOnce(
        Response.json({
          models: [
            { name: "models/gemini-9-pro", supportedGenerationMethods: ["generateContent"] },
            { name: "models/aqa", supportedGenerationMethods: ["generateAnswer"] },
          ],
          nextPageToken: "page-2",
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          models: [
            { name: "models/gemini-9-flash", supportedGenerationMethods: ["generateContent"] },
          ],
        }),
      );
    await expect(
      probeCatalogProviderModels({ provider: "google", apiKey: "fake-key" }, fetchImpl),
    ).resolves.toEqual(["gemini-9-pro", "gemini-9-flash"]);
    const urls = fetchImpl.mock.calls.map(([url]) => String(url));
    expect(urls.at(-1)).toContain("pageToken=page-2");
    expect(urls.join()).not.toContain("fake-key");
  });

  const signedIn = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      kind: "oauth",
      credential: {
        type: "oauth",
        access: "sign-in-token",
        refresh: "refresh-token",
        expires: Date.now() + 60_000,
        ...extra,
      },
    });
  const listFor = async (name: string, stored: string, probe: () => Promise<string[]>) => {
    const prisma = {
      secret: { findMany: vi.fn().mockResolvedValue([{ id: "s", ciphertext: "c" }]) },
    };
    const lists = await providerLiveCatalogsForSpace(
      prisma as unknown as Parameters<typeof providerLiveCatalogsForSpace>[0],
      { load: async () => stored },
      { userId: "user-test", spaceId: "space-test" },
      { byProvider: { [name]: "oauth" }, byModel: {}, secretIdByProvider: { [name]: "s" } },
      new ProviderCatalogCache({ enabled: true, probe }),
    );
    return lists.get("s");
  };
  const idsOf = (name: string) =>
    base.filter((entry) => entry.provider === name).map((entry) => entry.id);

  it("never sends a Claude subscription token to the list, using the deployment key instead", async () => {
    const probe = vi.fn(async () => [...idsOf("anthropic"), "claude-sonnet-9"]);
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await listFor("anthropic", signedIn(), probe)).toBeUndefined();
    expect(probe).not.toHaveBeenCalled();
    vi.stubEnv("ANTHROPIC_API_KEY", "deployment-key");
    expect(await listFor("anthropic", signedIn(), probe)).toContain("claude-sonnet-9");
    expect(probe).toHaveBeenCalledWith(
      { provider: "anthropic", apiKey: "deployment-key" },
      undefined,
      expect.any(AbortSignal),
    );
  });

  it("lists an xAI sign-in with its token and reads a Copilot sign-in's recorded models", async () => {
    const probe = vi.fn(async () => [...idsOf("xai"), "grok-9"]);
    expect(await listFor("xai", signedIn(), probe)).toContain("grok-9");
    expect(probe).toHaveBeenCalledWith(
      { provider: "xai", apiKey: "sign-in-token" },
      undefined,
      expect.any(AbortSignal),
    );
    const availableModelIds = [...idsOf("github-copilot"), "claude-sonnet-9"];
    expect(await listFor("github-copilot", signedIn({ availableModelIds }), probe)).toEqual(
      availableModelIds,
    );
    expect(probe).toHaveBeenCalledTimes(1);
  });
});
