// @vitest-environment jsdom
import { COMPUTER_FILE_CHANGED_MESSAGE } from "@lares/contracts";
import { QueryClient } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hashText } from "../../../lib/computers/code/open-files";
import { createQueryRoot as createRoot } from "../../../lib/query/query-root.test-support";
import { ComputerCode } from "./ComputerCode";

vi.mock("@lares/ui-web", () => ({
  Button: (props: ComponentProps<"button">) => <button type="button" {...props} />,
  toast: { error: vi.fn() },
}));
vi.mock("../../IconTooltip", () => ({
  IconTooltip: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../ConfirmDialog", () => ({
  ConfirmDialog: (props: { open: boolean; onConfirm: () => void }) =>
    props.open ? (
      <button type="button" data-testid="discard" onClick={props.onConfirm}>
        Discard
      </button>
    ) : null,
}));
// CodeMirror needs a real layout engine; the editor's own behaviour is its library's.
vi.mock("./CodeEditor", () => ({
  default: (props: {
    value: string;
    readOnly: boolean;
    onChange: (v: string) => void;
    onSave: () => void;
  }) => (
    <div>
      <textarea
        aria-label="editor"
        value={props.value}
        readOnly={props.readOnly}
        onChange={(event) => props.onChange(event.target.value)}
      />
      <button type="button" data-testid="mod-s" onClick={props.onSave} />
    </div>
  ),
}));
const computer = vi.hoisted(() => ({
  files: vi.fn(),
  readFile: vi.fn(),
  writeTextFile: vi.fn(),
  terminalUrl: vi.fn(),
  downloadFile: vi.fn(),
}));
vi.mock("../../../lib/query/rpc", () => {
  const rpc = { computer };
  return {
    rpc,
    rpcForSpace: () => rpc,
    createSpaceRpc: () => rpc,
    selectedSpaceId: () => null,
    SPACE_SELECTED_EVENT: "space-selected",
  };
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host, new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  computer.files.mockReset().mockImplementation(async ({ path }: { path: string }) =>
    path === ""
      ? [
          { path: "notes.md", kind: "file", size: 5 },
          { path: "src", kind: "dir", size: 0 },
          { path: "big.log", kind: "file", size: 3 * 1024 * 1024 },
        ]
      : [{ path: "src/app.ts", kind: "file", size: 9 }],
  );
  computer.readFile.mockReset().mockResolvedValue({ path: "notes.md", content: "hello" });
  computer.writeTextFile.mockReset().mockResolvedValue({ hash: "unused" });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (canEdit = true) =>
  act(async () => root.render(<ComputerCode botId="bot-1" canEdit={canEdit} running />));
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(label));
const click = (el: Element | undefined) => act(async () => (el as HTMLElement).click());
const editor = () => host.querySelector("textarea") as HTMLTextAreaElement;
const type = (text: string) =>
  act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    setter?.call(editor(), text);
    editor().dispatchEvent(new Event("input", { bubbles: true }));
  });

async function openNotes() {
  await render();
  await vi.waitFor(() => expect(button("notes.md")).toBeDefined());
  await click(button("notes.md"));
  await vi.waitFor(() => expect(editor()?.value).toBe("hello"));
}

it("lists folders first, expands a folder lazily and opens a file", async () => {
  await render();
  await vi.waitFor(() => expect(button("notes.md")).toBeDefined());
  const names = [...host.querySelectorAll("nav button")].map((b) => b.textContent);
  expect(names).toEqual(["src", "big.log", "notes.md"]);
  expect(computer.files).toHaveBeenCalledTimes(1);
  await click(button("src"));
  await vi.waitFor(() => expect(button("app.ts")).toBeDefined());
  expect(computer.files.mock.lastCall?.[0]).toEqual({ botId: "bot-1", path: "src" });
});

it("opens, edits and saves with the hash it opened with", async () => {
  await openNotes();
  expect(computer.readFile).toHaveBeenCalledWith({ botId: "bot-1", path: "notes.md" });
  expect(host.querySelector('[role="img"]')).toBeNull();

  await type("hello world");
  expect(host.querySelector('[role="img"]')).not.toBeNull();
  await click(host.querySelector('[data-testid="mod-s"]') ?? undefined);

  const openedHash = await hashText("hello");
  await vi.waitFor(() =>
    expect(computer.writeTextFile).toHaveBeenCalledWith({
      botId: "bot-1",
      path: "notes.md",
      content: "hello world",
      expectedHash: openedHash,
    }),
  );
  await vi.waitFor(() => expect(host.querySelector('[role="img"]')).toBeNull());
});

it("keeps the edits and offers a reload when the computer refuses an out-of-date save", async () => {
  await openNotes();
  computer.writeTextFile.mockRejectedValue(new Error(COMPUTER_FILE_CHANGED_MESSAGE));
  await type("mine");
  await click(host.querySelector('[data-testid="mod-s"]') ?? undefined);
  await vi.waitFor(() => expect(button("Reload")).toBeDefined());
  expect(editor().value).toBe("mine");

  computer.readFile.mockResolvedValue({ path: "notes.md", content: "theirs" });
  await click(button("Reload"));
  await vi.waitFor(() => expect(editor().value).toBe("theirs"));
  expect(button("Reload")).toBeUndefined();
});

it("follows a change on the computer when focus returns and nothing is edited", async () => {
  await openNotes();
  computer.readFile.mockResolvedValue({ path: "notes.md", content: "changed by the bot" });
  await act(async () => window.dispatchEvent(new Event("focus")));
  await vi.waitFor(() => expect(editor().value).toBe("changed by the bot"));
});

it("asks before closing a tab with unsaved changes", async () => {
  await openNotes();
  await type("unsaved");
  await click(host.querySelector('[aria-label^="Close"]') ?? undefined);
  expect(host.querySelector('[data-testid="discard"]')).not.toBeNull();
  expect(editor()).not.toBeNull();
  await click(host.querySelector('[data-testid="discard"]') ?? undefined);
  expect(editor()).toBeNull();
});

it("opens a file too large to edit as a download offer, without reading it", async () => {
  await render();
  await vi.waitFor(() => expect(button("big.log")).toBeDefined());
  await click(button("big.log"));
  expect(computer.readFile).not.toHaveBeenCalled();
  expect(button("Download")).toBeDefined();
});

it("is read-only without control", async () => {
  await render(false);
  await vi.waitFor(() => expect(button("notes.md")).toBeDefined());
  await click(button("notes.md"));
  await vi.waitFor(() => expect(editor()?.readOnly).toBe(true));
});
