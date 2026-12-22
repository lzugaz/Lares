// @vitest-environment jsdom

import { toast } from "@lares/ui-web";
import type { ComponentProps } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot as createRoot } from "../../lib/query/query-root.test-support";

const accountToken = vi.hoisted(() => vi.fn());

// The dialog itself is tested on its own; here it is a button that confirms it.
vi.mock("../account/ConfirmIdentityDialog", async () => {
  const { useState } = await import("react");
  const { runWithIdentityConfirmation } = await import("@lares/contracts");
  return {
    useIdentityConfirmation: () => {
      const [settle, setSettle] = useState<((confirmed: boolean) => void) | null>(null);
      return {
        withIdentityConfirmation: <T,>(action: () => Promise<T>) =>
          runWithIdentityConfirmation(
            action,
            () => new Promise<boolean>((resolve) => setSettle(() => resolve)),
          ),
        identityDialog: settle ? (
          <button
            type="button"
            data-testid="identity-confirm"
            onClick={() => {
              settle(true);
              setSettle(null);
            }}
          />
        ) : null,
      };
    },
  };
});
const reportClientError = vi.hoisted(() => vi.fn());
vi.mock("../../lib/platform/monitoring", () => ({ reportClientError }));
vi.mock("../../lib/query/rpc", () => {
  const rpc = { export: { accountToken } };
  return {
    rpc,
    rpcForSpace: () => rpc,
    createSpaceRpc: () => rpc,
    selectedSpaceId: () => null,
    recheckSessionOnUnauthorized: () => undefined,
  };
});
// The dialogs are plain forms; here they are stand-ins that answer at once.
vi.mock("./account-data/ExportDialog", () => ({
  ExportDialog: ({ onExport }: { onExport: (passphrase: string | null) => void }) => (
    <>
      <button type="button" data-testid="export-plain" onClick={() => onExport(null)} />
      <button
        type="button"
        data-testid="export-sealed"
        onClick={() => onExport("pass phrase 123")}
      />
    </>
  ),
}));
vi.mock("./account-data/PassphraseDialog", () => ({
  PassphraseDialog: ({ onSubmit }: { onSubmit: (passphrase: string | null) => void }) => (
    <button type="button" data-testid="unlock" onClick={() => onSubmit("pass phrase é")} />
  ),
}));
vi.mock("./account-data/ImportSummaryDialog", () => ({
  needsAction: () => false,
  ImportSummaryDialog: () => null,
}));
vi.mock("@lares/ui-web", () => ({
  Button: ({ variant: _variant, ...props }: ComponentProps<"button"> & { variant?: string }) => (
    <button type="button" {...props} />
  ),
  Spinner: () => null,
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { AccountDataSettings } from "./AccountDataSettings";

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
  accountToken.mockReset();
});

async function render(onImported?: () => Promise<void>) {
  await act(async () => {
    root.render(<AccountDataSettings onImported={onImported} />);
  });
}

function button(name: string) {
  const match = [...container.querySelectorAll("button")].find(
    (element) => element.textContent === name,
  );
  if (!match) throw new Error(`No ${name} button`);
  return match;
}

async function press(testId: string) {
  await act(async () => {
    container.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!.click();
  });
}

async function chooseFile(file: File) {
  const input = container.querySelector<HTMLInputElement>('[data-testid="account-import-file"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

it("confirms identity before minting the export token, then downloads it by link", async () => {
  const clicked: HTMLAnchorElement[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicked.push(this);
  });
  accountToken
    .mockRejectedValueOnce(
      Object.assign(new Error("Confirm it's you"), { code: "IDENTITY_CONFIRMATION_REQUIRED" }),
    )
    .mockResolvedValueOnce({ token: "tok/en+1" });
  await render();

  await act(async () => button("Export").click());
  await press("export-plain");
  expect(clicked).toHaveLength(0);
  await act(async () => {
    container.querySelector<HTMLButtonElement>('[data-testid="identity-confirm"]')!.click();
  });

  expect(accountToken).toHaveBeenCalledTimes(2);
  expect(clicked).toHaveLength(1);
  const link = new URL(clicked[0]!.href);
  expect(link.pathname).toBe("/api/account/export");
  expect(link.searchParams.get("token")).toBe("tok/en+1");
  expect(clicked[0]!.hasAttribute("download")).toBe(true);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("sends the passphrase in a form body, never in the address", async () => {
  const posted: Array<{ action: string; method: string; fields: Record<string, string> }> = [];
  vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(function (
    this: HTMLFormElement,
  ) {
    posted.push({
      action: this.getAttribute("action")!,
      method: this.method,
      fields: Object.fromEntries(new FormData(this)) as Record<string, string>,
    });
  });
  accountToken.mockResolvedValue({ token: "tok" });
  await render();

  await act(async () => button("Export").click());
  await press("export-sealed");

  expect(posted).toEqual([
    {
      action: "/api/account/export",
      method: "post",
      fields: { token: "tok", passphrase: "pass phrase 123" },
    },
  ]);
});

it("asks for the passphrase and sends the file again with it", async () => {
  fetchMock
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Enter it", code: "passphrase_required" }), {
        status: 400,
      }),
    )
    .mockResolvedValueOnce(new Response(JSON.stringify({ spaces: [] }), { status: 200 }));
  await render();

  await chooseFile(new File(["zip"], "lares-export.zip"));
  expect(toast.error).not.toHaveBeenCalled();
  await press("unlock");

  expect(fetchMock.mock.calls[1]![1].headers).toEqual({
    "content-type": "application/zip",
    "x-lares-passphrase": "pass%20phrase%20%C3%A9",
  });
  expect(toast.success).toHaveBeenCalledWith("Imported");
});

it("uploads the chosen archive and refreshes spaces", async () => {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ spaces: [{ id: "space_1", name: "Imported" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );
  const onImported = vi.fn(async () => undefined);
  await render(onImported);
  const file = new File(["zip"], "lares-export.zip", { type: "application/zip" });

  await chooseFile(file);

  expect(fetchMock).toHaveBeenCalledWith("/api/account/import", {
    method: "POST",
    headers: { "content-type": "application/zip" },
    credentials: "include",
    body: file,
  });
  expect(onImported).toHaveBeenCalledTimes(1);
  expect(toast.success).toHaveBeenCalledWith("Imported");
  expect(toast.error).not.toHaveBeenCalled();
});

it("reports a failed refresh after a successful import without failing it", async () => {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ spaces: [{ id: "space_1", name: "Imported" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );
  const refreshError = new Error("refresh failed");
  await render(vi.fn(async () => Promise.reject(refreshError)));

  await chooseFile(new File(["zip"], "lares-export.zip", { type: "application/zip" }));

  expect(reportClientError).toHaveBeenCalledWith(refreshError, "account.import.refresh");
  expect(toast.success).toHaveBeenCalledWith("Imported");
  expect(toast.error).not.toHaveBeenCalled();
});

it("shows the server's message when the import is rejected", async () => {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ error: "This archive is from a newer version." }), {
      status: 400,
      headers: { "content-type": "application/json" },
    }),
  );
  const onImported = vi.fn(async () => undefined);
  await render(onImported);

  await chooseFile(new File(["zip"], "lares-export.zip"));

  expect(toast.error).toHaveBeenCalledWith("This archive is from a newer version.");
  expect(onImported).not.toHaveBeenCalled();
  expect(button("Import").disabled).toBe(false);
});
