import type { Hardware } from "@lares/hardware";
import { OllamaClient } from "@lares/hardware";
import { describe, expect, it } from "vitest";
import { ENGINE_UNREACHABLE_ERROR, listModels } from "./list-models.js";

const GIB = 1024 ** 3;

const mac: Hardware = {
  platform: "darwin",
  arch: "arm64",
  cpuModel: "",
  cpuCores: 8,
  totalRamBytes: 16 * GIB,
  gpus: [
    {
      vendor: "apple",
      name: "Apple M1",
      vramBytes: 10 * GIB,
      unifiedMemory: true,
      accelerated: true,
    },
  ],
  notes: [],
};

const tags = {
  models: [
    { name: "qwen3:8b", size: 5_200_000_000, details: { parameter_size: "8.2B" } },
    { name: "qwen3:235b", size: 142_000_000_000, details: { parameter_size: "235B" } },
    { name: "nomic-embed-text:latest", size: 274_000_000 },
    { name: "lares-qwen3-8b:32k", size: 5_200_000_000 },
  ],
};

const fakeEngine = (reply: () => Response) =>
  new OllamaClient("http://engine.test", async () => reply());

const prisma = (rows: Array<{ provider: string; label: string }>) => ({
  userModelCredential: { findMany: async () => rows },
});

const deps = (engine: OllamaClient, rows: Array<{ provider: string; label: string }> = []) => ({
  prisma: prisma(rows) as never,
  installedModels: () => engine.installedModels(),
  hardware: async () => mac,
});

const input = { userId: "u1", model: { provider: "local", id: "lares-qwen3-8b:32k" } };

describe("listModels", () => {
  it("lists installed chat models with size, main model and fit, and connections by name", async () => {
    const engine = fakeEngine(() => Response.json(tags));
    const listed = await listModels(
      deps(engine, [
        { provider: "openrouter", label: "openrouter" },
        { provider: "anthropic", label: "Work" },
      ]),
      input,
    );
    expect(listed).toEqual({
      main: "local/lares-qwen3-8b:32k",
      local: [
        { name: "qwen3:8b", size: "5.2 GB", fits: true, main: true },
        { name: "qwen3:235b", size: "142.0 GB", fits: false },
      ],
      connections: ["openrouter", "anthropic (Work)"],
    });
  });

  it("leaves fit out when the hardware cannot be read", async () => {
    const engine = fakeEngine(() => Response.json(tags));
    const listed = await listModels({ ...deps(engine), hardware: async () => undefined }, input);
    expect(listed.local?.map((model) => "fits" in model)).toEqual([false, false]);
  });

  it("returns a short error, with the connections, when the engine is unreachable", async () => {
    const engine = fakeEngine(() => new Response("down", { status: 503 }));
    const listed = await listModels(deps(engine, [{ provider: "openrouter", label: "x" }]), input);
    expect(listed).toEqual({
      main: "local/lares-qwen3-8b:32k",
      connections: ["openrouter (x)"],
      error: ENGINE_UNREACHABLE_ERROR,
    });
  });

  it("only reads connections, so it writes nothing to memory or anywhere else", async () => {
    const touched: string[] = [];
    const recording = new Proxy(
      {},
      {
        get: (_target, model: string) =>
          new Proxy(
            {},
            {
              get: (_inner, method: string) => async () => {
                touched.push(`${model}.${method}`);
                return [];
              },
            },
          ),
      },
    );
    const engine = fakeEngine(() => Response.json(tags));
    await listModels({ ...deps(engine), prisma: recording as never }, input);
    expect(touched).toEqual(["userModelCredential.findMany"]);
  });
});
