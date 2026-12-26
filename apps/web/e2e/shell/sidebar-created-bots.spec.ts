import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, rpc, signup } from "../helpers/helpers";

function rosterRow(page: Page, name: RegExp) {
  return page.locator("[data-sidebar-group] [data-roster-bot-id]").filter({
    has: page.locator("[data-roster-bot-name]").filter({ hasText: name }),
  });
}

test("created bots appear as regular bots below the assistant", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `created-bots-${stamp}@lares.test`, "password12", "Test User");
  await completeOnboarding(page);

  const composer = page.locator('textarea[name="chat-message"]');
  await composer.fill("spawn a bot named Scout to research venues");
  await page.keyboard.press("Enter");

  const scout = rosterRow(page, /Scout/);
  const chief = rosterRow(page, /^Wick/);
  await expect(scout).toBeVisible({ timeout: 30_000 });
  await expect(chief).toBeVisible();
  const sidebar = page.locator("aside").first();
  await expect(sidebar.getByRole("button", { name: /^(Collapse|Expand) Wick$/ })).toHaveCount(0);
  // Both rows use the same inset; creation provenance must not indent a bot.
  const inset = (row: ReturnType<typeof rosterRow>) =>
    row.evaluate((element) => getComputedStyle(element).paddingInlineStart);
  expect(await inset(scout)).toEqual(await inset(chief));
  await page.mouse.move(1, 1);
  await captureScreenshot(page, testInfo, "sidebar-created-bots");

  // The Assistant has its own heading on top; the other bots follow, newest first.
  await rpc(page, "bots/create", { name: "Nova", computerMode: "team" });
  await page.reload();
  await expect(sidebar.locator("[data-roster-bot-name]")).toHaveText(["Wick", "Nova", "Scout"]);

  await scout.click();
  await expect(page).toHaveURL(/\/app\/[^/]+$/);
  await expect(page.getByPlaceholder("Message Scout")).toBeVisible();
});
