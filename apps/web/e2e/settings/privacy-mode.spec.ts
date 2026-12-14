import { expect, test } from "@playwright/test";
import {
  captureScreenshot,
  completeOnboarding,
  openUserSettings,
  signup,
} from "../helpers/helpers";

for (const scheme of ["light", "dark"] as const) {
  test(`privacy mode switch and indicator (${scheme})`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: scheme });
    await signup(page, `privacy-${scheme}-${Date.now()}@lares.test`, "password12", "Privacy");
    await completeOnboarding(page);

    await expect(page.getByTestId("privacy-mode-indicator")).toHaveCount(0);
    const settings = await openUserSettings(page);
    const toggle = settings.getByTestId("privacy-mode-toggle");
    await toggle.scrollIntoViewIfNeeded();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("privacy-mode-indicator")).toBeVisible();
    await captureScreenshot(page, testInfo, `privacy-mode-on-${scheme}`);

    await page.keyboard.press("Escape");
    await expect(page.getByTestId("privacy-mode-indicator")).toBeVisible();
    await captureScreenshot(page, testInfo, `privacy-mode-indicator-${scheme}`);

    await openUserSettings(page);
    await toggle.click();
    await expect(page.getByTestId("privacy-mode-indicator")).toHaveCount(0);
  });
}
