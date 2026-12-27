import { readFileSync } from "node:fs";
import type { Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  botTeamDigest,
  createMarketplaceSource,
  MARKETPLACE_URL,
  MarketplaceUnavailableError,
} from "./marketplace-source.js";

const folder = path.resolve(import.meta.dirname, "../../../../site/public/marketplace");
const published = (file: string) => readFileSync(path.join(folder, file), "utf8");

describe("marketplace source", () => {
  let server: Server;
  let origin = "";
  let answer: (response: ServerResponse) => void;
  const asked: { url: string; headers: Record<string, unknown> }[] = [];
  /** The real fetch, with the fixed website swapped for a local server. */
  const local: typeof fetch = (input, init) => {
    const url = String(input);
    expect(url.startsWith(MARKETPLACE_URL)).toBe(true);
    return fetch(url.replace("https://www.uselares.dev", origin), init);
  };
  const source = createMarketplaceSource({ fetch: local, timeoutMs: 300 });
  const json = (body: string) => (response: ServerResponse) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(body);
  };

  beforeAll(async () => {
    server = createServer((request, response) => {
      asked.push({ url: request.url!, headers: request.headers });
      answer(response);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  beforeEach(() => {
    asked.length = 0;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  it("downloads the index and a team each time, sending nothing about who asks", async () => {
    answer = json(published("index.json"));
    expect((await source.index()).teams.map((team) => team.id)).toContain("fama");
    await source.index();
    answer = json(published("fama.json"));
    const team = await source.team("fama");

    expect(asked.map((request) => request.url)).toEqual([
      "/marketplace/index.json",
      "/marketplace/index.json",
      "/marketplace/fama.json",
    ]);
    for (const { headers } of asked) {
      expect(Object.keys(headers)).not.toEqual(
        expect.arrayContaining(["cookie", "authorization", "referer"]),
      );
    }
    expect(botTeamDigest(team)).toMatch(/^[0-9a-f]{64}$/);
    expect(botTeamDigest({ ...team, welcome: "Changed" })).not.toBe(botTeamDigest(team));
  });

  it.each<[string, (response: ServerResponse) => void]>([
    ["a missing file", (response) => response.writeHead(404).end()],
    [
      "a redirect to another host",
      (response) => response.writeHead(302, { location: "http://127.0.0.2/x" }).end(),
    ],
    ["an oversized body", json(`{"teams":[],"pad":"${"x".repeat(70_000)}"}`)],
    [
      "an oversized body with no declared length",
      (response) => {
        response.writeHead(200);
        for (let part = 0; part < 8; part += 1) response.write("x".repeat(10_000));
        response.end();
      },
    ],
    ["a server that never answers", () => undefined],
    [
      "a body that stops half way",
      (response) => {
        response.writeHead(200);
        response.write('{"teams":');
      },
    ],
    ["text that is not JSON", json("<html>blocked</html>")],
    ["a file in another shape", json('{"teams":[{"id":"x"}]}')],
  ])("reports %s as unavailable", async (_name, respond) => {
    answer = respond;
    await expect(source.index()).rejects.toBeInstanceOf(MarketplaceUnavailableError);
  });

  it("refuses another team's file under the asked id", async () => {
    answer = json(published("vesta.json"));
    await expect(source.team("fama")).rejects.toBeInstanceOf(MarketplaceUnavailableError);
  });

  it("reports an offline server as unavailable", async () => {
    const offline = createMarketplaceSource({
      fetch: () => Promise.reject(new TypeError("fetch failed")),
    });
    await expect(offline.index()).rejects.toBeInstanceOf(MarketplaceUnavailableError);
  });
});
