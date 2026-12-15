import { existsSync } from "node:fs";
import type { PrismaClient } from "@lares/db";
import type { Hardware, InstalledModel } from "@lares/hardware";
import {
  catalogModelFor,
  detectHardware,
  isChatModel,
  OllamaClient,
  planInstalled,
  recommendModels,
} from "@lares/hardware";
import { bestEffort } from "@lares/logging";
import { localBaseUrl } from "../runtime/pi/models/pi-local-provider.js";
import { loopbackOnHost } from "./endpoints/openai-compatible-url.js";

const ENGINE_TIMEOUT_MS = 3000;
const MAX_CONNECTIONS = 20;
const MAX_LOCAL_MODELS = 40;

export const ENGINE_UNREACHABLE_ERROR =
  "The local model engine (Ollama) is not reachable, so installed models cannot be listed.";

/** Inside a container the server sees the container's limits, not the machine's GPU. */
export function seesHostHardware(): boolean {
  return !process.env.LARES_LOOPBACK_HOST?.trim() && !existsSync("/.dockerenv");
}

interface ListedLocalModel {
  name: string;
  size?: string;
  /** Present when this machine's hardware could be read and the model's size is known. */
  fits?: boolean;
  main?: true;
}

interface ListedModels {
  main: string;
  local?: ListedLocalModel[];
  /** Hosted and other connections of the account, by name only. */
  connections: string[];
  error?: string;
}

interface ListModelsDeps {
  prisma: Pick<PrismaClient, "userModelCredential">;
  /** The local engine's model list; defaults to the deployment's Ollama. */
  installedModels?: () => Promise<InstalledModel[]>;
  /** This machine's hardware; defaults to detecting it when the server sees the host. */
  hardware?: () => Promise<Hardware | undefined>;
}

function ollamaInstalledModels(): Promise<InstalledModel[]> {
  const url = loopbackOnHost(new URL(localBaseUrl()));
  const client = new OllamaClient(url.href, (input, init) =>
    fetch(input, { ...init, signal: AbortSignal.timeout(ENGINE_TIMEOUT_MS) }),
  );
  return client.installedModels();
}

async function detectedHardware(): Promise<Hardware | undefined> {
  return seesHostHardware() ? bestEffort("detect hardware", detectHardware()) : undefined;
}

const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

/**
 * The models this deployment can use, read-only: Ollama's list with size and fit for this
 * machine, and the account's connections by name. Nothing here calls a hosted provider.
 */
export async function listModels(
  deps: ListModelsDeps,
  input: { userId: string; model: { provider: string; id: string } },
): Promise<ListedModels> {
  const main = `${input.model.provider}/${input.model.id}`;
  const rows = await deps.prisma.userModelCredential.findMany({
    where: { userId: input.userId },
    select: { provider: true, label: true },
    orderBy: { updatedAt: "desc" },
    take: MAX_CONNECTIONS,
  });
  const connections = rows.map(({ provider, label }) =>
    label && label !== provider ? `${provider} (${label})` : provider,
  );
  let installed: InstalledModel[];
  try {
    installed = await (deps.installedModels ?? ollamaInstalledModels)();
  } catch {
    return { main, connections, error: ENGINE_UNREACHABLE_ERROR };
  }
  const chat = installed.filter((model) => isChatModel(model.name));
  const hardware = await (deps.hardware ?? detectedHardware)();
  const recommendation = hardware ? recommendModels(hardware) : undefined;
  const plan = recommendation ? planInstalled(recommendation, chat) : undefined;
  const mainName =
    input.model.provider === "local"
      ? (catalogModelFor(input.model.id)?.id ?? input.model.id)
      : undefined;
  const local = chat.map((model): ListedLocalModel => {
    const catalogId = catalogModelFor(model.name)?.id;
    const fits =
      !plan || !recommendation
        ? undefined
        : recommendation.fits.some((fit) => fit.model.id === catalogId) ||
            plan.extraFits.some((fit) => fit.model.id === model.name)
          ? true
          : catalogId || plan.tooBig.some((big) => big.id === model.name)
            ? false
            : undefined;
    return {
      name: model.name,
      ...(model.sizeBytes ? { size: gb(model.sizeBytes) } : {}),
      ...(fits === undefined ? {} : { fits }),
      ...(mainName === model.name ? { main: true as const } : {}),
    };
  });
  local.sort((a, b) => Number(Boolean(b.main)) - Number(Boolean(a.main)));
  return { main, local: local.slice(0, MAX_LOCAL_MODELS), connections };
}
