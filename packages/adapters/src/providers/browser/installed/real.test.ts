import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { createInstalledBrowser } from "./installed-browser.js";

it("opens a visible, sandboxed browser as the app does", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "real-"));
  await mkdir(path.join(root, "work"));
  const browser = createInstalledBrowser({
    profiles: path.join(root, "profiles"),
    helper: fileURLToPath(new URL("../../../../../../infra/sandboxes/computer/lares-page-browser", import.meta.url)),
  });
  const run = async (request: any) => {
    const at = Date.now();
    const page = await browser.run({ profile: "p", session: "s", workspace: path.join(root, "work"), signal: new AbortController().signal }, request);
    console.log("REAL", request.command, `${Date.now() - at}ms`, JSON.stringify({ ok: page.ok, title: page.title, url: page.url, error: (page as any).error, elements: page.elements?.length }));
    return page;
  };
  const first = await run({ command: "navigate", url: "https://example.com/" });
  for (const url of [
    "https://myamericangoods.com/products/24-18-end-grain-cutting-board",
    "https://www.amazon.com/s?k=cutting+board",
    "https://www.target.com/s?searchTerm=cutting+board",
    "https://www.walmart.com/search?q=cutting+board",
    "https://www.google.com/search?q=cutting+board",
  ]) {
    const page = await run({ command: "navigate", url });
    console.log("TREE", (page.tree ?? "").replace(/\s+/g, " ").slice(0, 500));
    console.log("CARTS", JSON.stringify(page.elements?.filter((element) => /cart|walnut|buy/i.test(element.name)).slice(0, 6)));
  }
  await browser.close();
  expect(first).toMatchObject({ ok: true });
}, 180_000);
