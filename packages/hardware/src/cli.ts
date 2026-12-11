import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { MODEL_CATALOG } from "./catalog.js";
import { detectHardware } from "./detect.js";
import {
  contextVariantName,
  DEFAULT_OLLAMA_URL,
  localModelEnv,
  mergeEnvText,
} from "./local-env.js";
import { OllamaClient } from "./ollama.js";
import { DEFAULT_RESERVE_RAM, recommendModels } from "./recommend.js";
import { isTooSlow, MIN_CHAT_TOKENS_PER_SECOND, stepDownFits } from "./speed-check.js";
import type { Hardware, ModelFit, Recommendation } from "./types.js";
import { GIB } from "./types.js";

const HELP = `Lares local model setup

Detects this machine's RAM and GPU, recommends the best local model it can run,
downloads it with Ollama and writes the model settings into .env.

Usage: pnpm lares:setup [options]

  --yes              Use the recommended model without asking
  --model <id>       Use this catalog model, e.g. qwen3:14b
  --vision           Also set up the best model that reads screenshots
  --dry-run          Show what would happen; download and write nothing
  --json             Print the hardware and recommendation as JSON and exit
  --ollama-url <url> Ollama server (default ${DEFAULT_OLLAMA_URL})
  --env-path <path>  File to update (default ./.env)
  --reserve-ram <gb> RAM to keep free for the rest of the stack (default ${DEFAULT_RESERVE_RAM / GIB})
  --help             Show this help
`;

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      yes: { type: "boolean", default: false },
      model: { type: "string" },
      vision: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      "ollama-url": { type: "string", default: DEFAULT_OLLAMA_URL },
      "env-path": { type: "string", default: ".env" },
      "reserve-ram": { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }

  const reserveGb = values["reserve-ram"] === undefined ? undefined : Number(values["reserve-ram"]);
  if (reserveGb !== undefined && !(reserveGb >= 0)) {
    process.stderr.write("--reserve-ram must be a number of gigabytes.\n");
    return 1;
  }
  const hardware = await detectHardware();
  const recommendation = recommendModels(hardware, {
    reserveRamBytes: reserveGb === undefined ? undefined : reserveGb * GIB,
  });

  if (values.json) {
    process.stdout.write(`${JSON.stringify(recommendation, null, 2)}\n`);
    return 0;
  }

  printHardware(hardware);
  printRecommendation(recommendation);
  if (recommendation.fits.length === 0) return 1;

  const fit = await chooseFit(recommendation, values.model, values.yes);
  if (!fit) return 1;
  const vision = values.vision && !fit.model.vision ? recommendation.vision : undefined;
  if (values.vision && !fit.model.vision && !vision) {
    console.log("No vision model fits alongside it; skipping screenshot support.");
  }

  const ollama = new OllamaClient(values["ollama-url"]);
  const dryRun = values["dry-run"];
  const ollamaVersion = await ollama.version();
  if (!ollamaVersion && !dryRun) {
    console.log(
      `\nOllama is not running at ${ollama.baseUrl}.\n` +
        "Install it from https://ollama.com/download, start it, then run this again.",
    );
    return 1;
  }
  if (ollamaVersion) console.log(`\nOllama ${ollamaVersion} at ${ollama.baseUrl}`);

  const modelName = await prepareModel(ollama, fit, dryRun);
  if (!dryRun) await reportSpeed(ollama, modelName, fit, recommendation);
  const visionName = vision ? await prepareModel(ollama, vision, dryRun) : undefined;

  const env = localModelEnv({
    modelName,
    fit,
    vision: vision && visionName ? { modelName: visionName, fit: vision } : undefined,
    ollamaUrl: values["ollama-url"],
  });
  await writeEnv(values["env-path"], env, dryRun);

  if (dryRun) {
    console.log("\nDry run: nothing was downloaded or written.");
    return 0;
  }
  if (vision) {
    console.log(
      "\nOllama loads one model at a time when memory is tight, so switching to the vision model takes a few seconds.",
    );
  }
  console.log(
    "\nDone. Restart Lares to use the new model:\n" +
      "  Docker:      docker compose up -d   (in your install folder)\n" +
      "  Development: pnpm dev",
  );
  return 0;
}

/** Tries the model and says so when it is too slow to chat with, naming smaller choices. */
async function reportSpeed(
  ollama: OllamaClient,
  modelName: string,
  fit: ModelFit,
  recommendation: Recommendation,
): Promise<void> {
  const speed = await ollama.measureSpeed(modelName);
  if (speed === undefined) return;
  console.log(`Speed check: ${speed.toFixed(1)} tokens/s.`);
  if (!isTooSlow(speed)) return;
  const smaller = stepDownFits(recommendation.fits, fit)[0];
  console.log(
    `\n! That is below ${MIN_CHAT_TOKENS_PER_SECOND} tokens/s, which feels slow to chat with.` +
      (smaller
        ? ` Run again with --model ${smaller.model.id} for a smaller, faster model.`
        : " No smaller model in the catalog is expected to be faster."),
  );
}

function printHardware(hardware: Hardware): void {
  console.log("\nYour machine");
  console.log(`  CPU:  ${hardware.cpuModel} (${hardware.cpuCores} threads)`);
  console.log(`  RAM:  ${gb(hardware.totalRamBytes)}`);
  if (hardware.gpus.length === 0) console.log("  GPU:  none found");
  for (const gpu of hardware.gpus) {
    const memory = gpu.unifiedMemory
      ? `${gb(gpu.vramBytes)} of unified memory usable by the GPU`
      : `${gb(gpu.vramBytes)} VRAM`;
    const note = gpu.accelerated ? "" : " (not used for models)";
    console.log(`  GPU:  ${gpu.name}, ${memory}${note}`);
  }
}

function printRecommendation(recommendation: Recommendation): void {
  for (const warning of recommendation.warnings) console.log(`\n! ${warning}`);
  const picks = picksOf(recommendation);
  if (picks.length === 0) return;
  console.log("\nModels for this machine");
  picks.forEach(([label, fit], index) => {
    console.log(`  ${index + 1}. ${label.padEnd(12)} ${describeFit(fit)}`);
  });
  const others = recommendation.fits.filter((fit) => !picks.some(([, pick]) => pick === fit));
  if (others.length > 0) {
    console.log(`\n  Also fits: ${others.map((fit) => fit.model.id).join(", ")}`);
  }
}

function picksOf(recommendation: Recommendation): [string, ModelFit][] {
  const picks: [string, ModelFit][] = [];
  const add = (label: string, fit: ModelFit | undefined) => {
    if (fit && !picks.some(([, existing]) => existing === fit)) picks.push([label, fit]);
  };
  add("Recommended", recommendation.recommended);
  add("Faster", recommendation.fast);
  add("Best quality", recommendation.best);
  return picks;
}

function describeFit(fit: ModelFit): string {
  const where = { gpu: "on the GPU", hybrid: "split GPU + RAM", cpu: "on the CPU" }[fit.placement];
  const extras = [fit.model.vision ? "reads images" : "", fit.model.reasoning ? "thinking" : ""]
    .filter(Boolean)
    .join(", ");
  return (
    `${fit.model.label} (${fit.model.id}): ${gb(fit.requiredBytes)}, ${where}, ` +
    `~${fit.estimatedTokensPerSecond} tokens/s (${fit.speed}), ${fit.contextWindow / 1024}k context` +
    (extras ? `, ${extras}` : "")
  );
}

async function chooseFit(
  recommendation: Recommendation,
  modelId: string | undefined,
  yes: boolean,
): Promise<ModelFit | undefined> {
  if (modelId) {
    const fit = recommendation.fits.find((candidate) => candidate.model.id === modelId);
    if (fit) return fit;
    const known = MODEL_CATALOG.some((model) => model.id === modelId);
    console.log(
      known
        ? `\n${modelId} does not fit this machine's free memory.`
        : `\n${modelId} is not in the catalog. Choose one of: ${MODEL_CATALOG.map((m) => m.id).join(", ")}`,
    );
    return undefined;
  }
  const picks = picksOf(recommendation);
  if (yes || picks.length === 1 || !process.stdin.isTTY) return picks[0]?.[1];

  const readline = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (
      await readline.question(`\nChoose a model [1-${picks.length}, Enter = 1]: `)
    ).trim();
    const index = answer === "" ? 0 : Number(answer) - 1;
    const pick = picks[index];
    if (!pick) console.log("No such option.");
    return pick?.[1];
  } finally {
    readline.close();
  }
}

async function prepareModel(ollama: OllamaClient, fit: ModelFit, dryRun: boolean): Promise<string> {
  const name = contextVariantName(fit.model.id, fit.contextWindow);
  if (dryRun) {
    console.log(
      `Would download ${fit.model.id} and create ${name} with a ${fit.contextWindow} token context.`,
    );
    return name;
  }
  if (await ollama.hasModel(fit.model.id)) {
    console.log(`${fit.model.id} is already downloaded.`);
  } else {
    console.log(`Downloading ${fit.model.id} (about ${gb(fit.model.sizeBytes)})...`);
    let lastShown = "";
    await ollama.pull(fit.model.id, (status, fraction) => {
      const line = fraction === undefined ? status : `${status} ${Math.floor(fraction * 100)}%`;
      if (line !== lastShown && process.stdout.isTTY)
        process.stdout.write(`\r  ${line.padEnd(60)}`);
      lastShown = line;
    });
    if (process.stdout.isTTY) process.stdout.write("\n");
  }
  await ollama.createWithContext(name, fit.model.id, fit.contextWindow);
  console.log(`Created ${name} (${fit.contextWindow} token context).`);
  return name;
}

async function writeEnv(file: string, env: Record<string, string>, dryRun: boolean): Promise<void> {
  const target = path.resolve(file);
  const lines = Object.entries(env).map(([key, value]) => `${key}=${value}`);
  if (dryRun || !existsSync(target)) {
    console.log(
      `\n${dryRun ? "Would set" : `${target} does not exist. Add`} these settings${dryRun ? ` in ${target}` : ""}:`,
    );
    for (const line of lines) console.log(`  ${line}`);
    return;
  }
  const before = await readFile(target, "utf8");
  await writeFile(target, mergeEnvText(before, env));
  console.log(`\nUpdated ${target}.`);
}

function gb(bytes: number): string {
  return `${(bytes / GIB).toFixed(1)} GB`;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  },
);
