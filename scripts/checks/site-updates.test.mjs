// The website's Updates page reads CHANGELOG.md, which also keeps the history Lares was built from
// under higher version numbers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ownReleases } from "../../site/tools/own-releases.mjs";

test("the Updates page stops where the version numbers go back up", () => {
  const listed = ["0.2.0", "0.1.10", "0.1.9", "0.23.0", "0.22.0", "0.1.0"];
  assert.deepEqual(
    ownReleases(listed.map((version) => ({ version }))).map(({ version }) => version),
    ["0.2.0", "0.1.10", "0.1.9"],
  );
});
