import * as z from "zod";

const LocalGpuSchema = z.object({
  vendor: z.enum(["nvidia", "amd", "apple", "intel", "unknown"]),
  name: z.string(),
  vramBytes: z.number().nonnegative(),
  unifiedMemory: z.boolean(),
  accelerated: z.boolean(),
});

/** The server machine's memory and graphics, as the local model picker sizes models against. */
const LocalHardwareSchema = z.object({
  platform: z.string(),
  arch: z.string(),
  cpuModel: z.string(),
  cpuCores: z.number().int().positive(),
  totalRamBytes: z.number().nonnegative(),
  gpus: z.array(LocalGpuSchema),
  notes: z.array(z.string()),
});
export type LocalHardware = z.infer<typeof LocalHardwareSchema>;

/** A model Ollama already has, with the details it reports. */
const InstalledLocalModelSchema = z.object({
  name: z.string(),
  sizeBytes: z.number().nonnegative().optional(),
  /** Ollama's text for the parameter count, e.g. "8.0B". */
  parameterSize: z.string().optional(),
  quantization: z.string().optional(),
  /** Longest context the model supports; only looked up for models outside the catalog. */
  contextLength: z.number().int().positive().optional(),
});

export const LocalModelStatusSchema = z.object({
  /** False for members who may not download models onto the server. */
  allowed: z.boolean(),
  /** The deployment refuses private model addresses (MCP_ALLOW_PRIVATE_ENDPOINT is off). */
  privateEndpointsBlocked: z.boolean(),
  ollama: z.object({
    reachable: z.boolean(),
    version: z.string().optional(),
    /** The OpenAI-compatible address a connection to this Ollama uses. */
    baseUrl: z.string(),
  }),
  /**
   * The machine's hardware, or null when the server cannot see it (it runs in a container), so
   * the person describes their machine instead.
   */
  hardware: LocalHardwareSchema.nullable(),
  /** Model tags already in Ollama. */
  installedModels: z.array(z.string()),
  /** The same models with sizes; absent from servers older than this field. */
  installedDetails: z.array(InstalledLocalModelSchema).optional(),
  /** The local decision engine; absent from servers older than this field. */
  decisionEngine: z.object({ reachable: z.boolean() }).optional(),
  /** How the engine stores the context cache, when the server knows; otherwise Ollama's f16. */
  kvCacheType: z.enum(["f16", "q8_0"]),
});
export type LocalModelStatus = z.infer<typeof LocalModelStatusSchema>;

export const LocalModelInstallInputSchema = z.object({
  /** A model tag from the local model catalog, or one already installed in Ollama. */
  modelId: z.string().trim().min(1).max(128),
  contextWindow: z.number().int().min(4096).max(262_144),
  /**
   * Smaller choices to switch to, in order, when the model generates too slowly on this machine.
   * Leave empty to keep the model whatever its speed.
   */
  fallbacks: z
    .array(
      z.object({
        modelId: z.string().trim().min(1).max(128),
        contextWindow: z.number().int().min(4096).max(262_144),
      }),
    )
    .max(3)
    .default([]),
});

export const LocalModelInstallEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("progress"),
    status: z.string(),
    /** Share of the download done, 0 to 1, when Ollama reports sizes. */
    fraction: z.number().min(0).max(1).optional(),
  }),
  z.object({
    type: z.literal("done"),
    /** The Ollama model to connect: the catalog model with the context window built in. */
    modelName: z.string(),
    baseUrl: z.string(),
    /** The catalog model behind `modelName`, which is a fallback when the first was too slow. */
    modelId: z.string(),
    contextWindow: z.number().int(),
  }),
  z.object({
    /** The model ran too slowly here, so the next smaller one is being set up instead. */
    type: z.literal("stepdown"),
    from: z.string(),
    to: z.string(),
    tokensPerSecond: z.number(),
  }),
]);
export type LocalModelInstallEvent = z.infer<typeof LocalModelInstallEventSchema>;
