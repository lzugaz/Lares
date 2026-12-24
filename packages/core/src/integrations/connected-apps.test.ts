import type { ConnectionCatalogItem } from "@lares/contracts";
import { expect, it } from "vitest";
import { connectedAppMarks } from "./connected-apps.js";

const catalog: ConnectionCatalogItem[] = [
  {
    connectorId: "demo",
    slug: "alpha",
    name: "Alpha",
    logo: null,
    connected: false,
    noAuth: false,
  },
  { connectorId: "demo", slug: "beta", name: "Beta", logo: null, connected: false, noAuth: false },
  {
    connectorId: "demo",
    slug: "gamma",
    name: "Gamma",
    logo: null,
    connected: false,
    noAuth: false,
  },
  {
    connectorId: "demo",
    slug: "delta",
    name: "Delta",
    logo: "https://example.test/delta.svg",
    connected: false,
    noAuth: false,
  },
];

it("suggests only catalog apps with artwork, without changing the fetched order", () => {
  expect(connectedAppMarks(catalog, [])).toEqual([
    { name: "Delta", logo: "https://example.test/delta.svg" },
  ]);
  expect(catalog[0]!.name).toBe("Alpha");
});

it("uses familiar app artwork before arbitrary catalog suggestions", () => {
  const items = ["Gmail", "Obscure App", "GitHub", "Notion"].map((name) => ({
    ...catalog[0]!,
    slug: name.toLowerCase().replaceAll(" ", "-"),
    name,
    logo: `https://example.test/${name.toLowerCase().replaceAll(" ", "-")}.svg`,
  }));
  expect(connectedAppMarks(items, []).map((app) => app.name)).toEqual([
    "Gmail",
    "GitHub",
    "Notion",
  ]);
  expect(items[1]!.name).toBe("Obscure App");
  expect(
    connectedAppMarks(
      items.map((item) => ({ ...item, connected: item.slug === "obscure-app" })),
      [],
    ).map((app) => app.name),
  ).toEqual(["Obscure App"]);
});

it("shows connected apps instead of suggestions and returns suggestions after disconnect", () => {
  expect(
    connectedAppMarks(
      catalog.map((item, index) => ({ ...item, connected: index === 1 })),
      [],
    ),
  ).toEqual([{ name: "Beta", logo: null }]);
  expect(connectedAppMarks(catalog, []).map((app) => app.name)).toEqual(["Delta"]);
  expect(connectedAppMarks([], [])).toEqual([]);
});

it("deduplicates connected apps and preserves catalog order when artwork is missing", () => {
  const letters = catalog.slice(0, 3).map((item) => ({ ...item, connected: true }));
  expect(connectedAppMarks([letters[0]!, ...letters], [])).toEqual(
    letters.map(({ name, logo }) => ({ name, logo })),
  );
});

it("suggests well-known apps when nothing in the catalog has artwork", () => {
  const marks = connectedAppMarks(catalog.slice(0, 3), []);
  expect(marks.map((app) => app.name)).toEqual(["Gmail", "Google Calendar", "Google Drive"]);
  expect(marks.every((app) => app.logo)).toBe(true);
});

it("gives accounts added by address their own artwork", () => {
  const accounts = (["email", "calendar"] as const).map((accountKind) => ({
    ...catalog[0]!,
    name: `Other ${accountKind} account`,
    slug: accountKind,
    connected: true,
    accountKind,
  }));
  const marks = connectedAppMarks(accounts, []);
  expect(marks).toHaveLength(2);
  expect(marks.every((app) => app.logo?.startsWith("data:image/svg+xml"))).toBe(true);
  expect(marks[0]!.logo).not.toBe(marks[1]!.logo);
});

it("prefers distinct fallback initials for connected apps", () => {
  const items = ["Gamma", "Garden", "Guide", "Alpha", "Beta"].map((name) => ({
    ...catalog[0]!,
    name,
    slug: name.toLowerCase(),
    connected: true,
  }));
  expect(connectedAppMarks(items, []).map((app) => app.name)).toEqual(["Gamma", "Alpha", "Beta"]);
  expect(connectedAppMarks(items.slice(0, 3), []).map((app) => app.name)).toEqual([
    "Gamma",
    "Garden",
    "Guide",
  ]);
});

it("distinguishes code-point initials that share a UTF-16 high surrogate", () => {
  const names = ["😀 One", "😁 Two", "𠮷野", "Alpha"];
  const items = names.map((name, i) => ({
    ...catalog[0]!,
    name,
    slug: `app-${i}`,
    connected: true,
  }));
  expect(connectedAppMarks(items, []).map((app) => app.name)).toEqual(names.slice(0, 3));
});

it("lists only connected apps when suggestions are off", () => {
  expect(connectedAppMarks(catalog, [], { suggest: false })).toEqual([]);
  const withBeta = catalog.map((item) => ({ ...item, connected: item.slug === "beta" }));
  expect(connectedAppMarks(withBeta, [], { suggest: false })).toEqual([
    { name: "Beta", logo: null },
  ]);
});
