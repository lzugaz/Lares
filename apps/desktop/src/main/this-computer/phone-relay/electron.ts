import os from "node:os";
import { bestEffort } from "@lares/logging";
import { powerMonitor } from "electron";
import { deviceTokenCipher } from "../../auth/device-token-cipher.js";
import { desktop } from "../../desktop-state.js";
import { detectLanIpv4 } from "../phone-access.js";
import { PhoneRelayService } from "./service.js";
import { RelayStore } from "./store.js";

const SESSION_TIMEOUT_MS = 10_000;

async function sessionIdOf(token: string): Promise<string | null> {
  const origin = new URL(desktop.localStack.webUrl()).origin;
  const response = await bestEffort(
    "look up the paired phone's session",
    fetch(`${origin}/api/auth/get-session`, {
      headers: { authorization: `Bearer ${token}` },
      redirect: "error",
      signal: AbortSignal.timeout(SESSION_TIMEOUT_MS),
    }),
  );
  if (!response?.ok) return null;
  const body = (await response.json()) as { session?: { id?: unknown } } | null;
  return typeof body?.session?.id === "string" ? body.session.id : null;
}

export function createPhoneRelayService(stackDir: string): PhoneRelayService {
  const service = new PhoneRelayService({
    store: new RelayStore(stackDir, deviceTokenCipher()),
    webPort: () => Number(new URL(desktop.localStack.webUrl()).port || 80),
    lanAddresses: () => {
      const address = detectLanIpv4(os.networkInterfaces());
      return address ? [address] : [];
    },
    sessionIdOf,
  });
  powerMonitor.on("resume", () => service.resume());
  return service;
}
