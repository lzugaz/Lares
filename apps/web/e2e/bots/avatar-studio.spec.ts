import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, openBotPanel, signup } from "../helpers/helpers";

test("bot settings open Avatar Studio on the Bot tab", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `avatar-studio-${stamp}@rakazo.test`, "password12", "Avatar Studio");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);

  await page.getByTestId("bot-settings-trigger").click();
  const settings = page.getByTestId("bot-settings");
  await expect(settings).toBeVisible();

  await settings.getByTestId("avatar-studio-trigger").click();
  const studio = page.getByTestId("avatar-studio");
  await expect(studio).toBeVisible();
  await expect(studio.getByText("Avatar Studio", { exact: true })).toBeVisible();
  await expect(studio.getByRole("tab", { name: "Bot", exact: true })).toBeVisible();
  await expect(studio.getByRole("tab", { name: "Upload", exact: true })).toBeVisible();
  await expect(studio.getByTestId("avatar-studio-bot-tab")).toBeVisible();

  await expect(studio.getByRole("tab", { name: "Original", exact: true })).toHaveCount(0);
  const styles = studio.locator("[data-lares-style][aria-pressed]");
  await expect(styles).toHaveCount(12);
  await expect(studio.locator('[aria-pressed="true"][data-lares-style]')).toHaveCount(1);

  const temple = studio.getByRole("button", { name: "Shape 8", exact: true });
  await temple.click();
  await expect(temple).toHaveAttribute("aria-pressed", "true");
  await expect(studio.locator(".rakazo-lares-avatar[data-lares-style='temple']")).toHaveCount(1);

  await studio.getByRole("button", { name: "Color #FFAF38" }).click();
  await expect(temple).toHaveAttribute("aria-pressed", "true");
  await captureScreenshot(page, testInfo, "avatar-studio-bot-tab");

  await studio.getByRole("button", { name: "Done", exact: true }).click();
  await page.reload();
  await openBotPanel(page);
  await page.getByTestId("bot-settings").getByTestId("avatar-studio-trigger").click();
  await expect(
    page.getByTestId("avatar-studio").getByRole("button", { name: "Shape 8", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await captureScreenshot(page, testInfo, "avatar-studio-saved-style");
});
