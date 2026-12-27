// The website's Updates page reads CHANGELOG.md, which also keeps the history Lares was built from
// under higher version numbers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isUnreleased, ownReleases } from "../../site/tools/own-releases.mjs";

test("the Updates page stops where the version numbers go back up", () => {
  const listed = ["0.2.0", "0.1.10", "0.1.9", "0.23.0", "0.22.0", "0.1.0"];
  assert.deepEqual(
    ownReleases(listed.map((version) => ({ version }))).map(({ version }) => version),
    ["0.2.0", "0.1.10", "0.1.9"],
  );
});

test("the Updates page holds back versions newer than the latest release", () => {
  const listed = ["0.1.14", "0.1.13", "0.1.12", "0.1.9"];
  const heldBack = (latest) => listed.filter((version) => isUnreleased(version, latest));
  assert.deepEqual(heldBack("0.1.12"), ["0.1.14", "0.1.13"]);
  assert.deepEqual(heldBack("0.1.14"), []);
  assert.deepEqual(heldBack(null), []);
});
