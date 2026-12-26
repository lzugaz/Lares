import { expect, test } from "@playwright/test";
import {
  captureScreenshot,
  completeOnboarding,
  createNamedBot,
  openBotSettings,
  openUserSettings,
  signup,
} from "../helpers/helpers";

test("tables are made, edited in the grid, shared with bots and updated live", async ({
  page,
  browser,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const email = `tables-${Date.now()}@lares.test`;
  await signup(page, email, "password12", "Tables QA");
  await completeOnboarding(page);
  await createNamedBot(page, "Planner");
  const botUrl = page.url();

  await page.getByTestId("user-menu-trigger").click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = await openUserSettings(page, "labs");
  await settings.getByTestId("lab-tables-toggle").click();
  await expect(settings.getByTestId("lab-tables-toggle")).toBeChecked();
  await settings.getByRole("button", { name: "Close user settings" }).click();

  const apps = page.getByTestId("sidebar-apps");
  await apps.getByRole("link", { name: "Tables" }).click();
  await expect(page).toHaveURL(/\/app\/tables$/);
  await expect(page.getByText("No tables yet", { exact: true })).toBeVisible();
  // The page takes the chat's place beside the sidebar, and the chat comes back from there.
  await expect(apps.getByRole("link", { name: "Tables" })).toHaveAttribute("aria-current", "page");
  await captureScreenshot(page, testInfo, "tables-empty");
  await page
    .getByTestId("bots-sidebar")
    .getByRole("button", { name: /^Planner/ })
    .click();
  await expect(page).toHaveURL(botUrl);
  await expect(page.getByPlaceholder("Message Planner")).toBeVisible();
  await page.reload();
  await apps.getByRole("link", { name: "Tables" }).click();
  await page.reload();
  await expect(page).toHaveURL(/\/app\/tables$/);
  await expect(page.getByText("No tables yet", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "tables-phone");
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
  await page.getByRole("button", { name: "Open navigation" }).click();
  await captureScreenshot(page, testInfo, "sidebar-apps-phone");
  await apps.getByRole("link", { name: "Tables" }).click();
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.getByRole("button", { name: "New table", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New table" });
  await dialog.getByLabel("Name", { exact: true }).fill("Job applications");
  await dialog.getByLabel("Import a CSV file (optional)").setInputFiles({
    name: "jobs.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Company,Salary,Applied\nAcme,120000,2026-03-01\nBirch,95000,2026-03-09\nCedar,,2026-02-11\n",
    ),
  });
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/tables\/.+/);
  const grid = page.getByRole("table");
  await expect(grid.getByLabel("Company")).toHaveCount(3);
  await captureScreenshot(page, testInfo, "tables-grid");

  // Inline edit, saved when focus leaves the cell.
  await grid.getByLabel("Company").first().fill("Acme Corp");
  await grid.getByLabel("Salary").first().press("Tab");
  await page.reload();
  await expect(grid.getByLabel("Company").first()).toHaveValue("Acme Corp");

  // Escape leaves the cell as it was.
  await grid.getByLabel("Company").first().fill("Not this");
  await grid.getByLabel("Company").first().press("Escape");
  await expect(grid.getByLabel("Company").first()).toHaveValue("Acme Corp");
  await page.reload();
  await expect(grid.getByLabel("Company").first()).toHaveValue("Acme Corp");

  // A second client's edit shows up here without a reload.
  const other = await browser.newContext({ storageState: await page.context().storageState() });
  const peer = await other.newPage();
  await peer.goto(page.url());
  await peer.getByRole("button", { name: "New row" }).click();
  await expect(peer.getByLabel("Company")).toHaveCount(4);
  await expect(page.getByText("4 rows", { exact: true })).toBeVisible();
  await other.close();

  // Sort and filter.
  await grid.getByRole("button", { name: /Salary/ }).click();
  await page.getByRole("menuitem", { name: "Sort descending" }).click();
  await expect(grid.getByLabel("Salary").first()).toHaveValue("120000");
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("button", { name: "Add filter" }).click();
  await page.getByLabel("Value").fill("birch");
  await expect(grid.getByLabel("Company")).toHaveCount(1);
  await captureScreenshot(page, testInfo, "tables-filtered");
  // Another column's filter runs the condition it shows.
  await page.getByLabel("Column", { exact: true }).click();
  await page.getByRole("option", { name: "Applied" }).click();
  await page.getByLabel("Value").fill("2026-03-09");
  await expect(grid.getByLabel("Company")).toHaveCount(1);
  await expect(grid.getByLabel("Company")).toHaveValue("Birch");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Filter/ }).click();
  await page.getByRole("button", { name: "Remove filter" }).click();
  await page.keyboard.press("Escape");

  // Link the table to a bot from the table, then see and remove it in the bot's settings.
  const linkedBots = page.getByRole("button", { name: "Linked bots" });
  await linkedBots.click();
  await page.getByRole("menuitemcheckbox", { name: "Planner" }).click();
  await expect(linkedBots).toContainText("Planner");
  await page.keyboard.press("Escape");
  await captureScreenshot(page, testInfo, "tables-linked");

  await page.getByRole("button", { name: "Share with bots" }).click();
  const share = page.getByRole("dialog", { name: "Share with bots" });
  await expect(share.getByRole("checkbox", { name: "Edit Planner" })).toBeChecked();
  await share.getByRole("checkbox", { name: "View Planner" }).click();
  await expect(share.getByRole("checkbox", { name: "Edit Planner" })).not.toBeChecked();
  await captureScreenshot(page, testInfo, "tables-share");
  await page.keyboard.press("Escape");

  await page.getByRole("link", { name: "Back to tables" }).click();
  await expect(page.getByRole("link", { name: /Job applications/ })).toContainText("4 rows");
  await captureScreenshot(page, testInfo, "tables-list");

  // The bot's settings list the link made above; unlinking there offers the table again.
  // Planner lost view access above, which dropped the link, so link it afresh.
  await page.getByRole("link", { name: /Job applications/ }).click();
  await page.getByRole("button", { name: "Share with bots" }).click();
  await share.getByRole("checkbox", { name: "Edit Planner" }).click();
  await expect(share.getByRole("checkbox", { name: "Edit Planner" })).toBeChecked();
  await page.keyboard.press("Escape");
  await page.goto(botUrl);
  await openBotSettings(page);
  await page.getByRole("button", { name: "Link a table" }).click();
  await page.getByRole("menuitem", { name: "Job applications" }).click();
  const unlink = page.getByRole("button", { name: "Unlink Job applications" });
  await expect(unlink).toBeVisible();
  await captureScreenshot(page, testInfo, "tables-bot-settings");
  await unlink.click();
  await expect(unlink).toHaveCount(0);
  await page.goto(new URL("/app/tables", botUrl).toString());

  // A table longer than one request answers is read on.
  await page.getByRole("button", { name: "New table", exact: true }).click();
  await dialog.getByLabel("Name", { exact: true }).fill("Long");
  await dialog.getByLabel("Import a CSV file (optional)").setInputFiles({
    name: "long.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(`Item\n${Array.from({ length: 620 }, (_, i) => `Row ${i}`).join("\n")}\n`),
  });
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(grid.getByLabel("Item")).toHaveCount(200);
  for (const count of [400, 600, 620]) {
    await page.getByRole("button", { name: "Show more" }).click();
    await expect(grid.getByLabel("Item")).toHaveCount(count);
  }
  await page.goto(new URL("/app/tables", botUrl).toString());

  await page.setViewportSize({ width: 390, height: 800 });
  await expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await captureScreenshot(page, testInfo, "tables-list-narrow");
});
