import { existsSync } from "node:fs";
import { ORPCError } from "@orpc/server";
import { decisionEngineReachable, loopbackOnHost } from "@rakazo/adapters";
import type { LocalModelInstallEvent, LocalModelStatus } from "@rakazo/contracts";
import {
  contextVariantName,
  DEFAULT_OLLAMA_URL,
  detectHardware,
  isChatModel,
  isTooSlow,
  MODEL_CATALOG,
  OllamaClient,
} from "@rakazo/hardware";
import { isAdmin } from "../auth/admins.js";
import type { RouterDeps } from "../router.js";

type LocalModelDeps = Pick<RouterDeps, "prisma"> & {
  env: Pick<RouterDeps["env"], "adminEmails" | "mcpAllowPrivateEndpoint">;
};

/**
 * Downloading models fills the server's disk and runs on its hardware, so it is the server
 * owner's call: the admins when the deployment names any, otherwise its only account.
 */
export async function mayManageLocalModels(deps: LocalModelDeps, userId: string): Promise<boolean> {
  if ((deps.env.adminEmails ?? []).length > 0) return isAdmin(deps, userId);
  const accounts = await deps.prisma.user.findMany({ select: { id: true }, take: 2 });
  return accounts.length === 1 && accounts[0]?.id === userId;
}

/** The Ollama the deployment's local models use, as configured for the API and worker. */
export function localOllamaUrl(source: { RAKAZO_LOCAL_MODELS_URL?: string } = process.env): string {
  const configured = source.RAKAZO_LOCAL_MODELS_URL?.trim();
  return (configured || DEFAULT_OLLAMA_URL).replace(/\/+$/, "").replace(/\/v1$/, "");
}

/** Inside a container the server sees the container's limits, not the machine's GPU. */
function seesHostHardware(): boolean {
  return !process.env.RAKAZO_LOOPBACK_HOST?.trim() && !existsSync("/.dockerenv");
}

function ollamaClient(url: string): OllamaClient {
  return new OllamaClient(loopbackOnHost(new URL(url)).href);
}

export async function localModelStatus(
  deps: LocalModelDeps,
  userId: string,
): Promise<LocalModelStatus> {
  const url = localOllamaUrl();
  const baseUrl = `${url}/v1`;
  const privateEndpointsBlocked = !deps.env.mcpAllowPrivateEndpoint;
  if (!(await mayManageLocalModels(deps, userId))) {
    return {
      allowed: false,
      privateEndpointsBlocked,
      ollama: { reachable: false, baseUrl },
      hardware: null,
      installedModels: [],
      decisionEngine: { reachable: await decisionEngineReachable() },
      kvCacheType: "f16",
    };
  }
  const ollama = ollamaClient(url);
  const [version, hardware, decisionReachable] = await Promise.all([
    ollama.version(),
    seesHostHardware() ? detectHardware() : null,
    decisionEngineReachable(),
  ]);
  return {
    allowed: true,
    privateEndpointsBlocked,
    ollama: { reachable: version !== undefined, ...(version ? { version } : {}), baseUrl },
    hardware,
    ...(version ? await installedStatus(ollama) : { installedModels: [] }),
    decisionEngine: { reachable: decisionReachable },
    kvCacheType: kvCacheType(),
  };
}

/** Installed models, with the context length looked up for those the catalog does not know. */
async function installedStatus(ollama: OllamaClient) {
  const catalogIds = new Set(MODEL_CATALOG.map((model) => model.id));
  const installedDetails = await Promise.all(
    (await ollama.installedModels()).map(async (model) =>
      catalogIds.has(model.name) || !isChatModel(model.name)
        ? model
        : { ...model, ...(await contextField(ollama, model.name)) },
    ),
  );
  return { installedModels: installedDetails.map((model) => model.name), installedDetails };
}

async function contextField(ollama: OllamaClient, name: string) {
  const contextLength = await ollama.contextLength(name);
  return contextLength ? { contextLength } : {};
}

/** Context assumed for an installed model Ollama does not describe; the largest the setup tries. */
const UNKNOWN_MODEL_MAX_CONTEXT = 32_768;

type InstallChoice = { modelId: string; contextWindow: number };

/**
 * How the local engine stores its context cache. Engines do not report it, so whatever starts the
 * engine says so (the desktop app, for the one it runs); otherwise assume the default, f16.
 */
export function kvCacheType(source: NodeJS.ProcessEnv = process.env): "f16" | "q8_0" {
  return source.RAKAZO_LOCAL_MODELS_KV_CACHE_TYPE?.trim().toLowerCase() === "q8_0" ? "q8_0" : "f16";
}

export async function* installLocalModel(
  deps: LocalModelDeps,
  userId: string,
  input: InstallChoice & { fallbacks?: InstallChoice[] },
  signal?: AbortSignal,
): AsyncGenerator<LocalModelInstallEvent> {
  if (!(await mayManageLocalModels(deps, userId))) {
    throw new ORPCError("FORBIDDEN", { message: "Only the server's owner can download models" });
  }
  const choices = [
    { modelId: input.modelId, contextWindow: input.contextWindow },
    ...(input.fallbacks ?? []),
  ];
  const url = localOllamaUrl();
  const ollama = ollamaClient(url);
  const running = (await ollama.version()) !== undefined;
  for (const choice of choices) {
    const model = MODEL_CATALOG.find((entry) => entry.id === choice.modelId);
    // A model the person pulled themselves is used as it is, never downloaded.
    if (!model && !isChatModel(choice.modelId)) {
      throw new ORPCError("BAD_REQUEST", { message: "Unknown local model" });
    }
    if (!model && running && !(await ollama.hasModel(choice.modelId))) {
      throw new ORPCError("BAD_REQUEST", { message: "Unknown local model" });
    }
    const maxContext =
      model?.maxContext ??
      (running ? await ollama.contextLength(choice.modelId) : undefined) ??
      UNKNOWN_MODEL_MAX_CONTEXT;
    if (choice.contextWindow > maxContext) {
      throw new ORPCError("BAD_REQUEST", { message: "Context window is larger than the model's" });
    }
  }
  if (!running) {
    throw new ORPCError("BAD_REQUEST", { message: "Ollama is not running on the server" });
  }
  for (const [index, choice] of choices.entries()) {
    const modelName = yield* setUpModel(ollama, choice, signal);
    const next = choices[index + 1];
    // Only a measured slow speed steps down; a failed or too-short measurement keeps the model.
    const speed = next ? await ollama.measureSpeed(modelName, signal) : undefined;
    if (next && speed !== undefined && isTooSlow(speed)) {
      yield { type: "stepdown", from: choice.modelId, to: next.modelId, tokensPerSecond: speed };
      continue;
    }
    yield { type: "done", modelName, baseUrl: `${url}/v1`, ...choice };
    return;
  }
}

/** Downloads `choice` if needed and builds its context-window variant; returns the variant's name. */
async function* setUpModel(
  ollama: OllamaClient,
  choice: InstallChoice,
  signal?: AbortSignal,
): AsyncGenerator<LocalModelInstallEvent, string> {
  if (!(await ollama.hasModel(choice.modelId))) {
    // Ollama reports progress many times a second; only the newest report is worth sending.
    let latest: LocalModelInstallEvent | undefined;
    let wake: (() => void) | undefined;
    let finished = false;
    let failure: unknown;
    const pull = ollama
      .pull(
        choice.modelId,
        (status, fraction) => {
          latest = { type: "progress", status, ...(fraction === undefined ? {} : { fraction }) };
          wake?.();
        },
        signal,
      )
      .catch((error: unknown) => {
        failure = error;
      })
      .finally(() => {
        finished = true;
        wake?.();
      });
    while (!finished || latest) {
      if (latest) {
        const event = latest;
        latest = undefined;
        yield event;
        continue;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
      wake = undefined;
    }
    await pull;
    if (failure) {
      throw new ORPCError("BAD_GATEWAY", {
        message: failure instanceof Error ? failure.message : "Ollama could not download the model",
      });
    }
  }
  const modelName = contextVariantName(choice.modelId, choice.contextWindow);
  yield { type: "progress", status: "configuring" };
  await ollama.createWithContext(modelName, choice.modelId, choice.contextWindow);
  return modelName;
}
