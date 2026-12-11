// @vitest-environment jsdom

import type { OwnerContactStatus } from "@lares/contracts";
import { QueryClient } from "@tanstack/react-query";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";

const client = vi.hoisted(() => ({
  ownerContact: { connectPush: vi.fn(), sendCode: vi.fn(), verify: vi.fn() },
}));
const state = vi.hoisted(() => ({ status: undefined as unknown }));

vi.mock("../../lib/query/query", () => ({
  useSpaceQueries: () => ({
    ownerContact: {
      status: {
        queryOptions: () => ({ queryKey: ["ownerContact"], queryFn: async () => state.status }),
      },
    },
  }),
  useSave: ({ save }: { save: (input: unknown, rpc: unknown) => Promise<unknown> }) => ({
    pending: false,
    run: (input: unknown) => save(input, client),
  }),
}));
vi.mock("@lares/core/query", () => ({ writeSaved: async () => {} }));

import { OwnerPhoneSettings } from "./OwnerPhoneSettings";

const providers = [
  { id: "ntfy", name: "ntfy" },
  { id: "twilio", name: "Twilio" },
];
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host, new QueryClient({ defaultOptions: { queries: { retry: false } } }));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function show(status: OwnerContactStatus) {
  state.status = status;
  await act(async () => root.render(<OwnerPhoneSettings />));
  await vi.waitFor(() => expect(host.textContent).not.toBe(""));
}

function button(label: string) {
  const found = [...document.querySelectorAll("button")].find((b) => b.textContent === label);
  if (!found) throw new Error(`Missing ${label}`);
  return found;
}

it("offers free phone notifications first and sets them up with no input", async () => {
  await show({ providers, connected: false, verified: false, codePending: false, notify: "off" });
  expect(host.textContent).toContain("Phone notifications (free)");
  expect(host.textContent).not.toContain("account SID");
  await act(async () => button("Set up notifications").click());
  expect(client.ownerContact.connectPush).toHaveBeenCalledWith({});
});

it("shows the topic link and QR code, and sends a test before a code can be entered", async () => {
  await show({
    providers,
    connected: true,
    provider: "ntfy",
    push: { server: "https://ntfy.example.test", topic: "lares-fake" },
    verified: false,
    codePending: false,
    notify: "off",
  });
  expect(host.querySelector("svg[role=img]")).not.toBeNull();
  expect(host.querySelector("a")?.getAttribute("href")).toBe(
    "https://ntfy.example.test/lares-fake",
  );
  expect(host.querySelector("input")).toBeNull();
  await act(async () => button("Send test").click());
  expect(client.ownerContact.sendCode).toHaveBeenCalled();
});
