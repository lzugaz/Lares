import os from "node:os";
import { powerMonitor } from "electron";
import { deviceTokenCipher } from "../../auth/device-token-cipher.js";
import { desktop } from "../../desktop-state.js";
import { detectLanIpv4 } from "../phone-access.js";
import { PhoneRelayService } from "./service.js";
import { sessionLookup } from "./session-check.js";
import { RelayStore } from "./store.js";

export function createPhoneRelayService(stackDir: string): PhoneRelayService {
  const service = new PhoneRelayService({
    store: new RelayStore(stackDir, deviceTokenCipher()),
    webPort: () => Number(new URL(desktop.localStack.webUrl()).port || 80),
    lanAddresses: () => {
      const address = detectLanIpv4(os.networkInterfaces());
      return address ? [address] : [];
    },
    ...sessionLookup(() => new URL(desktop.localStack.webUrl()).origin),
  });
  powerMonitor.on("resume", () => service.resume());
  return service;
}
