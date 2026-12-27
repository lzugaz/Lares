import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAlwaysOn } from "./always-on.js";
import type { LidResult } from "./lid-setting.js";
import type { SignInStatus } from "./start-at-sign-in.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "always-on-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

function setup(over: { own?: boolean; entry?: SignInStatus } = {}) {
  const system = {
    runsHere: true,
    held: false,
    holds: true,
    entry: over.entry ?? ("off" as SignInStatus),
    allowsEntry: true,
    lidKept: false,
    lidResult: "kept" as LidResult,
  };
  const confirm = vi.fn(async () => true);
  const changed = vi.fn();
  const create = () =>
    createAlwaysOn({
      dir,
      runsHere: () => system.runsHere,
      hold: {
        start: () => {
          system.held = system.holds;
          return system.holds;
        },
        stop: () => {
          system.held = false;
        },
      },
      signIn: {
        own: over.own ?? true,
        read: async () => system.entry,
        set: async (on) => {
          system.entry = !on ? "off" : system.allowsEntry ? "on" : "blocked";
        },
      },
      lid: {
        keep: async () => {
          system.lidKept = system.lidResult === "kept";
          return system.lidResult;
        },
        restore: async () => {
          system.lidKept = false;
          return true;
        },
      },
      hasLid: async () => true,
      onBattery: () => false,
      confirm,
      changed,
    });
  return { system, create, alwaysOn: create(), confirm, changed };
}

describe("always on", () => {
  it("is off until turned on, and off again takes everything back", async () => {
    const { system, alwaysOn, confirm, changed } = setup();
    expect(await alwaysOn.refresh()).toMatchObject({ enabled: false, problem: null });
    expect(system).toMatchObject({ held: false, entry: "off", lidKept: false });
    expect(alwaysOn.keepsRunning()).toBe(false);

    expect(await alwaysOn.set(true)).toMatchObject({ enabled: true, lid: "kept" });
    expect(system).toMatchObject({ held: true, entry: "on", lidKept: true });
    expect(alwaysOn.keepsRunning()).toBe(true);

    await alwaysOn.set(false);
    expect(system).toMatchObject({ held: false, entry: "off", lidKept: false });
    await alwaysOn.set(true);
    expect(confirm).toHaveBeenCalledOnce();
    expect(changed).toHaveBeenCalledTimes(4);
  });

  it("changes nothing when the person does not agree to the system setting", async () => {
    const { system, alwaysOn, confirm } = setup();
    confirm.mockResolvedValueOnce(false);
    await alwaysOn.refresh();
    expect(await alwaysOn.set(true)).toMatchObject({ enabled: false });
    expect(system).toMatchObject({ held: false, entry: "off", lidKept: false });
  });

  it("comes back the same way after a restart", async () => {
    const { system, create, alwaysOn } = setup();
    await alwaysOn.set(true);
    system.held = false;
    expect(await create().refresh()).toMatchObject({ enabled: true });
    expect(system).toMatchObject({ held: true, entry: "on" });
  });

  it.each([
    ["hold", { holds: false }],
    ["signIn", { allowsEntry: false }],
  ] as const)("says so instead of showing on when the %s is refused", async (problem, refusal) => {
    const { system, alwaysOn } = setup();
    Object.assign(system, refusal);
    expect(await alwaysOn.set(true)).toMatchObject({ enabled: false, problem });
    expect(system).toMatchObject({ held: false, entry: "off", lidKept: false });
  });

  it("turns itself off when sign-in start is switched off outside Lares", async () => {
    const { system, create, alwaysOn } = setup();
    await alwaysOn.set(true);
    system.entry = "blocked";
    expect(await create().refresh()).toMatchObject({ enabled: false, problem: "signIn" });
  });

  it("stays on, and says so, when only the lid change is refused", async () => {
    const { system, alwaysOn } = setup();
    system.lidResult = "refused";
    expect(await alwaysOn.set(true)).toMatchObject({ enabled: true, lid: "refused" });
  });

  it("removes a sign-in entry it added, never one the person had", async () => {
    const added = setup({ own: false });
    await added.alwaysOn.set(true);
    await added.alwaysOn.set(false);
    expect(added.system.entry).toBe("off");

    const theirs = setup({ own: false, entry: "on" });
    await theirs.alwaysOn.set(true);
    await theirs.alwaysOn.set(false);
    expect(theirs.system.entry).toBe("on");
  });

  it("lets go while Lares runs on another server, and takes hold again on return", async () => {
    const { system, alwaysOn } = setup();
    await alwaysOn.set(true);
    system.runsHere = false;
    expect(await alwaysOn.refresh()).toBeNull();
    expect(system).toMatchObject({ held: false, entry: "off", lidKept: false });
    system.runsHere = true;
    expect(await alwaysOn.refresh()).toMatchObject({ enabled: true });
    expect(system.held).toBe(true);
  });

  it("takes back what it changed when the settings file is lost", async () => {
    const { system, create, alwaysOn } = setup();
    await alwaysOn.set(true);
    await rm(path.join(dir, "always-on.json"));
    expect(await create().refresh()).toMatchObject({ enabled: false });
    expect(system).toMatchObject({ entry: "off", lidKept: false });
  });
});
