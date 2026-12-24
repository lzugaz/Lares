import { SandboxFileTooLargeError, SandboxProviderAccountError } from "@lares/adapter-kit";
import { productTextLines } from "@lares/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RunContext } from "../assembly/run-context.js";
import type * as RunMessagesModule from "../assembly/run-messages.js";
import { publishMessage } from "../assembly/run-messages.js";
import type { ToolCall } from "./run-tool-gate.js";
import { connectorFileReader, fileTools, readWorkspaceFile } from "./run-tools-files.js";

function setup() {
  const stored = {
    id: "computer-1",
    homeKey: "home-1",
    scope: "team",
    kind: "boat",
    providerRef: "sandbox-1",
    screenGeneration: 5,
    homeRevision: "revision-1",
    homeRevisionAt: new Date(),
  };
  const findFirst = vi.fn().mockResolvedValue(stored);
  const readStoppedFile = vi.fn().mockResolvedValue(new TextEncoder().encode("saved SECRET"));
  const readFile = vi.fn().mockResolvedValue(new TextEncoder().encode("live contents"));
  const listStoppedFiles = vi
    .fn()
    .mockResolvedValue([{ path: "bots/bot-1/notes-SECRET.txt", kind: "file", size: 12 }]);
  const listFiles = vi
    .fn()
    .mockResolvedValue([{ path: "bots/bot-1/live.txt", kind: "file", size: 4 }]);
  const get = vi.fn().mockResolvedValue(stored);
  const controller = new AbortController();
  const ctx = {
    bot: { id: "bot-1" },
    thread: { groupId: null },
    run: { spaceId: "space-1" },
    computer: { stored, kind: stored.kind, mode: "team", lazy: {}, get },
    context: { signal: controller.signal },
    deps: {
      prisma: { computer: { findFirst } },
      sandbox: { readStoppedFile, readFile, listStoppedFiles, listFiles },
    },
    secrets: ["SECRET"],
  } as unknown as RunContext;
  const read = (path: string) =>
    fileTools.read_file!(ctx, { name: "read_file", args: { path } } as unknown as ToolCall);
  const list = (path = "") =>
    fileTools.list_files!(ctx, { name: "list_files", args: { path } } as unknown as ToolCall);
  return { read, list, readStoppedFile, listStoppedFiles, get, findFirst, stored, controller };
}

describe("read_file with a suspended computer", () => {
  it("returns redacted text from the stopped disk without claiming the computer", async () => {
    const { read, readStoppedFile, get, findFirst, stored } = setup();
    const result = await read("notes.txt");
    expect(result).toMatchObject({ path: "notes.txt", totalLines: 1 });
    expect(JSON.stringify(result)).not.toContain("SECRET");
    expect(readStoppedFile).toHaveBeenCalledWith(
      expect.objectContaining({ providerRef: stored.providerRef }),
      "bots/bot-1/notes.txt",
      expect.anything(),
      expect.objectContaining({ savedAt: stored.homeRevisionAt }),
    );
    expect(findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          state: "suspended",
          screenGeneration: stored.screenGeneration,
        }),
      }),
    );
    expect(get).not.toHaveBeenCalled();
  });

  it("discards saved bytes if the computer changes before the read returns", async () => {
    const { read, findFirst, get, stored } = setup();
    findFirst.mockResolvedValueOnce(stored).mockResolvedValueOnce(null);
    await expect(read("notes.txt")).resolves.toMatchObject({ content: "live contents" });
    expect(get).toHaveBeenCalledOnce();
  });

  it("uses the live reader when the provider's optional snapshot read fails", async () => {
    const { read, readStoppedFile, get } = setup();
    readStoppedFile.mockRejectedValueOnce(new SandboxProviderAccountError());
    await expect(read("notes.txt")).resolves.toMatchObject({ content: "live contents" });
    expect(get).toHaveBeenCalledOnce();
  });

  it("does not wake the computer if the run is cancelled during the snapshot read", async () => {
    const { read, readStoppedFile, get, controller } = setup();
    readStoppedFile.mockImplementationOnce(async () => {
      controller.abort();
      controller.signal.throwIfAborted();
    });
    await expect(read("notes.txt")).rejects.toMatchObject({ name: "AbortError" });
    expect(get).not.toHaveBeenCalled();
  });

  it("reports a verified oversized file without waking, and retries if the computer changed", async () => {
    const { read, readStoppedFile, findFirst, get, stored } = setup();
    const tooLarge = new SandboxFileTooLargeError(250_000);
    readStoppedFile.mockRejectedValueOnce(tooLarge);
    await expect(read("notes.txt")).resolves.toMatchObject({
      error: expect.stringContaining("file is over"),
    });
    expect(get).not.toHaveBeenCalled();

    readStoppedFile.mockRejectedValueOnce(tooLarge);
    findFirst.mockResolvedValueOnce(stored).mockResolvedValueOnce(null);
    await expect(read("notes.txt")).resolves.toMatchObject({ content: "live contents" });
    expect(get).toHaveBeenCalledOnce();
  });

  it("uses the live computer to materialize attachments before reading", async () => {
    const { read, findFirst, get } = setup();
    await expect(read("attachments/upload.txt")).resolves.toMatchObject({
      content: "live contents",
    });
    expect(findFirst).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledOnce();
  });

  it("lists files from the stopped disk without waking the computer", async () => {
    const { list, listStoppedFiles, get, stored } = setup();
    const result = await list("");
    expect(listStoppedFiles).toHaveBeenCalledWith(
      expect.objectContaining({ providerRef: stored.providerRef }),
      "bots/bot-1",
      expect.anything(),
      expect.objectContaining({ savedAt: stored.homeRevisionAt }),
    );
    expect(result).toMatchObject({ path: "" });
    expect(JSON.stringify(result)).not.toContain("SECRET");
    expect(get).not.toHaveBeenCalled();
  });

  it("falls back to live list_files when stopped listing returns undefined", async () => {
    const { list, listStoppedFiles, get } = setup();
    listStoppedFiles.mockResolvedValueOnce(undefined);
    await expect(list("")).resolves.toMatchObject({
      entries: [expect.objectContaining({ path: "live.txt" })],
    });
    expect(get).toHaveBeenCalledOnce();
  });
});

describe("attach_file with a path it cannot read", () => {
  const attach = (path: string, mode = "personal") =>
    fileTools.attach_file!(
      {
        bot: { id: "bot-1" },
        run: { id: "run-1", spaceId: "space-1", trigger: "user" },
        thread: { id: "thread-1" },
        computer: { mode, get: async () => ({}) },
        context: { signal: new AbortController().signal },
        deps: {
          artifacts: {},
          events: { append: async () => undefined },
          sandbox: {
            readFile: async () => {
              throw new Error("missing");
            },
          },
        },
        secrets: [],
      } as unknown as RunContext,
      { name: "attach_file", args: { path }, finish: async (result: unknown) => result } as never,
    );

  it("says an absolute path outside the home cannot be attached", async () => {
    await expect(attach("/tmp/report.pdf")).resolves.toMatchObject({
      error: expect.stringContaining("copy it into your home first"),
    });
  });

  it("says a missing relative path starts at the bot's own home", async () => {
    await expect(attach("out/report.pdf", "team")).resolves.toMatchObject({
      error: expect.stringContaining("starts at your home (bots/bot-1)"),
    });
  });
});

vi.mock("../assembly/run-messages.js", async (original) => ({
  ...(await original<typeof RunMessagesModule>()),
  publishMessage: vi.fn(),
}));

const run = { trigger: "user" };
const deps = {};
const images = ["https://images.example.test/photo.png"];
const show = (items: unknown[], secrets: string[] = [], ctx: object = { providers: { web: {} } }) =>
  fileTools.show_products!(
    { run, deps, secrets, ...ctx } as RunContext,
    {
      args: { items },
      finish: async (result: unknown) => result,
    } as unknown as ToolCall,
  );

describe("show_products", () => {
  beforeEach(() => vi.mocked(publishMessage).mockReset());

  it("fills a missing photo and price from the product's page, only at an address the run was given", async () => {
    const product = vi.fn(async () => ({
      name: "Page text the bot must not be told",
      price: "$89.00",
      rating: 4.6,
      reviews: 210,
      images: ["https://images.example.test/knife.jpg"],
    }));
    const found = "https://shop.example.test/knife";
    const ctx = {
      runId: "run-1",
      context: { signal: new AbortController().signal },
      deps: { prisma: { externalEffect: { findFirst: async () => null } } },
      tools: { offered: [{ name: "web_fetch" }] },
      providers: { web: { product } },
      trust: {
        loadApprovalRules: async () => [],
        loadTrustedSites: async () => new Set(),
        searchResultUrls: new Set([found]),
      },
    };
    const result = await show(
      [
        { title: "Chef's knife", href: found },
        { title: "Elsewhere", href: "https://unasked.example.test/item?q=chat-text" },
      ],
      [],
      ctx,
    );
    expect(product).toHaveBeenCalledOnce();
    expect(vi.mocked(publishMessage).mock.calls[0]?.[3][0]).toEqual({
      kind: "products",
      items: [
        {
          title: "Chef's knife",
          href: found,
          price: "$89.00",
          rating: 4.6,
          reviews: 210,
          images: ["https://images.example.test/knife.jpg"],
        },
        { title: "Elsewhere", href: "https://unasked.example.test/item?q=chat-text", images: [] },
      ],
    });
    expect(result).toMatchObject({
      shown: 2,
      pricesFromPages: ["Chef's knife: $89.00"],
      noPhoto: ["Elsewhere"],
    });
    expect(JSON.stringify(result)).not.toContain("Page text");
  });

  it("sends links the run never found back once, then shows their cards without the link", async () => {
    const found = "https://shop.example.test/products/mac";
    const ctx = {
      runId: "run-1",
      deps: { prisma: { externalEffect: { findFirst: async () => null } } },
      tools: { offered: [{ name: "web_search" }] },
      providers: { web: {} },
      trust: {
        loadApprovalRules: async () => [],
        loadTrustedSites: async () => new Set(),
        searchResultUrls: new Set([found]),
      },
    };
    const items = [
      { title: "Mac", href: found },
      { title: "Misen", href: "https://misen.example.test/products/guessed" },
      { title: "From a shop tool", href: "https://other.example.test/products/pan", images },
    ];
    expect(await show(items, [], ctx)).toEqual({ error: expect.stringContaining("photo: Misen.") });
    expect(publishMessage).not.toHaveBeenCalled();
    expect(await show(items, [], ctx)).toMatchObject({ shown: 3, shownWithoutLink: ["Misen"] });
    expect(vi.mocked(publishMessage).mock.calls[0]?.[3][0]).toMatchObject({
      items: [{ href: found }, { title: "Misen", href: undefined }, { href: items[2]!.href }],
    });
  });

  it("drops unsafe URLs before publishing", async () => {
    expect(
      await show([
        {
          title: " Kettle ",
          href: "javascript:void(0)",
          images: ["http://shop.example.test/image", ...images],
        },
        {
          title: "Mug",
          href: " HTTPS://SHOP.example.test/mug ",
          images: ["https://user@shop.example.test/image", "https://images.example.test/mug.png"],
        },
      ]),
    ).toEqual({ shown: 2 });
    expect(publishMessage).toHaveBeenCalledExactlyOnceWith(deps, run, "bot", [
      {
        kind: "products",
        items: [
          { title: "Kettle", images },
          {
            title: "Mug",
            href: "https://shop.example.test/mug",
            images: ["https://images.example.test/mug.png"],
          },
        ],
      },
    ]);
  });

  it("shows a product left with no safe photo without one, and says which", async () => {
    const mug = {
      title: "Mug",
      price: "$5",
      badge: "Top rated",
      store: "Shop",
      href: "https://shop.example.test/mug",
      images: ["https://images.example.test/mug.png", "https://images.example.test/mug-2.png"],
      rating: 4.5,
      reviews: 12,
    };
    expect(
      await show([{ title: "Kettle", images: ["http://shop.example.test/kettle.png"] }, mug]),
    ).toMatchObject({ shown: 2, noPhoto: ["Kettle"] });
    expect(vi.mocked(publishMessage).mock.calls[0]?.[3][0]).toEqual({
      kind: "products",
      items: [{ title: "Kettle", images: [] }, mug],
    });
  });

  it("keeps the good products when another is left unusable by cleaning", async () => {
    const mug = { title: "Mug", images };
    const longPath = `https://images.example.test/${"é".repeat(700)}`;
    expect(
      await show(
        [
          { title: "\u200b\u200b", images },
          { title: "Kettle", images: [longPath] },
          { title: "Priced", images, price: "x".repeat(80) },
          mug,
        ],
        [],
      ),
    ).toMatchObject({ shown: 3, noPhoto: ["Kettle"] });
    expect(vi.mocked(publishMessage).mock.calls[0]?.[3][0]).toEqual({
      kind: "products",
      items: [
        { title: "Kettle", images: [] },
        { title: "Priced", images, price: "x".repeat(80) },
        mug,
      ],
    });
  });

  it("shows nothing until every link opens one product's own page", async () => {
    const mac = {
      title: "Mac chef's knife",
      href: "https://shop.example.test/products/mac",
      images,
    };
    const result = await show([
      mac,
      { title: "Misen", href: "https://shop.example.test/search?q=misen" },
    ]);
    expect(result).toEqual({ error: expect.stringContaining("page: Misen.") });
    expect(publishMessage).not.toHaveBeenCalled();
  });

  it("shows each photo once, however the bot wrote its address", async () => {
    const photo = "https://images.example.test/mug.png";
    await show([{ title: "Mug", images: [photo, "HTTPS://IMAGES.example.test/mug.png", photo] }]);
    expect(vi.mocked(publishMessage).mock.calls[0]?.[3][0]).toEqual({
      kind: "products",
      items: [{ title: "Mug", images: [photo] }],
    });
  });

  it("redacts registered secrets in text and removes secret-bearing URLs", async () => {
    const secret = "synthetic-secret-value";
    await show(
      [
        {
          title: `Kettle ${secret}`,
          price: secret,
          badge: secret,
          store: secret,
          href: `https://shop.example.test/${secret}`,
          images: [`https://images.example.test/${secret}`, ...images],
        },
      ],
      [secret],
    );
    expect(publishMessage).toHaveBeenCalledOnce();
    expect(JSON.stringify(vi.mocked(publishMessage).mock.calls)).not.toContain(secret);
    expect(vi.mocked(publishMessage).mock.calls[0]?.[3][0]).toEqual({
      kind: "products",
      items: [
        {
          title: "Kettle [redacted]",
          price: "[redacted]",
          badge: "[redacted]",
          store: "[redacted]",
          images,
        },
      ],
    });
  });

  it.each([
    ["path", "https://shop.example.test/%73ynthetic-secret-value"],
    ["query", "https://shop.example.test/p?q=synthetic%2Dsecret%2Dvalue"],
    ["hash", "https://shop.example.test/p#synthetic-%73ecret-value"],
    ["host", "https://synthetic-%73ecret-value.example.test/p"],
    ["double encoding", "https://shop.example.test/%2573ynthetic-secret-value"],
    ["a malformed escape beside it", "https://shop.example.test/%ZZ/%73ynthetic-secret-value"],
    ["a truncated escape beside it", "https://shop.example.test/%7/p?q=%73ynthetic-secret-value"],
  ])(
    "leaves out a photo and a link that hold the secret percent-encoded in the %s",
    async (_, url) => {
      await show(
        [{ title: "Mug", href: url, images: [url, ...images] }],
        ["synthetic-secret-value"],
      );
      expect(vi.mocked(publishMessage).mock.calls[0]?.[3][0]).toEqual({
        kind: "products",
        items: [{ title: "Mug", images }],
      });
    },
  );

  it("keeps a URL with a malformed escape that holds no secret", async () => {
    const href = "https://shop.example.test/100%/mug";
    await show([{ title: "Mug", href, images }], ["synthetic-secret-value"]);
    expect(vi.mocked(publishMessage).mock.calls[0]?.[3][0]).toEqual({
      kind: "products",
      items: [{ title: "Mug", href, images }],
    });
  });

  it("redacts a secret even when directional controls split it", async () => {
    // Readers drop directional controls, which would rejoin the secret.
    const secret = "synthetic-secret-value";
    const split = "synthetic-\u202Esecret-value";
    await show([{ title: `Kettle ${split}`, price: split, store: split, images }], [secret]);
    expect(vi.mocked(publishMessage).mock.calls[0]?.[3][0]).toEqual({
      kind: "products",
      items: [{ title: "Kettle [redacted]", price: "[redacted]", store: "[redacted]", images }],
    });
  });

  it("redacts a secret that readers would rejoin by collapsing whitespace", async () => {
    const secret = "synthetic secret value";
    const spaced = "synthetic  secret\tvalue";
    await show([{ title: `Kettle ${spaced}`, price: spaced, store: spaced, images }], [secret]);
    expect(productTextLines(vi.mocked(publishMessage).mock.calls[0]?.[3][0])).toEqual([
      "Kettle [redacted]: [redacted] ([redacted])",
    ]);
  });

  it("redacts a secret written verbatim that collapsing whitespace would change", async () => {
    const secret = "synthetic  secret";
    await show([{ title: `Kettle ${secret}`, price: secret, store: secret, images }], [secret]);
    const block = vi.mocked(publishMessage).mock.calls[0]?.[3][0];
    expect(block).toEqual({
      kind: "products",
      items: [
        {
          title: "Kettle [redacted]",
          price: "[redacted]",
          store: "[redacted]",
          images,
        },
      ],
    });
    expect(productTextLines(block)).toEqual(["Kettle [redacted]: [redacted] ([redacted])"]);
  });

  it("drops a URL whose normalized form exposes a secret", async () => {
    await show(
      [
        {
          title: "Kettle",
          href: "https://shop.example.test/x/../private-path",
          images: ["https://shop.example.test/x/../private-path/photo", ...images],
        },
        { title: "Mug", href: "https://SHOP.example.test/mug", images },
      ],
      ["shop.example.test/private-path"],
    );
    expect(vi.mocked(publishMessage).mock.calls[0]?.[3][0]).toEqual({
      kind: "products",
      items: [
        { title: "Kettle", images },
        { title: "Mug", href: "https://shop.example.test/mug", images },
      ],
    });
  });

  it("omits a rating or review count that matches a secret", async () => {
    await show(
      [
        { title: "Kettle", rating: 0, reviews: 4815162342, images },
        { title: "Mug", rating: 4.5, reviews: 12, images },
      ],
      ["4815162342"],
    );
    expect(vi.mocked(publishMessage).mock.calls[0]?.[3][0]).toEqual({
      kind: "products",
      items: [
        { title: "Kettle", rating: 0, images },
        { title: "Mug", rating: 4.5, reviews: 12, images },
      ],
    });
  });

  it("drops an item whose fields join into a secret in its text line", async () => {
    const secret = "Kettle: $4815.16";
    await show(
      [
        { title: "Kettle", price: "$4815.16", images },
        { title: "Mug", price: "$5", images },
      ],
      [secret],
    );
    const block = vi.mocked(publishMessage).mock.calls[0]?.[3][0];
    expect(block).toEqual({ kind: "products", items: [{ title: "Mug", price: "$5", images }] });
    expect(productTextLines(block)).toEqual(["Mug: $5"]);
  });

  it("refuses products whose joined text forms a secret", async () => {
    const items = [
      { title: "Desk chair", images },
      { title: "Travel mug", images },
    ];
    for (const secret of ["Desk chair\nTravel mug", "Desk chair, Travel mug"])
      expect(await show(items, [secret])).toEqual({ error: expect.any(String) });
    expect(publishMessage).not.toHaveBeenCalled();
  });

  it("refuses more than ten supplied products and never publishes invalid items", async () => {
    expect(await show(Array(11).fill({ title: "Kettle", images }))).toEqual({
      error: expect.any(String),
    });
    expect(await show([{ title: "Kettle", rating: 8, images }])).toEqual({
      error: expect.stringContaining("items[0].rating"),
    });
    // Valid as supplied, but nothing is left of the title once readers drop directional controls.
    expect(await show([{ title: "\u202E", images }])).toEqual({
      error: expect.stringContaining("No product can be shown"),
    });
    // Nothing visible would render either.
    expect(await show([{ title: "\u200B\u200D\uFE0F", images }])).toEqual({
      error: expect.stringContaining("No product can be shown"),
    });
    expect(publishMessage).not.toHaveBeenCalled();
    // Joiners and variation selectors inside a visible title stay.
    const emoji = "\u{1F469}\u200D\u{1F4BB}\uFE0F";
    expect(await show([{ title: emoji, images }])).toEqual({ shown: 1 });
    expect(vi.mocked(publishMessage).mock.calls[0]?.[3][0]).toEqual({
      kind: "products",
      items: [{ title: emoji, images }],
    });
  });

  it("reports nothing shown when the run posts no message", async () => {
    vi.mocked(publishMessage).mockResolvedValueOnce(null);
    expect(await show([{ title: "Kettle", images }])).toEqual({ shown: 0 });
  });
});

describe("computer file helpers without a computer", () => {
  it("connectorFileReader fails without starting a computer when none is configured", async () => {
    const get = vi.fn();
    const ctx = {
      bot: { id: "bot-1" },
      computer: { available: false, mode: "team", get },
      context: { signal: new AbortController().signal },
      deps: { sandbox: { readFile: vi.fn() } },
    } as unknown as RunContext;
    const read = connectorFileReader(ctx, { name: "upload_file" } as unknown as ToolCall);
    await expect(read("report.pdf")).rejects.toThrow("no computer is configured for this bot");
    expect(get).not.toHaveBeenCalled();
  });

  it("readWorkspaceFile returns an error without starting a computer when none is configured", async () => {
    const get = vi.fn();
    const ctx = {
      bot: { id: "bot-1" },
      computer: { available: false, mode: "team", get },
      context: { signal: new AbortController().signal },
      deps: { artifacts: { get: vi.fn() }, sandbox: { readFile: vi.fn() } },
    } as unknown as RunContext;
    await expect(
      readWorkspaceFile(ctx, { name: "message_bot" } as unknown as ToolCall, "report.pdf"),
    ).resolves.toEqual({ error: "no computer is configured for this bot" });
    expect(get).not.toHaveBeenCalled();
  });
});
