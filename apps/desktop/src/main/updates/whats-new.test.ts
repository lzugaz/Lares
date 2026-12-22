import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWhatsNew } from "./whats-new.js";

vi.mock("electron", () => ({ ipcMain: {} }));

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "lares-whats-new-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const launch = (version: string, setUpBefore = true, packaged = true) =>
  createWhatsNew(dir, { version, packaged }, setUpBefore);

describe("what's new after an update", () => {
  it("shows nothing on a fresh install, then shows the next update", async () => {
    expect((await launch("0.1.6", false)).pending()).toBeNull();
    expect((await launch("0.1.6")).pending()).toBeNull();
    expect((await launch("0.1.7")).pending()).toBe("0.1.7");
  });

  it("shows an update from a release that kept no record", async () => {
    expect((await launch("0.1.6")).pending()).toBe("0.1.6");
  });

  it("shows an upgrade until it is dismissed, then never again", async () => {
    await (await launch("0.1.6")).seen();
    expect((await launch("0.1.10")).pending()).toBe("0.1.10");
    const undismissed = await launch("0.1.10");
    expect(undismissed.pending()).toBe("0.1.10");
    await undismissed.seen();
    expect(undismissed.pending()).toBeNull();
    expect((await launch("0.1.10")).pending()).toBeNull();
  });

  it("shows nothing after a downgrade, or on returning to a seen version", async () => {
    await (await launch("0.2.0")).seen();
    expect((await launch("0.1.6")).pending()).toBeNull();
    expect((await launch("0.2.0")).pending()).toBeNull();
  });

  it("shows nothing in a build that cannot update", async () => {
    expect((await launch("0.1.6", true, false)).pending()).toBeNull();
  });
});
