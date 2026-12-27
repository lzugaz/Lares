/** A server call the phone app makes must be one a paired computer forwards, or it fails away from home. */
import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { appContract } from "@lares/contracts";
import { PHONE_RPC_PROCEDURES } from "@lares/relay-protocol";
import { expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function procedures(node: object, prefix: string[] = []): string[] {
  if ("~orpc" in node) return [prefix.join("/")];
  return Object.entries(node).flatMap(([name, child]) => procedures(child, [...prefix, name]));
}

it("forwards every server call the phone app makes", () => {
  const source = globSync("{app,lib,components}/**/*.{ts,tsx}", { cwd: root })
    .filter((file) => !file.includes(".test."))
    .map((file) => readFileSync(path.join(root, file), "utf8"))
    .join("\n");
  const used = procedures(appContract).filter((name) => source.includes(`"${name}"`));
  expect(used.filter((name) => !PHONE_RPC_PROCEDURES.includes(name))).toEqual([]);
  expect(used.length).toBeGreaterThan(40);
});
