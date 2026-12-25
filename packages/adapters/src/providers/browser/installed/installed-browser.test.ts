import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PageBrowserResult } from "@lares/adapter-kit";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { HostBrowser, HostBrowserCommand } from "../../../computers/host/host-browser.js";
import { createInstalledBrowser } from "./installed-browser.js";

const executablePath = [
  process.env.CHROME_PATH,
  "/usr/bin/google-chrome",
  "/opt/google/chrome/chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
].find((file): file is string => Boolean(file && existsSync(file)));

const PAGES: Record<string, string> = {
  "/account": "<title>Account</title><script>document.write(document.cookie)</script>",
  "/shop": `<title>Boards</title><h1>Cutting board</h1>
    <label>Wood <select id="wood"><option value="m">Maple</option><option value="w">Walnut</option></select></label>
    <label>Engraving <input id="text"></label>
    <button onclick="fetch('/cart?wood='+wood.value+'&text='+encodeURIComponent(text.value)).then(()=>location='/checkout')">Add to cart</button>
    <a href="/checkout" target="_blank">Open checkout</a><a href="/receipt.txt" download>Receipt</a>`,
  "/checkout": `<title>Checkout</title>
    <script>window.__laresPurchase={purchaseAt:()=>({purchase:null}),paymentPage:()=>({purchase:null})}</script>
    <h1>Checkout</h1><p>Order total: $364.99</p>
    <label>Card number <input autocomplete="cc-number" value="4242 4242 4242 4242"></label>
    <label>Password <input type="password" value="hunter2"></label>
    <label>Name <input id="name" value="Sam"></label>
    <button onclick="fetch('/pay',{method:'POST'}).then(()=>document.body.append('Paid'))">Place order</button>`,
};

let root: string;
let server: Server;
let site: string;
let browser: HostBrowser;
const hits: string[] = [];

const run = (page: HostBrowserCommand, session = "bot", signal = new AbortController().signal) =>
  browser.run({ profile: "home", session, workspace: path.join(root, "work"), signal }, page);
const act = (...actions: Extract<HostBrowserCommand, { command: "act" }>["actions"]) =>
  run({ command: "act", actions, downloads: "Downloads" });
const ref = (page: PageBrowserResult, name: string) => {
  const found = page.elements?.find((element) => element.name.includes(name));
  if (!found) throw new Error(`No ${name} in ${JSON.stringify(page)}`);
  return found.ref;
};
const open = (address: string) => run({ command: "navigate", url: `${site}${address}` });

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "lares-installed-browser-"));
  await mkdir(path.join(root, "work"));
  server = createServer((request, response) => {
    hits.push(`${request.method} ${request.url}`);
    const page = PAGES[request.url ?? ""];
    if (request.url === "/receipt.txt")
      return response.writeHead(200, { "content-disposition": "attachment" }).end("paid");
    response.writeHead(200, { "content-type": "text/html", "set-cookie": "member=1; Max-Age=600" });
    // A shop answers a moment after the click, and the bot reads the page that follows.
    setTimeout(() => response.end(page ?? "ok"), request.url?.startsWith("/cart") ? 400 : 0);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = createInstalledBrowser({
    profiles: path.join(root, "profiles"),
    helper: fileURLToPath(
      new URL("../../../../../../infra/sandboxes/computer/lares-page-browser", import.meta.url),
    ),
    launch: { executablePath, headless: true, chromiumSandbox: false },
  });
});
afterAll(async () => {
  await browser.close();
  server.closeAllConnections();
  server.close();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

it.skipIf(!executablePath)("fills a cart and stops at the button that pays", async () => {
  const shop = await open("/shop");
  expect(shop).toMatchObject({ ok: true, title: "Boards" });
  const cart = await act(
    { kind: "fill", ref: ref(shop, "Wood"), text: "Walnut" },
    { kind: "type", ref: ref(shop, "Engraving"), text: "Ana & Leo" },
    { kind: "click", ref: ref(shop, "Add to cart") },
  );
  expect(cart).toMatchObject({ ok: true, completed: 3, title: "Checkout" });
  expect(hits).toContain("GET /cart?wood=w&text=Ana%20%26%20Leo");

  const pay = ref(cart, "Place order");
  const check = await run({ command: "purchase_check", actions: [{ kind: "click", ref: pay }] });
  expect(check).toMatchObject({ ok: true, site: new URL(site).host, purchase: { steps: [0] } });
  const buying = check.purchase as { label: string; amount: string };
  expect(buying.amount).toContain("364.99");

  expect(await act({ kind: "click", ref: pay })).toMatchObject({ ok: false, uncertain: false });
  const approval = { approved: true, site: new URL(site).host, label: buying.label };
  expect(await act({ kind: "click", ref: pay, ...approval, amount: "$1.00" })).toMatchObject({
    ok: false,
    error: expect.stringContaining("changed since"),
  });
  expect(hits).not.toContain("POST /pay");

  const paid = await act({ kind: "click", ref: pay, ...approval, amount: buying.amount });
  expect(paid).toMatchObject({ ok: true, tree: expect.stringContaining("Paid") });
  expect(hits).toContain("POST /pay");
});

it.skipIf(!executablePath)("keeps typed passwords and card numbers from the bot", async () => {
  const page = JSON.stringify(await open("/checkout"));
  expect(page).toContain("Sam");
  expect(page).not.toMatch(/hunter2|4242/);
});

it.skipIf(!executablePath)("refuses what it cannot do without touching the page", async () => {
  const page = await open("/shop");
  const field = ref(page, "Engraving");
  for (const step of [
    { kind: "click", ref: "e9999" },
    { kind: "type", ref: field, text: "x\n" },
    { kind: "saved" },
    { kind: "upload", ref: field, paths: ["../../etc/passwd"] },
  ] as const)
    expect(await act(step as never)).toMatchObject({ ok: false, uncertain: false, completed: 0 });
});

it.skipIf(!executablePath)("saves downloads, follows new tabs and keeps bots apart", async () => {
  const page = await open("/shop");
  const saved = await act({ kind: "click", ref: ref(page, "Receipt") });
  expect(saved.downloads).toEqual([{ name: "receipt.txt", path: "receipt.txt", size: 4 }]);
  await expect(readFile(path.join(root, "work/Downloads/receipt.txt"), "utf8")).resolves.toBe(
    "paid",
  );
  expect(await act({ kind: "click", ref: ref(page, "Open checkout") })).toMatchObject({
    title: "Checkout",
    note: expect.stringContaining("new tab"),
  });
  const other = await run({ command: "snapshot" }, "another-bot");
  expect(other).toMatchObject({ ok: true, url: "about:blank" });
});

it.skipIf(!executablePath)(
  "stays signed in after it was closed, until the computer is deleted",
  async () => {
    await open("/shop");
    await browser.close();
    expect(await open("/account")).toMatchObject({ tree: expect.stringContaining("member=1") });
    await browser.forget("home");
    await expect(readdir(path.join(root, "profiles"))).resolves.toEqual([]);
  },
);
