// @vitest-environment jsdom

import { flush } from "@lares/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dismissedModelSuggestions } from "../../lib/models/dismissed-model-suggestions";
import { describedHardware } from "./local-hardware";

const models = vi.hoisted(() => ({ local: { status: vi.fn() } }));

vi.mock("../../lib/query/rpc", () => {
  const rpc = { models };
  return { selectedSpaceId: () => "space-1", rpc, rpcForSpace: () => rpc };
});

import { LocalModelSuggestion } from "./local-model-suggestion";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  dismissedModelSuggestions.set([]);
  models.local.status.mockReset().mockResolvedValue({
    allowed: true,
    privateEndpointsBlocked: false,
    ollama: { reachable: true, baseUrl: "http://127.0.0.1:11434/v1" },
    hardware: describedHardware({ memoryGb: 32, graphics: "apple", gpuMemoryGb: 8 }),
    installedModels: [],
    kvCacheType: "f16",
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

async function render(currentModel: string, onAccept = vi.fn()) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <LocalModelSuggestion currentModel={currentModel} onAccept={onAccept} />
      </QueryClientProvider>,
    );
  });
  for (let attempt = 0; attempt < 20 && container.textContent === ""; attempt += 1)
    await act(async () => flush());
  return { container, root, onAccept };
}

it("offers a newer model with its reason, starts it on click, and stays hidden once dismissed", async () => {
  const { container, root, onAccept } = await render("lares-qwen3-8b:32k");
  expect(container.textContent).toContain("newer, stronger model");
  const [accept, dismiss] = [...container.querySelectorAll("button")];
  await act(async () => accept?.click());
  expect(onAccept).toHaveBeenCalledWith(expect.stringMatching(/^qwen3\.[56]:/));
  await act(async () => dismiss?.click());
  expect(container.textContent).toBe("");
  expect(dismissedModelSuggestions.get()).toHaveLength(1);
  await act(async () => root.unmount());
});

it("says nothing for a model outside the catalog", async () => {
  const { container, root } = await render("llama3.1:8b");
  await act(async () => flush());
  expect(container.textContent).toBe("");
  await act(async () => root.unmount());
});
