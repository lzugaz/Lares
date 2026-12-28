import path from "node:path";
import type { DesktopAlwaysOnState } from "@lares/contracts";
import { bestEffort } from "@lares/logging";
import { readPrivateFile, writePrivateFile } from "../../setup/setup-store.js";
import type { LidResult, LidSetting } from "./lid-setting.js";
import type { PowerHold } from "./power-hold.js";
import type { StartAtSignIn } from "./start-at-sign-in.js";

const ALWAYS_ON_FILE = "always-on.json";

type Problem = NonNullable<DesktopAlwaysOnState["problem"]>;

interface Saved {
  enabled: boolean;
  /** The person agreed to the system setting this changes. */
  confirmed?: boolean;
  /** The sign-in entry is ours to remove, where it is one the person could also have made. */
  addedSignIn?: boolean;
  /** Why the switch turned itself off. */
  problem?: Problem;
}

async function readSaved(dir: string): Promise<Saved> {
  const raw = await readPrivateFile(path.join(dir, ALWAYS_ON_FILE), 1024);
  try {
    const saved = raw ? JSON.parse(raw) : null;
    return saved && typeof saved === "object"
      ? { ...saved, enabled: saved.enabled === true }
      : { enabled: false };
  } catch {
    return { enabled: false };
  }
}

/**
 * The "Always on" switch. `refresh` makes the system match the switch and may run at any time:
 * at launch, after a server change and from the safety sweep.
 */
export function createAlwaysOn(deps: {
  dir: string;
  /** The switch only means something while Lares itself runs on this computer. */
  runsHere: () => boolean;
  hold: PowerHold;
  signIn: StartAtSignIn | null;
  /** Null where the lid setting is left alone, so closing the lid sleeps. */
  lid: LidSetting | null;
  hasLid: () => Promise<boolean>;
  onBattery: () => boolean;
  /** Asked once, before the first change to a system setting. */
  confirm: () => Promise<boolean>;
  changed: () => void;
}) {
  let current: DesktopAlwaysOnState | null = null;
  let lidPresent: Promise<boolean> | undefined;
  let lidResult: LidResult | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  const lidThere = () => {
    lidPresent ??= deps.hasLid();
    return lidPresent;
  };
  const write = (saved: Saved) =>
    writePrivateFile(path.join(deps.dir, ALWAYS_ON_FILE), `${JSON.stringify(saved)}\n`);

  async function release(saved: Saved) {
    deps.hold.stop();
    lidResult = undefined;
    const { signIn } = deps;
    if (signIn && (signIn.own || saved.addedSignIn)) {
      if ((await signIn.read()) !== "off") await signIn.set(false);
      if (saved.addedSignIn) {
        saved.addedSignIn = false;
        await write(saved);
      }
    }
    await deps.lid?.restore();
  }

  async function startsAtSignIn(saved: Saved, force: boolean) {
    const { signIn } = deps;
    if (!signIn) return true;
    const status = await signIn.read();
    if (status === "on") return true;
    // Turned off by the person or the system: only a fresh press of the switch overrides that.
    if (status === "blocked" && !force) return false;
    if (!signIn.own) {
      saved.addedSignIn = true;
      await write(saved);
    }
    await signIn.set(true);
    return (await signIn.read()) === "on";
  }

  async function apply(force: boolean) {
    const saved = await readSaved(deps.dir);
    if (!saved.enabled || !deps.runsHere()) return release(saved);
    const failed = !deps.hold.start()
      ? "hold"
      : !(await startsAtSignIn(saved, force))
        ? "signIn"
        : null;
    if (failed) {
      saved.enabled = false;
      saved.problem = failed;
      await write(saved);
      return release(saved);
    }
    if (deps.lid && (await lidThere())) lidResult = await deps.lid.keep(force);
  }

  async function snapshot(): Promise<DesktopAlwaysOnState | null> {
    if (!deps.runsHere()) return null;
    const saved = await readSaved(deps.dir);
    const lid = !(await lidThere())
      ? "none"
      : lidResult === "refused"
        ? "refused"
        : !deps.lid || lidResult === "changed"
          ? "sleeps"
          : "kept";
    return {
      enabled: saved.enabled,
      lid,
      onBattery: deps.onBattery(),
      problem: saved.problem ?? null,
    };
  }

  /** One change to the system at a time; the page hears of anything that differs. */
  function run(force: boolean): Promise<DesktopAlwaysOnState | null> {
    const next = queue.then(async () => {
      await bestEffort("apply Always on", apply(force));
      const state = await snapshot();
      if (JSON.stringify(state) !== JSON.stringify(current)) {
        current = state;
        deps.changed();
      }
      return state;
    });
    queue = bestEffort("read Always on", next);
    return next;
  }

  return {
    refresh: () => run(false),
    /** The last applied state, for menus that cannot wait. */
    current: () => current,
    async state() {
      await queue;
      return current;
    },
    /** True while closing the last window must not quit Lares. */
    keepsRunning: () => current?.enabled === true,
    async set(enabled: boolean) {
      if (!deps.runsHere()) return null;
      const saved = await readSaved(deps.dir);
      if (enabled && !saved.confirmed && deps.lid && (await lidThere())) {
        if (!(await deps.confirm())) return current;
        saved.confirmed = true;
      }
      await write({ ...saved, enabled, problem: undefined });
      return run(enabled);
    },
  };
}

export type AlwaysOn = ReturnType<typeof createAlwaysOn>;
