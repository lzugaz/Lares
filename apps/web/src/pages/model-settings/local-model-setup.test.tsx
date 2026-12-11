// @vitest-environment jsdom

import { OPENAI_COMPATIBLE_PROVIDER_ID } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { recommendModels } from "@rakazo/hardware/recommend";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { describedHardware, toRecommendInput } from "./local-hardware";

const models = vi.hoisted(() => ({
  connect: vi.fn(),
  local: { status: vi.fn(), install: vi.fn() },
}));

vi.mock("../../lib/query/rpc", () => {
  const rpc = { models };
  return { selectedSpaceId: () => "space-1", rpc, rpcForSpace: () => rpc };
});

import { LocalModelSetup } from "./local-model-setup";

const baseStatus = {
  allowed: true,
  privateEndpointsBlocked: false,
  ollama: { reachable: true, version: "0.9.0", baseUrl: "http://127.0.0.1:11434/v1" },
  hardware: null,
  installedModels: [] as string[],
  kvCacheType: "f16" as const,
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  models.connect.mockReset().mockResolvedValue({ id: "cred-1" });
  models.local.status.mockReset();
  models.local.install.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

async function render(onConnected = vi.fn()) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <LocalModelSetup onConnected={onConnected} />
      </QueryClientProvider>,
    );
  });
  for (let attempt = 0; attempt < 20 && container.textContent === ""; attempt += 1)
    await act(async () => flush());
  return { container, root, onConnected };
}

function button(container: HTMLElement, text: string) {
  const found = [...container.querySelectorAll("button")].find((entry) =>
    entry.textContent?.includes(text),
  );
  if (!found) throw new Error(`Missing button: ${text}`);
  return found;
}

it("asks for the machine when the server cannot see it, and recommends models for it", async () => {
  models.local.status.mockResolvedValue(baseStatus);
  const { container, root } = await render();
  expect(container.textContent).toContain("Memory");
  expect(container.textContent).toContain("Graphics");
  expect(container.textContent).not.toContain("GPU memory");
  const rows = container.querySelectorAll('[data-slot="radio-group-item"]');
  expect(rows.length).toBeGreaterThan(0);
  expect(container.textContent).toContain("Recommended");
  expect(button(container, "Download and use")).toBeTruthy();
  await act(async () => root.unmount());
});

it("shows only the owner message when the member may not download models", async () => {
  models.local.status.mockResolvedValue({ ...baseStatus, allowed: false });
  const { container, root } = await render();
  expect(container.textContent).toContain("Only the server's owner can download models");
  expect(container.querySelector("button")).toBeNull();
  await act(async () => root.unmount());
});

it("explains blocked private addresses and a missing Ollama", async () => {
  models.local.status.mockResolvedValue({ ...baseStatus, privateEndpointsBlocked: true });
  let view = await render();
  expect(view.container.textContent).toContain("MCP_ALLOW_PRIVATE_ENDPOINT=true");
  await act(async () => view.root.unmount());

  models.local.status.mockResolvedValue({
    ...baseStatus,
    ollama: { reachable: false, baseUrl: baseStatus.ollama.baseUrl },
  });
  view = await render();
  expect(view.container.querySelector('a[href="https://ollama.com/download"]')).not.toBeNull();
  models.local.status.mockClear();
  await act(async () => {
    button(view.container, "Check again").click();
    await flush();
  });
  expect(models.local.status).toHaveBeenCalledTimes(1);
  await act(async () => view.root.unmount());
});

it("downloads the recommended model and connects it", async () => {
  const hardware = describedHardware({ memoryGb: 32, graphics: "nvidia", gpuMemoryGb: 12 });
  const fit = recommendModels(toRecommendInput(hardware)).recommended;
  if (!fit) throw new Error("expected a recommendation");
  models.local.status.mockResolvedValue({ ...baseStatus, hardware });
  models.local.install.mockImplementation(async () =>
    (async function* () {
      yield { type: "progress", status: "pulling", fraction: 0.5 };
      yield {
        type: "done",
        modelName: "lares-model",
        baseUrl: baseStatus.ollama.baseUrl,
        modelId: fit.model.id,
        contextWindow: fit.contextWindow,
      };
    })(),
  );
  const { container, root, onConnected } = await render();
  expect(container.textContent).toContain("32 GB memory");
  await act(async () => {
    button(container, "Download and use").click();
    await flush();
  });
  expect(models.local.install).toHaveBeenCalledWith(
    {
      modelId: fit.model.id,
      contextWindow: fit.contextWindow,
      fallbacks: expect.any(Array),
    },
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(models.connect).toHaveBeenCalledWith(
    expect.objectContaining({
      provider: OPENAI_COMPATIBLE_PROVIDER_ID,
      baseUrl: baseStatus.ollama.baseUrl,
      modelId: "lares-model",
      contextWindow: fit.contextWindow,
      maxTokens: Math.min(8192, Math.floor(fit.contextWindow / 4)),
      reasoning: fit.model.reasoning,
      supportsImages: fit.model.vision,
      label: "This computer",
      credentialId: null,
      makeDefault: true,
    }),
  );
  expect(onConnected).toHaveBeenCalledWith({
    provider: OPENAI_COMPATIBLE_PROVIDER_ID,
    modelId: "lares-model",
    credentialId: "cred-1",
  });
  await act(async () => root.unmount());
});

it("shows a failed download and offers another try", async () => {
  models.local.status.mockResolvedValue({
    ...baseStatus,
    hardware: describedHardware({ memoryGb: 32, graphics: "apple", gpuMemoryGb: 8 }),
  });
  models.local.install.mockRejectedValue(new Error("disk full"));
  const { container, root, onConnected } = await render();
  await act(async () => {
    button(container, "Download and use").click();
    await flush();
  });
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  expect(button(container, "Try again")).toBeTruthy();
  expect(onConnected).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

it("connects the smaller model the server fell back to when the first was too slow", async () => {
  const hardware = describedHardware({ memoryGb: 16, graphics: "none", gpuMemoryGb: 8 });
  const recommendation = recommendModels(toRecommendInput(hardware));
  const first = recommendation.recommended;
  const smaller = recommendation.fits.find((fit) => fit.model.id !== first?.model.id);
  if (!first || !smaller) throw new Error("expected two models");
  models.local.status.mockResolvedValue({ ...baseStatus, hardware });
  models.local.install.mockImplementation(async () =>
    (async function* () {
      yield { type: "stepdown", from: first.model.id, to: smaller.model.id, tokensPerSecond: 3 };
      yield {
        type: "done",
        modelName: "lares-small",
        baseUrl: baseStatus.ollama.baseUrl,
        modelId: smaller.model.id,
        contextWindow: smaller.contextWindow,
      };
    })(),
  );
  const { container, root, onConnected } = await render();
  await act(async () => {
    button(container, "Download and use").click();
    await flush();
  });
  expect(models.connect).toHaveBeenCalledWith(
    expect.objectContaining({
      modelId: "lares-small",
      contextWindow: smaller.contextWindow,
      reasoning: smaller.model.reasoning,
    }),
  );
  expect(onConnected).toHaveBeenCalled();
  await act(async () => root.unmount());
});

const GIB = 1024 ** 3;

function selectedRow(container: HTMLElement) {
  return container.querySelector('[data-slot="radio-group-item"][data-checked]')?.closest("label")
    ?.textContent;
}

it("pre-selects an installed model that fits instead of suggesting a download", async () => {
  const hardware = describedHardware({ memoryGb: 16, graphics: "nvidia", gpuMemoryGb: 8 });
  models.local.status.mockResolvedValue({
    ...baseStatus,
    hardware,
    installedModels: ["llama3.1:8b", "nomic-embed-text:latest", "llama3.1:70b"],
    installedDetails: [
      { name: "llama3.1:8b", sizeBytes: 4.9e9, parameterSize: "8.0B" },
      { name: "nomic-embed-text:latest", sizeBytes: 2.7e8 },
      { name: "llama3.1:70b", sizeBytes: 40e9, parameterSize: "70.6B" },
    ],
  });
  models.local.install.mockImplementation(async () =>
    (async function* () {
      yield {
        type: "done",
        modelName: "lares-llama3.1-8b:16k",
        baseUrl: baseStatus.ollama.baseUrl,
        modelId: "llama3.1:8b",
        contextWindow: 16_384,
      };
    })(),
  );
  const { container, root, onConnected } = await render();
  expect(container.textContent).toContain("Already on this computer");
  expect(container.textContent).not.toContain("Recommended");
  expect(container.textContent).toContain(`${(4.9e9 / GIB).toFixed(1)} GB`);
  expect(container.textContent).toContain("llama3.1:70b");
  expect(container.textContent).toContain("Too big, likely very slow");
  expect(container.textContent).not.toContain("nomic-embed-text");
  expect(selectedRow(container)).toContain("llama3.1:8b");
  expect(selectedRow(container)).toContain("Already on this computer");
  await act(async () => {
    button(container, "Use this model").click();
    await flush();
  });
  expect(models.local.install).toHaveBeenCalledWith(
    expect.objectContaining({ modelId: "llama3.1:8b", fallbacks: [] }),
    expect.anything(),
  );
  expect(models.connect).toHaveBeenCalledWith(
    expect.objectContaining({ modelId: "lares-llama3.1-8b:16k", contextWindow: 16_384 }),
  );
  expect(onConnected).toHaveBeenCalled();
  await act(async () => root.unmount());
});

it("still recommends a download when the installed model is much weaker", async () => {
  const hardware = describedHardware({ memoryGb: 64, graphics: "nvidia", gpuMemoryGb: 24 });
  models.local.status.mockResolvedValue({
    ...baseStatus,
    hardware,
    installedModels: ["qwen3:4b"],
  });
  const { container, root } = await render();
  expect(container.textContent).toContain("Recommended");
  expect(container.textContent).not.toContain("Already on this computer");
  expect(button(container, "Download and use")).toBeTruthy();
  await act(async () => root.unmount());
});
