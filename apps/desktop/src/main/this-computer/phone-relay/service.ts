/** Runs the computer's endpoint while the setting is Away from home, and ends it when it is not. */
import type { DesktopPhoneAccessConfig, PairingComputer } from "@lares/contracts";
import { DEFAULT_PHONE_RELAY_URL } from "@lares/contracts";
import { bestEffort } from "@lares/logging";
import type { PhoneHostOptions } from "./host.js";
import { PhoneHost } from "./host.js";
import { relayReachable } from "./reach.js";
import type { RelayStore } from "./store.js";
import { newRelayIdentity } from "./store.js";

interface PhoneRelayDeps {
  store: RelayStore;
  webPort: PhoneHostOptions["webPort"];
  lanAddresses: PhoneHostOptions["lanAddresses"];
  sessionIdOf: PhoneHostOptions["sessionIdOf"];
  sessionGone: PhoneHostOptions["sessionGone"];
}

export class PhoneRelayService {
  private host: PhoneHost | null = null;
  private relayUrl = "";
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: PhoneRelayDeps) {}

  available() {
    return this.deps.store.available();
  }

  /** Asked before Away from home is turned on, so a relay that is not there is said at once. */
  reachable(relayUrl = DEFAULT_PHONE_RELAY_URL): Promise<boolean> {
    return relayReachable(relayUrl);
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task, task);
    this.queue = bestEffort("phone relay change", result);
    return result;
  }

  apply(config: DesktopPhoneAccessConfig): Promise<void> {
    return this.run(async () => {
      if (config.mode !== "relay") {
        this.host?.stop();
        this.host = null;
        // Off means off: the keys go too, so no earlier phone or code works again.
        await this.deps.store.forget();
        return;
      }
      const relayUrl = config.relayUrl ?? DEFAULT_PHONE_RELAY_URL;
      if (this.host && relayUrl === this.relayUrl) return;
      this.host?.stop();
      this.host = null;
      if (!(await this.deps.store.available())) return;
      let identity = await this.deps.store.load();
      if (!identity) {
        identity = newRelayIdentity();
        await this.deps.store.save(identity);
      }
      const host = new PhoneHost({
        ...this.deps,
        identity,
        relayUrl,
        save: (next) => this.deps.store.save(next),
      });
      await host.start();
      this.host = host;
      this.relayUrl = relayUrl;
    });
  }

  offerPairing(): Promise<PairingComputer | null> {
    return this.run(async () => this.host?.offerPairing() ?? null);
  }

  revoke(sessionId?: string): Promise<void> {
    return this.run(async () => this.host?.revoke(sessionId));
  }

  /** The computer woke, so the old connection to the relay may be gone. */
  resume() {
    this.host?.reconnect();
  }
}
