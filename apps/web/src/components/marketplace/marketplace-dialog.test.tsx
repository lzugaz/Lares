// @vitest-environment jsdom
import type { Bot, BotTeam, BotTemplateListing } from "@lares/contracts";
import { BOT_TEMPLATE_CHANGED } from "@lares/contracts";
import { deferred } from "@lares/core/test-async";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const bots = vi.hoisted(() => ({
  templates: vi.fn(),
  createFromTemplate: vi.fn(),
  get: vi.fn(),
  list: vi.fn(),
}));
const botTeams = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  install: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("../../lib/query/rpc", () => {
  const rpc = { bots, botTeams, connections: { catalog: vi.fn(async () => []) } };
  return { rpc, rpcForSpace: () => rpc, createSpaceRpc: () => rpc, selectedSpaceId: () => null };
});
vi.mock("@lares/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@lares/ui-web", () => {
  const Box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Button: ({
      variant: _variant,
      size: _size,
      ...props
    }: ComponentProps<"button"> & { variant?: string; size?: string }) => (
      <button type="button" {...props} />
    ),
    Dialog: Box,
    DialogClose: () => null,
    DialogContent: Box,
    DialogHeader: Box,
    DialogTitle: Box,
    DropdownMenu: Box,
    DropdownMenuContent: Box,
    DropdownMenuItem: (props: ComponentProps<"button">) => <button type="button" {...props} />,
    DropdownMenuTrigger: () => null,
    SectionHeading: Box,
    Spinner: () => <span role="status" />,
  };
});
vi.mock("../ConfirmDialog", () => ({
  ConfirmDialog: (props: { open: boolean; confirmLabel: ReactNode; onConfirm: () => void }) =>
    props.open ? (
      <div role="alertdialog">
        <button type="button" data-testid="confirm" onClick={props.onConfirm}>
          {props.confirmLabel}
        </button>
      </div>
    ) : null,
}));
vi.mock("../integrations/plugin-marketplace", () => ({ PluginLogo: () => null, ROW_HOVER: "" }));

import { useSpaceQueries } from "../../lib/query/query";
import { MarketplaceDialog } from "./marketplace-dialog";

const template: BotTemplateListing = {
  id: "weekly-digest",
  version: 3,
  name: "Weekly digest",
  summary: "A summary every Friday",
  sample: "**Friday**",
  description: "",
  instructions: "Summarize the week.",
  skills: [],
  routines: [],
  apps: [],
  botId: null,
};
const made = { id: "bot-new", name: "Weekly digest" } as Bot;

/** Another screen that lists the space's bots. */
function Roster() {
  useQuery(useSpaceQueries().bots.list.queryOptions());
  return null;
}

const onOpenBot = vi.fn();
const onOpenGroup = vi.fn();
const onRemoved = vi.fn();
let container: HTMLDivElement;
let root: Root;
async function render(listed: BotTemplateListing = template, card = "bot-template-card") {
  bots.templates.mockResolvedValue([listed]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (open: boolean) => (
    <QueryClientProvider client={client}>
      <Roster />
      {open ? (
        <MarketplaceDialog
          onClose={() => undefined}
          onOpenBot={onOpenBot}
          onOpenGroup={onOpenGroup}
          onRemoved={onRemoved}
        />
      ) : null}
    </QueryClientProvider>
  );
  await act(async () => root.render(tree(true)));
  await vi.waitFor(() => expect(container.querySelector(`[data-testid="${card}"]`)).toBeTruthy());
  await act(async () =>
    container.querySelector<HTMLButtonElement>(`[data-testid="${card}"]`)!.click(),
  );
  return { close: () => act(async () => root.render(tree(false))) };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  for (const call of Object.values(bots)) call.mockReset();
  bots.list.mockResolvedValue([]);
  for (const call of Object.values(botTeams)) call.mockReset();
  botTeams.list.mockResolvedValue({ teams: [], unavailable: false });
  onOpenBot.mockReset();
  onOpenGroup.mockReset();
  onRemoved.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function button(name: string) {
  return [...container.querySelectorAll("button")].find(
    (node) => node.textContent?.trim() === name,
  );
}
const back = () => container.querySelector<HTMLButtonElement>('button[aria-label="Back"]');
const alert = () => container.querySelector('[role="alert"]')?.textContent;

it("creates one bot, holds the page meanwhile, reads the bots again, then opens it and stays held", async () => {
  const creating = deferred<{ bot: Bot; created: boolean }>();
  bots.createFromTemplate.mockReturnValue(creating.promise);
  await render();
  await act(async () => {
    button("Create bot")?.click();
    button("Create bot")?.click();
  });
  expect(bots.createFromTemplate.mock.calls).toEqual([
    [{ templateId: "weekly-digest", version: 3, name: "Weekly digest" }],
  ]);
  expect(button("Creating…")?.disabled).toBe(true);
  expect(back()?.disabled).toBe(true);
  expect(onOpenBot).not.toHaveBeenCalled();

  await act(async () => creating.resolve({ bot: made, created: true }));
  await vi.waitFor(() => expect(onOpenBot).toHaveBeenCalledWith(made));
  expect(bots.list).toHaveBeenCalledTimes(2);
  expect(button("Creating…")?.disabled).toBe(true);
});

it("says why the bot was not created and offers the page again", async () => {
  bots.createFromTemplate.mockRejectedValue({ code: "INTERNAL_SERVER_ERROR" });
  await render();
  await act(async () => button("Create bot")?.click());
  expect(alert()).toBe("Could not create the bot");
  expect(button("Create bot")?.disabled).toBe(false);
  expect(back()?.disabled).toBe(false);
  expect(onOpenBot).not.toHaveBeenCalled();
  expect(bots.list).toHaveBeenCalledTimes(1);
});

it("reads the templates again when the one shown has changed", async () => {
  bots.createFromTemplate.mockRejectedValue({ data: { reason: BOT_TEMPLATE_CHANGED } });
  await render();
  await act(async () => button("Create bot")?.click());
  expect(alert()).toBe("This template was just updated. Check it again.");
  expect(bots.templates).toHaveBeenCalledTimes(2);
});

it("opens the bot a template already made, and says when it cannot", async () => {
  bots.get.mockRejectedValueOnce({ code: "INTERNAL_SERVER_ERROR" }).mockResolvedValue(made);
  await render({ ...template, botId: "bot-new" });
  await act(async () => button("Open")?.click());
  expect(alert()).toBe("Could not open the bot");
  expect(button("Open")?.disabled).toBe(false);

  await act(async () => button("Open")?.click());
  expect(bots.get).toHaveBeenLastCalledWith({ botId: "bot-new" });
  expect(onOpenBot).toHaveBeenCalledWith(made);
});

it("does not open a bot that arrives after the templates were closed", async () => {
  const creating = deferred<{ bot: Bot; created: boolean }>();
  bots.createFromTemplate.mockReturnValue(creating.promise);
  const dialog = await render();
  await act(async () => button("Create bot")?.click());
  await dialog.close();
  await act(async () => creating.resolve({ bot: made, created: true }));
  expect(onOpenBot).not.toHaveBeenCalled();
  // The roster still on screen lists the new bot.
  await vi.waitFor(() => expect(bots.list).toHaveBeenCalledTimes(2));
});

const team: BotTeam = {
  id: "crew",
  version: 2,
  name: "Iris",
  summary: "Keeps the weekly numbers",
  groupName: "Numbers team",
  welcome: "Which numbers matter most?",
  members: ["Iris", "Checker"].map((name) => ({
    id: name.toLowerCase(),
    name,
    summary: `${name} does the work`,
    instructions: `You are ${name}. **Stay exact.**`,
    skills: [],
    routines: [],
    apps: [],
  })),
};
const digest = "a".repeat(64);
const row = (title: string) =>
  [...container.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")].find((node) =>
    node.textContent?.startsWith(title),
  );

async function renderTeam(groupId: string | null) {
  botTeams.list.mockResolvedValue({ teams: [{ ...team, groupId }], unavailable: false });
  botTeams.get.mockResolvedValue({ team, digest, groupId });
  await render(template, "team-card");
  await vi.waitFor(() =>
    expect(container.querySelector('[data-testid="team-detail"]')).toBeTruthy(),
  );
}

it("shows what a team installs as written, then installs what was shown and opens its chat", async () => {
  botTeams.install.mockResolvedValue({ groupId: "group-new", created: true });
  await renderTeam(null);
  expect(container.textContent).toContain(team.welcome);
  await act(async () => row("Checker")?.click());
  expect(container.textContent).toContain("You are Checker. **Stay exact.**");
  expect(botTeams.install).not.toHaveBeenCalled();

  await act(async () => button("Install")?.click());
  expect(botTeams.install.mock.calls).toEqual([[{ teamId: "crew", version: 2, digest }]]);
  await vi.waitFor(() => expect(onOpenGroup).toHaveBeenCalledWith("group-new"));
});

it("removes an installed team only after confirming", async () => {
  botTeams.remove.mockResolvedValue({ ok: true });
  await renderTeam("group-1");
  expect(button("Install")).toBeUndefined();
  await act(async () => button("Remove…")?.click());
  expect(botTeams.remove).not.toHaveBeenCalled();

  await act(async () =>
    container.querySelector<HTMLButtonElement>('[data-testid="confirm"]')!.click(),
  );
  expect(botTeams.remove.mock.calls).toEqual([[{ teamId: "crew" }]]);
  await vi.waitFor(() => expect(onRemoved).toHaveBeenCalledOnce());
});

it("keeps the bots usable and says so when teams cannot be downloaded", async () => {
  botTeams.list.mockResolvedValue({ teams: [], unavailable: true });
  await render();
  expect(button("Create bot")).toBeTruthy();
  await act(async () => back()?.click());
  expect(container.textContent).toContain("Teams could not be loaded.");
});
