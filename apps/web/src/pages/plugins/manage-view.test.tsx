// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import type { CapabilityInstall, McpServer } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ManageView } from "./manage-view";
import type { TileContext } from "./parts";
import type { PluginConnections } from "./use-plugin-connections";

vi.mock("../../components/integrations/McpOAuthClientSetup", async () => {
  const { createElement } = await import("react");
  return { McpOAuthClientSetup: () => createElement("div", { "data-testid": "setup" }) };
});
vi.mock("./parts", () => ({
  CatalogTile: () => null,
  ConnectionStatus: () => null,
  ConnectorIcon: () => null,
  ViewTitle: () => null,
}));
vi.mock("../../components/integrations/plugin-marketplace", () => ({
  PluginLogo: () => null,
  ROW_BUTTON: "",
  ROW_HOVER: "",
  ROW_SHELL: "",
}));
vi.mock("../../components/integrations/space-availability", () => ({
  AvailabilityControl: () => null,
  AvailabilityLabel: () => null,
}));
vi.mock("@rakazo/ui-web", async () => {
  const { createElement } = await import("react");
  return {
    Button: ({
      children,
      onClick,
      disabled,
      type,
      "aria-describedby": describedBy,
    }: {
      children?: ReactNode;
      onClick?: () => void;
      disabled?: boolean;
      type?: "button" | "submit";
      "aria-describedby"?: string;
    }) =>
      createElement(
        "button",
        { type: type ?? "button", onClick, disabled, "aria-describedby": describedBy },
        children,
      ),
  };
});

function source(id: string, name: string): CapabilityInstall {
  return {
    id,
    name,
    kind: "api",
    source: "https://example.test/openapi.json",
  } as CapabilityInstall;
}

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("names each Remove button after the source it removes", () => {
  const sources = [source("src-billing", "Billing API"), source("src-docs", "Docs GraphQL")];
  const state = {
    mcpError: null,
    mcpQuery: { refetch: vi.fn() },
    sources,
    pending: null,
    refresh: vi.fn(),
  } as unknown as PluginConnections;

  act(() => {
    root.render(
      <I18nProvider i18n={i18n}>
        <ManageView
          state={state}
          tileContext={{} as TileContext}
          connectedItems={[]}
          connectorInstalls={[]}
          standaloneServers={[]}
          appCount={sources.length}
          sourceError={null}
          confirmingSource={null}
          onRemoveSource={vi.fn()}
          installedSelection={vi.fn()}
          pluginServers={() => []}
          onOpenPlugin={vi.fn()}
          onBack={vi.fn()}
        />
      </I18nProvider>,
    );
  });

  const removeButtons = [...host.querySelectorAll("button")].filter(
    (button) => button.textContent === "Remove",
  );
  const described = removeButtons.map((button) => {
    const id = button.getAttribute("aria-describedby") ?? "";
    return document.getElementById(id)?.textContent;
  });
  expect(described).toEqual(["Billing API", "Docs GraphQL"]);
});

it("opens the OAuth client setup from a saved server that needs one", async () => {
  const server = {
    id: "srv-sheets",
    name: "Google Sheets",
    enabled: true,
    manageable: true,
    oauthClientId: null,
    oauthStatus: "none",
    health: { status: "error", code: "MCP_OAUTH_CLIENT_REQUIRED" },
  } as unknown as McpServer;
  const state = {
    mcpError: null,
    mcpQuery: { refetch: vi.fn() },
    sources: [],
    pending: null,
    refresh: vi.fn(),
  } as unknown as PluginConnections;
  act(() => {
    root.render(
      <I18nProvider i18n={i18n}>
        <ManageView
          state={state}
          tileContext={{} as TileContext}
          connectedItems={[]}
          connectorInstalls={[]}
          standaloneServers={[server]}
          appCount={1}
          sourceError={null}
          confirmingSource={null}
          onRemoveSource={vi.fn()}
          installedSelection={vi.fn()}
          pluginServers={() => []}
          onOpenPlugin={vi.fn()}
          onBack={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  const setUp = [...host.querySelectorAll("button")].find((b) => b.textContent === "Set up");
  expect(setUp).toBeDefined();
  expect(host.querySelector("[data-testid=setup]")).toBeNull();
  act(() => setUp?.click());
  expect(host.querySelector("[data-testid=setup]")).not.toBeNull();
});
