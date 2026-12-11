import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import {
  installLocalModel,
  kvCacheType,
  localModelStatus,
  localOllamaUrl,
  mayManageLocalModels,
} from "./local-models.js";

function deps({
  users,
  adminEmails = [],
}: {
  users: { id: string; email: string; emailVerified: boolean }[];
  adminEmails?: string[];
}) {
  const prisma = {
    user: {
      findMany: async ({ take }: { take: number }) =>
        users.slice(0, take).map(({ id }) => ({ id })),
      findUnique: async ({ where }: { where: { id: string } }) =>
        users.find((user) => user.id === where.id) ?? null,
    },
  };
  return {
    prisma,
    env: { adminEmails, mcpAllowPrivateEndpoint: true },
  } as unknown as Parameters<typeof mayManageLocalModels>[0];
}

const owner = { id: "u1", email: "owner@example.com", emailVerified: true };
const member = { id: "u2", email: "member@example.com", emailVerified: true };

describe("mayManageLocalModels", () => {
  it("lets the only account on a server without admins manage models", async () => {
    expect(await mayManageLocalModels(deps({ users: [owner] }), "u1")).toBe(true);
  });

  it("refuses everyone on a shared server without admins", async () => {
    const shared = deps({ users: [owner, member] });
    expect(await mayManageLocalModels(shared, "u1")).toBe(false);
    expect(await mayManageLocalModels(shared, "u2")).toBe(false);
  });

  it("follows the admin list when the server names admins", async () => {
    const withAdmins = deps({ users: [owner, member], adminEmails: ["member@example.com"] });
    expect(await mayManageLocalModels(withAdmins, "u2")).toBe(true);
    expect(await mayManageLocalModels(withAdmins, "u1")).toBe(false);
  });
});

describe("localOllamaUrl", () => {
  it("uses the configured local model server without its /v1 suffix", () => {
    expect(localOllamaUrl({})).toBe("http://127.0.0.1:11434");
    expect(localOllamaUrl({ RAKAZO_LOCAL_MODELS_URL: "http://gpu-box:11434/v1/" })).toBe(
      "http://gpu-box:11434",
    );
  });
});

describe("kvCacheType", () => {
  it("budgets for q8 only when the engine's starter says so", () => {
    expect(kvCacheType({})).toBe("f16");
    expect(kvCacheType({ RAKAZO_LOCAL_MODELS_KV_CACHE_TYPE: " Q8_0 " })).toBe("q8_0");
    expect(kvCacheType({ OLLAMA_KV_CACHE_TYPE: "q8_0", OLLAMA_FLASH_ATTENTION: "1" })).toBe("f16");
  });
});

describe("installLocalModel", () => {
  it("downloads the model, builds in the context window and reports the model to connect", async () => {
    const created: unknown[] = [];
    const server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => {
        body += chunk;
      });
      request.on("end", () => {
        if (request.url === "/api/version") return response.end('{"version":"0.13.0"}');
        if (request.url === "/api/tags") return response.end('{"models":[]}');
        if (request.url === "/api/pull") {
          response.write('{"status":"pulling manifest"}\n');
          response.write('{"status":"downloading","total":100,"completed":50}\n');
          return response.end('{"status":"success"}\n');
        }
        if (request.url === "/api/create") {
          created.push(JSON.parse(body));
          return response.end('{"status":"success"}');
        }
        response.statusCode = 404;
        response.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    vi.stubEnv("RAKAZO_LOCAL_MODELS_URL", `http://127.0.0.1:${port}/v1`);
    try {
      const events = [];
      for await (const event of installLocalModel(deps({ users: [owner] }), "u1", {
        modelId: "qwen3:8b",
        contextWindow: 32_768,
      })) {
        events.push(event);
      }
      expect(events.at(-1)).toEqual({
        type: "done",
        modelName: "lares-qwen3-8b:32k",
        baseUrl: `http://127.0.0.1:${port}/v1`,
        modelId: "qwen3:8b",
        contextWindow: 32_768,
      });
      expect(events.some((event) => event.type === "progress")).toBe(true);
      expect(created).toEqual([
        {
          model: "lares-qwen3-8b:32k",
          from: "qwen3:8b",
          parameters: { num_ctx: 32_768 },
          stream: false,
        },
      ]);
    } finally {
      server.close();
    }
  });

  it("steps down to a fallback when the first model generates too slowly", async () => {
    const generated: string[] = [];
    const server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => {
        body += chunk;
      });
      request.on("end", () => {
        if (request.url === "/api/version") return response.end('{"version":"0.13.0"}');
        if (request.url === "/api/tags") return response.end('{"models":[]}');
        if (request.url === "/api/pull") return response.end('{"status":"success"}\n');
        if (request.url === "/api/create") return response.end('{"status":"success"}');
        if (request.url === "/api/generate") {
          const { model } = JSON.parse(body) as { model: string };
          generated.push(model);
          // 64 tokens in 16 s is 4 tokens/s for the big model; the small one is never timed.
          return response.end('{"eval_count":64,"eval_duration":16000000000}');
        }
        response.statusCode = 404;
        response.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    vi.stubEnv("RAKAZO_LOCAL_MODELS_URL", `http://127.0.0.1:${port}/v1`);
    try {
      const events = [];
      for await (const event of installLocalModel(deps({ users: [owner] }), "u1", {
        modelId: "qwen3:14b",
        contextWindow: 16_384,
        fallbacks: [{ modelId: "qwen3:8b", contextWindow: 16_384 }],
      })) {
        events.push(event);
      }
      expect(events.find((event) => event.type === "stepdown")).toEqual({
        type: "stepdown",
        from: "qwen3:14b",
        to: "qwen3:8b",
        tokensPerSecond: 4,
      });
      expect(events.at(-1)).toMatchObject({
        type: "done",
        modelName: "lares-qwen3-8b:16k",
        modelId: "qwen3:8b",
      });
      expect(generated).toEqual(["lares-qwen3-14b:16k"]);
    } finally {
      server.close();
    }
  });

  it("uses an installed model outside the catalog without downloading it", async () => {
    const pulled: string[] = [];
    const created: unknown[] = [];
    const server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => {
        body += chunk;
      });
      request.on("end", () => {
        if (request.url === "/api/version") return response.end('{"version":"0.13.0"}');
        if (request.url === "/api/tags") {
          return response.end(
            JSON.stringify({
              models: [
                {
                  name: "llama3.1:8b",
                  size: 4_900_000_000,
                  details: { parameter_size: "8.0B", quantization_level: "Q4_K_M" },
                },
                { name: "nomic-embed-text:latest", size: 274_000_000 },
                { name: "qwen3:8b", size: 5_200_000_000 },
              ],
            }),
          );
        }
        if (request.url === "/api/show") {
          return response.end('{"model_info":{"llama.context_length":16384}}');
        }
        if (request.url === "/api/pull") pulled.push(body);
        if (request.url === "/api/create") {
          created.push(JSON.parse(body));
          return response.end('{"status":"success"}');
        }
        response.statusCode = 404;
        response.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    vi.stubEnv("RAKAZO_LOCAL_MODELS_URL", `http://127.0.0.1:${port}/v1`);
    try {
      const status = await localModelStatus(deps({ users: [owner] }), "u1");
      expect(status.installedModels).toEqual([
        "llama3.1:8b",
        "nomic-embed-text:latest",
        "qwen3:8b",
      ]);
      expect(status.installedDetails).toEqual([
        {
          name: "llama3.1:8b",
          sizeBytes: 4_900_000_000,
          parameterSize: "8.0B",
          quantization: "Q4_K_M",
          contextLength: 16_384,
        },
        { name: "nomic-embed-text:latest", sizeBytes: 274_000_000 },
        { name: "qwen3:8b", sizeBytes: 5_200_000_000 },
      ]);
      const events = [];
      for await (const event of installLocalModel(deps({ users: [owner] }), "u1", {
        modelId: "llama3.1:8b",
        contextWindow: 16_384,
      })) {
        events.push(event);
      }
      expect(events.at(-1)).toMatchObject({
        type: "done",
        modelName: "lares-llama3.1-8b:16k",
        modelId: "llama3.1:8b",
        contextWindow: 16_384,
      });
      expect(pulled).toEqual([]);
      expect(created).toHaveLength(1);
      const drain = async (iterator: AsyncGenerator<unknown>) => {
        for await (const _ of iterator) {
          // drain
        }
      };
      await expect(
        drain(
          installLocalModel(deps({ users: [owner] }), "u1", {
            modelId: "llama3.1:8b",
            contextWindow: 32_768,
          }),
        ),
      ).rejects.toThrow(/larger than the model's/);
      await expect(
        drain(
          installLocalModel(deps({ users: [owner] }), "u1", {
            modelId: "mistral:latest",
            contextWindow: 16_384,
          }),
        ),
      ).rejects.toThrow(/Unknown local model/);
      await expect(
        drain(
          installLocalModel(deps({ users: [owner] }), "u1", {
            modelId: "nomic-embed-text:latest",
            contextWindow: 16_384,
          }),
        ),
      ).rejects.toThrow(/Unknown local model/);
    } finally {
      server.close();
    }
  });

  it("refuses members who do not own the server", async () => {
    const drain = async (iterator: AsyncGenerator<unknown>) => {
      for await (const _ of iterator) {
        // drain
      }
    };
    await expect(
      drain(
        installLocalModel(deps({ users: [owner, member] }), "u2", {
          modelId: "qwen3:8b",
          contextWindow: 8192,
        }),
      ),
    ).rejects.toThrow(/owner/);
  });
});
