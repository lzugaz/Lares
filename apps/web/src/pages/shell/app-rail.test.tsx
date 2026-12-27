// @vitest-environment jsdom

import type { LaresDesktop } from "@lares/contracts";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Organization } from "../../lib/spaces/organizations";
import { AppRailLayout } from "./app-rail";

const organizations = vi.hoisted(() => ({
  list: [] as Organization[],
  switchOrganization: vi.fn(),
}));
vi.mock("../../lib/spaces/organizations", () => ({
  useOrganizations: () => ({
    organizations: organizations.list,
    activeOrganizationId: organizations.list[0]?.id ?? null,
  }),
  switchOrganization: organizations.switchOrganization,
}));
vi.mock("../../lib/query/query", () => ({ useQueryUserId: () => "user-1" }));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  organizations.list = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  delete window.laresDesktop;
});

async function render(path: string) {
  await act(async () =>
    root.render(
      <I18nProvider i18n={i18n}>
        <MemoryRouter key={path} initialEntries={[path]}>
          <Routes>
            <Route element={<AppRailLayout />}>
              <Route path="/app" element={<p>chats</p>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </I18nProvider>,
    ),
  );
}

it("leaves the page alone for someone in one organization", async () => {
  await render("/app");
  expect(host.textContent).toContain("chats");
  expect(host.querySelector('[data-testid="app-rail"]')).toBeNull();
});

function organization(id: string, name: string, hasUnread: boolean): Organization {
  return {
    id,
    name,
    defaultSpaceId: `${id}-space`,
    spaceIds: [`${id}-space`],
    canManage: true,
    role: "owner",
    memberCount: 1,
    hasUnread,
  };
}

it("switches between organizations, marking unread chats in the others", async () => {
  organizations.list = [organization("home", "Home", true), organization("work", "Work", true)];
  await render("/app");
  const rail = host.querySelector('[data-testid="app-rail"]')!;
  const [home, work] = [...rail.querySelectorAll("button")];
  expect(home?.getAttribute("aria-current")).toBe("true");
  expect(home?.querySelector("[data-organization-unread-dot]")).toBeNull();
  expect(work?.textContent).toContain("Work (unread)");
  await act(async () => work?.click());
  expect(organizations.switchOrganization).toHaveBeenCalledWith(
    "user-1",
    organizations.list[1],
    undefined,
  );
});

it.each([
  ["in a browser", undefined],
  ["with a native Windows frame", { platform: "win32", nativeWindowFrame: true } as LaresDesktop],
] as const)("aligns the top of the rail with the sidebar %s", async (_surface, desktop) => {
  window.laresDesktop = desktop;
  organizations.list = [organization("home", "Home", false), organization("work", "Work", false)];
  await render("/app");
  const rail = host.querySelector('[data-testid="app-rail"]')!;
  expect(rail.classList).toContain("pt-0.5");
  expect(rail.classList).not.toContain("pt-5");
  expect(rail.querySelector("button")!.classList).toContain("size-12");
});

it("clears the macOS window controls at the top of the rail", async () => {
  window.laresDesktop = { platform: "darwin" } as LaresDesktop;
  organizations.list = [organization("home", "Home", false), organization("work", "Work", false)];
  await render("/app");
  const rail = host.querySelector('[data-testid="app-rail"]')!;
  expect(rail.classList).toContain("pt-5");
  expect(rail.querySelector('div.app-drag[aria-hidden="true"]')).not.toBeNull();
});
