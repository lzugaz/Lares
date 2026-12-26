import { randomUUID } from "node:crypto";
import { deadlineSignal } from "@lares/core";
import { bestEffort } from "@lares/logging";
import { HOST_COMPUTER_DEVICE_ID } from "../computers/host/host-computer-device.js";
import { hasScreenControl } from "../computers/host/user-computer-tools.js";
import type { HostScreenApps, HostScreenFailure } from "../computers/screens/host-screen.js";
import { servedLocally } from "../models/endpoints/openai-compatible-url.js";
import { SCREEN_HELPER_READY_PROMPT, screenHelperInstructions } from "./screen-helper.prompt.js";
import { SCREEN_HELPER_QUICK_TOOLS } from "./screen-helper.tool-definition.js";
import { connection, HELPER_ID, HelperStopped } from "./screen-helper-computer.js";
import type { Scope, ScreenHelperDeps } from "./screen-helper-model.js";
import { approvalFor, modelFor, quickModel, usageRecorder } from "./screen-helper-model.js";

/** Long enough for a model to be loaded from disk. */
const PREPARE_MS = 60_000;

/**
 * Has a model on the person's own hardware loaded, with the helper's instructions already read,
 * while they are still talking. A hosted model is left alone: it is ready, and asking it costs.
 */
export async function prepareScreenHelper(
  deps: ScreenHelperDeps,
  scope: Scope,
  input: { deviceId: string | null },
  outer?: AbortSignal,
): Promise<void> {
  const read = new AbortController();
  const signal = AbortSignal.any([deadlineSignal(PREPARE_MS, outer), read.signal]);
  await bestEffort("prepare the screen helper's model", prepare().catch(expected));

  /** Without a model, or with a rule against it, there is nothing to have ready. */
  function expected(error: unknown) {
    if (!(error instanceof HelperStopped)) throw error;
  }

  async function prepare() {
    const deviceId = input.deviceId ?? HOST_COMPUTER_DEVICE_ID;
    const device = await deps.devices?.connected(scope.userId, deviceId);
    if (!deps.devices || device?.deviceId !== deviceId || !hasScreenControl(device.platform))
      return;
    await approvalFor(deps.prisma, scope);
    const model = quickModel(await modelFor(deps, scope));
    if (!servedLocally(model)) return;
    const computer = connection(deps.devices, scope.userId, deviceId, signal);
    const apps = await computer<HostScreenApps | HostScreenFailure>({ method: "screenApps" });
    if ("error" in apps) return;
    const id = `${HELPER_ID}:${randomUUID()}`;
    for await (const event of deps.runtime.run(
      {
        botId: HELPER_ID,
        threadId: id,
        runId: id,
        prompt: SCREEN_HELPER_READY_PROMPT,
        // The same beginning a request has, which is what the model server keeps.
        instructions: screenHelperInstructions({
          platform: device.platform === "darwin" ? "darwin" : "win32",
          installed: apps.installed,
        }),
        tools: SCREEN_HELPER_QUICK_TOOLS,
        history: [],
        model,
        allowSilentEmpty: true,
        usageOperationKind: "answer",
        onUsage: usageRecorder(deps, scope, id),
        // Its first word means everything before it was read; the answer itself is not wanted.
        onToolArguments: () => read.abort(),
        executeTool: async () => ({}),
      },
      { ...scope, operationId: id, traceId: id, signal },
    ))
      if (event.type === "text") read.abort();
  }
}
