import type { ScreenHelperProblem } from "@lares/contracts";
import { getLogger } from "@lares/logging";
import type { HostComputerRequest } from "../computers/host/host-computer-protocol.js";
import type { UserDeviceGateway } from "../computers/host/user-device-protocol.js";
import type { HostScreenFailure } from "../computers/screens/host-screen.js";
import { SCREEN_DRIVER_BLOCKED_MESSAGE } from "../computers/screens/host-screen.js";
import {
  DISCONNECTED_MESSAGE,
  UserDeviceOfflineError,
} from "../devices/transport/desktop-forwarding.js";

/** Requests to the computer carry this in place of a bot: no bot takes part. */
export const HELPER_ID = "screen-helper";

/** Ends a request with a problem the box has words, and often a button, for. */
export class HelperStopped extends Error {
  constructor(
    readonly problem: ScreenHelperProblem,
    readonly detail?: string,
  ) {
    super(problem);
  }
}
export class HelperDeclined extends Error {}
/** One window could not be read or used; the model is told and may go on another way. */
export class ScreenUnread extends Error {}

const FROM_COMPUTER: Record<string, ScreenHelperProblem> = {
  permission: "permission",
  locked: "locked",
  setup: "setup",
  "no-window": "no_window",
  "no-field": "no_field",
  "not-opened": "not_opened",
  blocked: "screen_blocked",
  admin: "admin_window",
  "not-front": "not_front",
  "no-browser": "no_browser",
  "no-effect": "no_effect",
};

export function stopped(failure: HostScreenFailure): HelperStopped {
  const problem = failure.problem && FROM_COMPUTER[failure.problem];
  return new HelperStopped(problem ?? "failed", problem ? undefined : failure.error);
}

type ScreenRequest = HostComputerRequest extends infer Request
  ? Request extends { method: "screenRun" | "screenApps" | "screenObserve" | "screenAct" }
    ? Omit<Request, "botId" | "runId">
    : never
  : never;
export type Computer = <T>(request: ScreenRequest) => Promise<T>;

export function connection(
  devices: Pick<UserDeviceGateway, "request">,
  userId: string,
  deviceId: string,
  signal: AbortSignal,
): Computer {
  return async <T>(request: ScreenRequest) => {
    let result: { value: T } | undefined;
    const full = { ...request, botId: HELPER_ID } as HostComputerRequest;
    try {
      for await (const value of devices.request<T>(userId, full, signal, deviceId))
        result = { value };
    } catch (error) {
      signal.throwIfAborted();
      const message = error instanceof Error ? error.message : "";
      if (error instanceof UserDeviceOfflineError || message === DISCONNECTED_MESSAGE)
        throw new HelperStopped("computer");
      if (request.method === "screenObserve" || request.method === "screenAct") {
        // Nothing the model tries reads this window, so the person is told what is in the way.
        if (message === SCREEN_DRIVER_BLOCKED_MESSAGE) throw new HelperStopped("screen_blocked");
        throw new ScreenUnread(message);
      }
      // It was connected a moment ago, so this is a desktop app from before these requests.
      getLogger().warn("screen_helper.computer_refused", { error });
      throw new HelperStopped("update");
    }
    if (!result) throw new HelperStopped("computer");
    return result.value;
  };
}
