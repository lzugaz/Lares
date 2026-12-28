import { expect, test } from "@playwright/test";
import {
  activeBotId,
  captureScreenshot,
  completeOnboarding,
  rpc,
  signup,
} from "../helpers/helpers";

test("pinned bots and sidebar sections persist", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `bot-organize-${stamp}@lares.test`, "password12", "Test User");
  await completeOnboarding(page);
  // The Assistant leads the list by itself, so filing is tried on a bot of the person's own.
  await rpc(page, "bots/create", { name: "Alpha", computerMode: "team" });
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);

  const sidebar = page.locator("aside").first();
  const bot = sidebar.getByRole("button", { name: /^Alpha/ });

  await bot.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
  await expect(sidebar.locator('[data-sidebar-group="pinned"]')).toContainText("Alpha");
  await captureScreenshot(page, testInfo, "pinned-bots");

  await bot.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Unpin", exact: true }).click();
  await expect(sidebar.locator('[data-sidebar-group="pinned"]')).toHaveCount(0);

  await bot.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to", exact: true }).hover();
  const moveMenu = page.getByRole("menu", { name: "Move to", exact: true });
  await expect(moveMenu).toBeVisible();
  await captureScreenshot(page, testInfo, "move-to-section-menu");
  await moveMenu.getByText("New section").click();
  const dialog = page.getByRole("dialog", { name: "New section" });
  await dialog.getByLabel("Name").fill("Projects");
  await dialog.getByRole("button", { name: "Create" }).click();

  const projects = sidebar.locator('[data-sidebar-group^="section:"]');
  await expect(projects).toContainText("Projects");
  await expect(projects).toContainText("Alpha");
  await captureScreenshot(page, testInfo, "bot-sections");

  await page.reload();
  await expect(projects).toContainText("Projects");
  await expect(projects).toContainText("Alpha");

  await bot.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to", exact: true }).hover();
  await page
    .getByRole("menu", { name: "Move to", exact: true })
    .getByRole("menuitem", { name: "Rename section", exact: true })
    .click();
  const renameDialog = page.getByRole("dialog", { name: "Rename section" });
  await renameDialog.getByLabel("Name").fill("Delivery");
  await captureScreenshot(page, testInfo, "rename-bot-section");
  await renameDialog.getByRole("button", { name: "Save" }).click();
  await expect(projects).toContainText("Delivery");
  await expect(projects).not.toContainText("Projects");

  await bot.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to", exact: true }).hover();
  await page
    .getByRole("menu", { name: "Move to", exact: true })
    .getByRole("menuitem", { name: "Unassigned", exact: true })
    .click();
  await expect(sidebar.locator('[data-sidebar-group="unassigned"]')).toContainText("Alpha");
});

test("deleting a section keeps its bots and groups", async ({ page }, testInfo) => {
  await signup(page, `section-delete-${Date.now()}@lares.test`, "password12", "Section Delete");
  await completeOnboarding(page);
  const chiefId = activeBotId(page);
  const alpha = await rpc<{ id: string }>(page, "bots/create", {
    name: "Alpha",
    computerMode: "team",
  });
  const section = await rpc<{ id: string }>(page, "botSections/create", {
    botId: alpha.id,
    name: "Projects",
  });
  await rpc(page, "bots/update", { botId: chiefId, sectionId: section.id });
  const group = await rpc<{ id: string }>(page, "groups/create", {
    name: "Review room",
    botIds: [chiefId, alpha.id],
  });
  await rpc(page, "groups/update", { groupId: group.id, sectionId: section.id });
  await page.reload();

  const sidebar = page.locator("aside").first();
  const sectionRows = sidebar.locator(`[data-sidebar-group="section:${section.id}"]`);
  await sectionRows
    .getByRole("button", { name: "Collapse Projects", exact: true })
    .click({ button: "right" });
  await page
    .getByRole("menu", { name: "Actions for Projects" })
    .getByRole("menuitem", { name: "Delete section", exact: true })
    .click();
  const dialog = page.getByRole("alertdialog", { name: "Delete Projects?" });
  await expect(dialog).toContainText("Its bots and groups are kept and leave the section.");
  await captureScreenshot(page, testInfo, "delete-section-dialog");
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();

  await expect(sectionRows).toHaveCount(0);
  for (const id of [chiefId, alpha.id]) {
    await expect(sidebar.locator(`[data-roster-bot-id="${id}"]`)).toBeVisible();
  }
  await expect(sidebar.getByRole("button", { name: /^Review room/ })).toBeVisible();
  await captureScreenshot(page, testInfo, "section-deleted");
});

test("the chat with the newest message is on top, and moves up without a reload", async ({
  page,
}, testInfo) => {
  await signup(page, `newest-first-${Date.now()}@lares.test`, "password12", "Newest First");
  await completeOnboarding(page);
  const create = (name: string) =>
    rpc<{ id: string }>(page, "bots/create", { name, computerMode: "team" });
  const [first, alpha, beta] = [await create("First"), await create("Alpha"), await create("Beta")];
  const filed = await create("Filed");
  await rpc(page, "botSections/create", { botId: filed.id, name: "Projects" });
  await rpc(page, "groups/create", { name: "Review room", botIds: [first.id, alpha.id] });
  await page.reload();

  const sidebar = page.locator("aside").first();
  const list = sidebar.locator('[data-sidebar-group="unassigned"]');
  const row = (id: string) => sidebar.locator(`[data-roster-bot-id="${id}"]`);
  const order = async () =>
    await list
      .locator("[data-roster-time]")
      .evaluateAll((times) =>
        times.map((time) => time.closest("button")?.querySelector("[dir=auto]")?.textContent),
      );
  // Without messages, the newest chat leads, bots and groups together.
  await expect.poll(order).toEqual(["Review room", "Beta", "Alpha", "First"]);
  await expect(sidebar.locator("[data-roster-bot-name]").first()).toHaveText("Wick");

  await row(first.id).click();
  await expect(page.getByPlaceholder("Message First")).toBeVisible();
  const composer = page.locator('textarea[name="chat-message"]');
  await composer.fill("Hello there");
  await composer.press("Enter");
  await expect.poll(order).toEqual(["First", "Review room", "Beta", "Alpha"]);

  // A message sent from another device arrives over the live signal. Rows wait for an open menu.
  await row(beta.id).click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Pin", exact: true })).toBeVisible();
  const reread = page.waitForResponse(async (response) => {
    if (!response.url().includes("/rpc/spaces/list")) return false;
    return (await response.text()).includes("From my phone");
  });
  await rpc(page, "threads/send", { botId: alpha.id, text: "From my phone" });
  await reread;
  expect(await order()).toEqual(["First", "Review room", "Beta", "Alpha"]);
  await page.keyboard.press("Escape");
  await expect.poll(order).toEqual(["Alpha", "First", "Review room", "Beta"]);
  await sidebar.locator("[data-roster-bot-name]").first().scrollIntoViewIfNeeded();
  await page.mouse.move(1, 1);
  await captureScreenshot(page, testInfo, "sidebar-newest-first");

  // Both ends of a drag must stay in view. If the list scrolls between the press and the first
  // move, the browser drags whichever row has slid under the pointer, so give it all the rows.
  await page.setViewportSize({ width: 1280, height: 900 });

  // A settings change is no message, and a drop on a neighbour leaves the order alone.
  await rpc(page, "bots/update", { botId: beta.id, description: "Reviews drafts" });
  await row(beta.id).dragTo(row(alpha.id));
  await page.reload();
  await expect.poll(order).toEqual(["Alpha", "First", "Review room", "Beta"]);

  // A drop on a section still files the bot there.
  const projects = sidebar.locator('[data-sidebar-group^="section:"]');
  await row(beta.id).dragTo(projects.getByRole("button", { name: "Collapse Projects" }));
  await expect(projects.locator("[data-roster-bot-name]")).toHaveText(["Filed", "Beta"]);
});

test("a list refresh between press and drag does not lose the drag", async ({ page }) => {
  await signup(page, `drag-refresh-${Date.now()}@lares.test`, "password12", "Drag Refresh");
  await completeOnboarding(page);
  const create = (name: string) =>
    rpc<{ id: string }>(page, "bots/create", { name, computerMode: "team" });
  const [alpha, beta] = [await create("Alpha"), await create("Beta")];
  await page.reload();

  const row = (id: string) => page.locator("aside").first().locator(`[data-roster-bot-id="${id}"]`);
  await expect(row(beta.id)).toBeVisible();
  await page.evaluate(() => {
    document.addEventListener("dragstart", (event) => {
      const row = (event.target as HTMLElement).closest<HTMLElement>("[data-roster-bot-id]");
      document.body.dataset.dragged = row?.dataset.rosterBotId;
    });
  });

  const box = (await row(beta.id).boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  // A message moves Alpha to the top, where the pressed row is, before the pointer has moved.
  const reread = page.waitForResponse(async (response) => {
    if (!response.url().includes("/rpc/spaces/list")) return false;
    return (await response.text()).includes("From my phone");
  });
  await rpc(page, "threads/send", { botId: alpha.id, text: "From my phone" });
  await reread;
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await page.mouse.move(x, y + 30, { steps: 5 });
  await expect(page.locator("body")).toHaveAttribute("data-dragged", beta.id);
  await page.mouse.up();
  // Once let go, the list catches up.
  await expect(row(alpha.id)).toContainText("From my phone");
});

test("chat composer controls are vertically centered", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `composer-layout-${stamp}@lares.test`, "password12", "Composer Layout");
  await completeOnboarding(page);

  const bar = page.getByTestId("composer-bar");
  const composer = page.getByRole("combobox", { name: "Message Wick" });
  const centers = await bar.evaluate((composerBar) =>
    ["Attach file", "Hold to talk", "Send"].map((label) => {
      const element = composerBar.querySelector<HTMLElement>(`[aria-label="${label}"]`);
      if (!element) throw new Error(`Missing composer control: ${label}`);
      const box = element.getBoundingClientRect();
      return box.top + box.height / 2;
    }),
  );

  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);

  // The field has its own row, above the controls.
  const field = (await composer.boundingBox())!;
  expect(field.y + field.height).toBeLessThan(centers[0]!);

  await composer.fill("Short note");
  await expect(bar).toHaveAttribute("data-expanded", "false");
  await captureScreenshot(page, testInfo, "composer-one-line");

  const wrappedDraft =
    "This draft is long enough to wrap onto its own row above the controls. ".repeat(16);
  await composer.fill(wrappedDraft);
  await expect(bar).toHaveAttribute("data-expanded", "true");
  // The bar grows with the draft; measure once that finishes.
  await expect
    .poll(() =>
      bar.evaluate((composerBar) => {
        const field = composerBar.querySelector('[data-testid="composer-field"]');
        return [composerBar, field].every(
          (element) =>
            element?.getAnimations().every((animation) => animation.playState !== "running") ??
            true,
        );
      }),
    )
    .toBe(true);
  const fieldBox = await composer.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    bottom: element.getBoundingClientRect().bottom,
  }));
  const sendTop = await bar
    .getByRole("button", { name: "Send", exact: true })
    .evaluate((element) => element.getBoundingClientRect().top);
  expect(fieldBox.scrollHeight).toBeGreaterThan(fieldBox.clientHeight);
  expect(fieldBox.clientHeight).toBeLessThanOrEqual(104);
  // Round both edges; a fractional bottom can sit just under a pixel past the slack.
  expect(Math.round(fieldBox.bottom)).toBeLessThanOrEqual(Math.round(sendTop) + 2);
  await captureScreenshot(page, testInfo, "composer-wrapped");
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }),
  );
  await expect(bar).toHaveAttribute("data-expanded", "true");

  await composer.fill("");
  await expect(composer).toHaveValue("");
  await expect(bar).toHaveAttribute("data-expanded", "false");

  await composer.fill(wrappedDraft);
  await expect(bar).toHaveAttribute("data-expanded", "true");
  await composer.press("Enter");
  await expect(composer).toHaveValue("");
  await expect(bar).toHaveAttribute("data-expanded", "false");
});

test("group chats share every context-menu action", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `group-organize-${stamp}@lares.test`, "password12", "Group Menu");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);

  const chiefId = activeBotId(page);
  const partner = await rpc<{ id: string }>(page, "bots/create", {
    name: "Partner",
    description: "",
    instructions: "",
    notifyOnFinish: true,
    computerMode: "team",
  });
  await rpc(page, "groups/create", {
    name: "Group menu",
    botIds: [chiefId, partner.id],
  });
  await page.reload();

  const sidebar = page.locator("aside").first();
  const group = sidebar.getByRole("button", { name: /^Group menu(?! copy)/ });
  await group.click({ button: "right" });
  for (const action of [
    "Pin",
    "Move to",
    "Mark as Unread",
    "Edit Profile",
    "Duplicate",
    "Export chat",
    "Clear conversation",
    "Archive",
    "Delete",
  ]) {
    await expect(page.getByRole("menuitem", { name: action, exact: true })).toBeVisible();
  }
  await captureScreenshot(page, testInfo, "group-context-menu-desktop");

  await page.getByRole("menuitem", { name: "Mark as Unread", exact: true }).click();
  await group.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Mark as Read", exact: true }).click();

  await group.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
  await expect(sidebar.locator('[data-sidebar-group="pinned"]')).toContainText("Group menu");

  await group.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Unpin", exact: true }).click();
  // Unpinning moves the row; a right-click mid-move opens no menu.
  await expect(
    sidebar.locator('[data-sidebar-group="pinned"]').filter({ hasText: "Group menu" }),
  ).toHaveCount(0);
  await expect(group).toBeVisible();
  await group.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to", exact: true }).hover();
  await page
    .getByRole("menu", { name: "Move to", exact: true })
    .getByRole("menuitem", { name: "New section", exact: true })
    .click();
  const sectionDialog = page.getByRole("dialog", { name: "New section" });
  await sectionDialog.getByLabel("Name").fill("Teams");
  await sectionDialog.getByRole("button", { name: "Create" }).click();
  await expect(sidebar.locator('[data-sidebar-group^="section:"]')).toContainText("Group menu");

  await group.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Clear conversation", exact: true }).click();
  await expect(
    page.getByRole("alertdialog", { name: "Clear Group menu’s conversation?" }),
  ).toBeVisible();
  await captureScreenshot(page, testInfo, "group-clear-conversation-confirmation");
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(
    page.getByRole("alertdialog", { name: "Clear Group menu’s conversation?" }),
  ).toHaveCount(0);

  await group.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Duplicate", exact: true }).click();
  const copy = sidebar.getByRole("button", { name: /^Group menu copy/ });
  await expect(copy).toBeVisible();

  await copy.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("alertdialog", { name: "Delete Group menu copy?" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();

  await copy.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await expect(sidebar.getByRole("button", { name: /^Group menu copy/ })).toHaveCount(0);
  await expect(sidebar.getByText("Archived", { exact: true })).toBeVisible();
  await sidebar.getByRole("button", { name: /^Archived/ }).click();
  await sidebar.getByText("Group menu copy", { exact: true }).click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Delete", exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "Restore", exact: true }).click();
  await expect(sidebar.getByRole("button", { name: /^Group menu copy/ })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await group.click({ button: "right" });
  await captureScreenshot(page, testInfo, "group-context-menu-mobile");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 800 });

  await group.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Edit Profile", exact: true }).click();
  await expect(page.getByTestId("side-panel")).toHaveAttribute("data-panel", "group-settings");
});

test("a snoozed bot leaves the list until it is unsnoozed", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `bot-snooze-${stamp}@lares.test`, "password12", "Test User");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);

  const sidebar = page.locator("aside").first();
  const bot = sidebar.getByRole("button", { name: /^Wick/ });

  await bot.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Snooze", exact: true }).hover();
  const snoozeMenu = page.getByRole("menu", { name: "Snooze", exact: true });
  await expect(snoozeMenu).toBeVisible();
  await captureScreenshot(page, testInfo, "snooze-menu");
  await snoozeMenu.getByRole("menuitem", { name: /^Tomorrow/ }).click();

  await expect(bot).toHaveCount(0);
  const shelf = sidebar.getByRole("button", { name: /^Snoozed/ });
  await expect(shelf).toContainText("1");
  await page.reload();
  await expect(shelf).toBeVisible();
  await expect(bot).toHaveCount(0);

  await shelf.click();
  await captureScreenshot(page, testInfo, "snoozed-shelf");
  // Shown on hover or keyboard focus.
  await sidebar.getByRole("button", { name: "Unsnooze Wick" }).focus();
  await page.keyboard.press("Enter");
  await expect(bot).toBeVisible();
  await expect(shelf).toHaveCount(0);
});
