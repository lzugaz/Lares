import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMeaningRanker } from "../memory/memory-embeddings.js";
import {
  checkKnowledgeFolder,
  KNOWLEDGE_LIMITS,
  KnowledgeFolderRefusal,
  scanFolder,
} from "./knowledge-files.js";
import { chunkText, knowledgeStatus, searchKnowledge } from "./knowledge-index.js";

let base: string;
let root: string;
let outside: string;

beforeEach(async () => {
  base = await mkdtemp(path.join(tmpdir(), "knowledge-"));
  root = path.join(base, "docs");
  outside = path.join(base, "outside");
  await mkdir(root);
  await mkdir(outside);
});
afterEach(() => rm(base, { recursive: true, force: true }));

describe("what is indexed", () => {
  it("reads plain text and skips hidden, credential, linked, oversized and binary-format files", async () => {
    await mkdir(path.join(root, "notes"));
    await mkdir(path.join(root, ".ssh"));
    await writeFile(path.join(root, "notes", "plan.md"), "# Plan\nBuy flour");
    await writeFile(path.join(root, "readme.txt"), "hello");
    await writeFile(path.join(root, ".env"), "TOKEN=abc");
    await writeFile(path.join(root, "prod.env"), "TOKEN=abc");
    await writeFile(path.join(root, "id_rsa"), "key");
    await writeFile(path.join(root, "server.pem"), "key");
    await writeFile(path.join(root, "credentials.txt"), "password");
    await writeFile(path.join(root, ".ssh", "config.txt"), "Host x");
    await writeFile(path.join(root, "paper.pdf"), "%PDF");
    await writeFile(path.join(root, "huge.txt"), "x".repeat(KNOWLEDGE_LIMITS.fileBytes + 1));
    await writeFile(path.join(outside, "secret.txt"), "outside data");
    await symlink(path.join(outside, "secret.txt"), path.join(root, "link.txt"));
    await symlink(outside, path.join(root, "linked-folder"));
    const { files } = await scanFolder(root);
    expect(files.map((file) => file.relative).sort()).toEqual([
      path.join("notes", "plan.md"),
      "readme.txt",
    ]);
  });

  it("never returns text from outside the folder through a link", async () => {
    await writeFile(path.join(outside, "secret.txt"), "launch codes outside");
    await symlink(path.join(outside, "secret.txt"), path.join(root, "link.txt"));
    await symlink(outside, path.join(root, "linked-folder"));
    await writeFile(path.join(root, "a.txt"), "ordinary words");
    const found = await searchKnowledge({ roots: [root], query: "launch codes" });
    expect(found).toEqual([]);
  });

  it("refuses folders that are hidden, system, the home folder, or missing", async () => {
    const hidden = path.join(base, ".private");
    await mkdir(hidden);
    for (const chosen of [hidden, "/etc", homedir(), "/", path.join(base, "nope"), "relative/path"])
      await expect(checkKnowledgeFolder(chosen)).rejects.toBeInstanceOf(KnowledgeFolderRefusal);
    await expect(checkKnowledgeFolder(root)).resolves.toBe(
      await (await import("node:fs/promises")).realpath(root),
    );
  });
});

describe("chunking and search", () => {
  it("cuts long text into passages that remember where they start", () => {
    const text = Array.from({ length: 40 }, (_, i) => `Line ${i} ${"word ".repeat(20)}`).join("\n");
    const chunks = chunkText("/x/a.txt", text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]?.line).toBe(1);
    expect(chunks.every((chunk) => chunk.text.length <= 1_300)).toBe(true);
    expect(chunks[1]!.line).toBeGreaterThan(1);
  });

  it("finds the passage by words and cites its file and line", async () => {
    await writeFile(
      path.join(root, "trip.md"),
      "# Trip\n\nFlight lands Tuesday at nine.\n\n# Gym\n\nLeg day on Friday.",
    );
    await writeFile(path.join(root, "other.txt"), "Nothing about travel here.");
    const [top] = await searchKnowledge({ roots: [root], query: "when does the flight land" });
    expect(top?.file).toBe(path.join(root, "trip.md"));
    expect(top?.text).toContain("Tuesday");
    expect(top?.line).toBeGreaterThanOrEqual(1);
  });

  it("indexes again only the files that changed", async () => {
    const file = path.join(root, "a.txt");
    await writeFile(file, "alpha beta");
    expect(await knowledgeStatus(root)).toMatchObject({ files: 1, passages: 1 });
    await writeFile(path.join(root, "b.txt"), "gamma delta");
    expect(await knowledgeStatus(root)).toMatchObject({ files: 2 });
    await writeFile(file, "alpha beta epsilon");
    await utimes(file, new Date(), new Date(Date.now() + 5_000));
    // A search looks at the folder again once its last look is a few seconds old.
    await knowledgeStatus(root);
    const [hit] = await searchKnowledge({ roots: [root], query: "epsilon" });
    expect(hit?.text).toContain("epsilon");
    await rm(file);
    expect(await knowledgeStatus(root)).toMatchObject({ files: 1 });
  });

  it("reports a folder this server cannot read", async () => {
    expect(await knowledgeStatus(path.join(base, "gone"))).toMatchObject({
      unreadable: true,
      files: 0,
    });
  });

  it("fuses meaning with words, and falls back to words when embeddings fail", async () => {
    await writeFile(path.join(root, "diet.md"), "Is vegetarian and avoids fish.");
    await writeFile(path.join(root, "music.md"), "Likes jazz on Sundays.");
    const embedder = {
      id: "knowledge-fake",
      model: "fake",
      async embed(texts: string[]) {
        return texts.map((text) =>
          /vegetarian|cook|dinner/.test(text) ? Float32Array.of(1, 0) : Float32Array.of(0, 1),
        );
      },
    };
    const meaning = createMeaningRanker({ embedder });
    const [top] = await searchKnowledge({ roots: [root], query: "what should I cook", meaning });
    expect(top?.file).toBe(path.join(root, "diet.md"));
    const broken = createMeaningRanker({
      embedder: {
        ...embedder,
        id: "knowledge-broken",
        embed: async () => {
          throw new Error("down");
        },
      },
    });
    expect(
      await searchKnowledge({ roots: [root], query: "what should I cook", meaning: broken }),
    ).toEqual([]);
    const [byWords] = await searchKnowledge({ roots: [root], query: "jazz", meaning: broken });
    expect(byWords?.file).toBe(path.join(root, "music.md"));
  });
});
