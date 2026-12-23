import type { ConnectionCatalogItem, MessageBlock } from "@lares/contracts";
import { ConnectionLabelSchema } from "@lares/contracts";
import { describe, expect, it } from "vitest";
import {
  appConnectCard,
  appConnectedInput,
  appConnectLabel,
  connectedAppBlock,
  matchAppCapability,
  matchAppCatalog,
} from "./app-connect.js";

const entry: ConnectionCatalogItem = {
  connectorId: "catalog",
  slug: "googlecalendar",
  name: "Google Calendar",
  logo: null,
  connected: false,
  noAuth: false,
};
describe("inline app cards", () => {
  it("uses a catalog description for an app without curated copy", () => {
    const card = appConnectCard({
      ...entry,
      slug: "example-drive",
      name: "Example Drive",
      description: "  Organize your files.\nSearch folders.  ",
    });
    expect(card.description).toBe("Organize your files. Search folders.");
  });
  it("reads a card that names no connector as the default the caller gives", () => {
    const { connectorId: _omitted, ...unnamed } = appConnectCard(entry);
    expect(connectedAppBlock(unnamed, "catalog", "gcal", "catalog")).toEqual({
      ...unnamed,
      status: "connected",
    });
    expect(connectedAppBlock(unnamed, "catalog", "gcal", "another")).toBe(unnamed);
  });
  it("matches exact names, slugs, and featured aliases", () => {
    for (const query of ["GOOGLECALENDAR", "Google Calendar", "gcal"])
      expect(matchAppCatalog([entry], query)).toBe(entry);
    expect(matchAppCatalog([entry], "unknown")).toBeUndefined();
  });
  it("builds trusted card fields and preserves unrelated blocks", () => {
    const card = appConnectCard(entry);
    const other = { ...card, connectorId: "other" };
    const text: MessageBlock = { kind: "text", text: "hello" };
    const connected: MessageBlock = { ...card, status: "connected" };
    expect(connectedAppBlock(card, "catalog", "gcal", "first")).toEqual(connected);
    for (const block of [other, text, connected])
      expect(connectedAppBlock(block, "catalog", "gcal", "first")).toBe(block);
    expect(card.description).toBe("Search events and schedule meetings.");
    expect(appConnectedInput("bot", "group-thread", card)).toEqual({
      botId: "bot",
      threadId: "group-thread",
      connectorId: "catalog",
      provider: "googlecalendar",
    });
  });
});

describe("appConnectLabel", () => {
  it("sends a name the connection label schema accepts", () => {
    const card = appConnectCard(entry);
    expect(appConnectLabel(card)).toBe(card.name);
    expect(
      ConnectionLabelSchema.safeParse(appConnectLabel({ ...card, name: "B".repeat(200) })).success,
    ).toBe(true);
    expect(appConnectLabel({ ...card, name: " " })).toBe(card.provider);
  });
});

describe("password accounts", () => {
  const account: ConnectionCatalogItem = {
    connectorId: "email_account",
    slug: "email_account",
    name: "Other email account",
    logo: null,
    connected: false,
    noAuth: false,
    accountKind: "email",
  };
  const gmail: ConnectionCatalogItem = { ...entry, slug: "gmail", name: "Gmail" };

  it("offers the account when no catalog app has the capability", () => {
    for (const query of ["email", "mail", "iCloud Mail"])
      expect(matchAppCapability([account], query)).toEqual([account]);
    expect(appConnectCard(account).accountKind).toBe("email");
  });
  it("prefers a catalog app, unless only the account is connected", () => {
    expect(matchAppCapability([account, gmail], "email")).toEqual([gmail]);
    const connected = { ...account, connected: true };
    expect(matchAppCapability([connected, gmail], "email")).toEqual([connected]);
  });
});
