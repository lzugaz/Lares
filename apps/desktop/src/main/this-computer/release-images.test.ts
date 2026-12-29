import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { removeOldDockerImages, removeOldVmImages } from "./release-images.js";

const APP = "ghcr.io/lzugaz/lares/app";
const COMPUTER = "ghcr.io/lzugaz/lares/computer";
const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });

/** A Docker that holds the given tags and containers, and records what was removed. */
function docker(input: {
  tags: Record<string, string[]>;
  inUse?: string[];
  running?: boolean;
  containers?: string;
  refuses?: string[];
}) {
  const calls: string[][] = [];
  const removed: string[] = [];
  const run = async (args: string[]) => {
    calls.push(args);
    const last = args.at(-1) ?? "";
    if (args[0] === "ps" && args.includes("-q") && !args.includes("-a"))
      return ok(input.running === false ? "" : "abc123\n");
    if (args[0] === "ps" && args.includes("-q"))
      return ok(input.inUse?.includes(last.replace("ancestor=", "")) ? "def456\n" : "");
    if (args[0] === "ps") return ok(input.containers ?? `lares-desktop\t\t${APP}:v0.1.18\n`);
    if (args[1] === "ls") return ok((input.tags[args[2] ?? ""] ?? []).join("\n"));
    if (input.refuses?.includes(last)) return { code: 1, stdout: "", stderr: "in use" };
    removed.push(last);
    return ok();
  };
  return { run, calls, removed };
}

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "release-images-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const tags = {
  [APP]: ["v0.1.15", "v0.1.16", "v0.1.17", "v0.1.18", "v0.1.19", "latest", "sha-abc", "<none>"],
  [COMPUTER]: ["v0.1.16", "v0.1.17", "v0.1.18"],
};

describe("removeOldDockerImages", () => {
  it("clears the pile but keeps the running release, the one before it and anything else", async () => {
    const fake = docker({ tags });
    await removeOldDockerImages({ tag: "v0.1.18", dir, docker: fake.run });
    expect(fake.removed).toEqual([`${APP}:v0.1.15`, `${APP}:v0.1.16`, `${COMPUTER}:v0.1.16`]);
    // Never a prune, never forced, never a volume.
    const text = fake.calls.map((call) => call.join(" ")).join("\n");
    expect(text).not.toMatch(/prune|--force| -f |volume/);
  });

  it("keeps the release that really ran before, even when a newer one was only downloaded", async () => {
    await removeOldDockerImages({ tag: "v0.1.16", dir, docker: docker({ tags: {} }).run });
    const fake = docker({ tags });
    await removeOldDockerImages({ tag: "v0.1.18", dir, docker: fake.run });
    expect(fake.removed).toContain(`${APP}:v0.1.17`);
    expect(fake.removed).not.toContain(`${APP}:v0.1.16`);
    // Running it again, as after an interrupted cleanup, decides the same.
    const again = docker({ tags });
    await removeOldDockerImages({ tag: "v0.1.18", dir, docker: again.run });
    expect(again.removed).toEqual(fake.removed);
  });

  it("leaves an image a container uses and carries on past one Docker refuses", async () => {
    const fake = docker({
      tags,
      inUse: [`${APP}:v0.1.15`],
      refuses: [`${APP}:v0.1.16`],
    });
    await removeOldDockerImages({ tag: "v0.1.18", dir, docker: fake.run });
    expect(fake.removed).toEqual([`${COMPUTER}:v0.1.16`]);
  });

  it("does nothing until the release is running, or beside another Lares install", async () => {
    for (const fake of [
      docker({ tags, running: false }),
      docker({ tags, containers: `lares\t\t${APP}:v0.1.15\n` }),
    ]) {
      await removeOldDockerImages({ tag: "v0.1.18", dir, docker: fake.run });
      expect(fake.removed).toEqual([]);
    }
  });

  it("is not stopped by the person's other containers or by Lares computers", async () => {
    const fake = docker({
      tags,
      containers: `shop\t\tnginx:1\n\ttrue\t${COMPUTER}:v0.1.16\n\t\tredis:7\n`,
    });
    await removeOldDockerImages({ tag: "v0.1.18", dir, docker: fake.run });
    expect(fake.removed).toContain(`${APP}:v0.1.15`);
  });
});

describe("removeOldVmImages", () => {
  const references = [
    `${COMPUTER}:v0.1.15`,
    `${COMPUTER}:v0.1.16`,
    `${COMPUTER}:v0.1.17`,
    `${COMPUTER}:v0.1.18`,
    "postgres:16",
  ];
  function runtime(containers: unknown[]) {
    const removed: string[] = [];
    const cli = async (args: string[]) => {
      if (args[0] === "list") return ok(JSON.stringify(containers));
      if (args[1] === "list") return ok(references.join("\n"));
      removed.push(args.at(-1) ?? "");
      return ok();
    };
    return { cli, removed };
  }

  it("removes only old Lares images no VM was made from", async () => {
    const fake = runtime([{ configuration: { image: { reference: `${COMPUTER}:v0.1.16` } } }]);
    await removeOldVmImages({ tag: "v0.1.18", dir, cli: fake.cli });
    expect(fake.removed).toEqual([`${COMPUTER}:v0.1.15`]);
  });

  it("removes nothing when a VM does not say which image it uses", async () => {
    const fake = runtime([{ configuration: {} }]);
    await removeOldVmImages({ tag: "v0.1.18", dir, cli: fake.cli });
    expect(fake.removed).toEqual([]);
  });
});
