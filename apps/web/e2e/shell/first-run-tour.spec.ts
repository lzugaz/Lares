import { expect, test } from "@playwright/test";
import { completeOnboarding, signup } from "../helpers/helpers";

test("the first-run tour shows once, leaves the app usable and replays from Settings", async ({
  page,
}) => {
  const email = `tour-${Date.now()}@example.test`;
  await signup(page, email, "password-1234", "Sam", undefined, { tour: true });
  await completeOnboarding(page);

  const tour = page.getByTestId("first-run-tour");
  const next = tour.getByRole("button", { name: "Next" });
  await expect(tour).toContainText("Message a bot");
  await expect(page.getByTestId("onboarding-checklist")).toHaveCount(0);
  for (const title of [
    "Bot settings",
    "Connect an app",
    "Create a routine",
    "Add a bot or group",
  ]) {
    await next.press("Enter");
    await expect(tour).toContainText(title);
  }
  await tour.getByRole("button", { name: "Done" }).press("Enter");
  await expect(tour).toHaveCount(0);
  await expect(page.getByTestId("onboarding-checklist")).toBeVisible();

  await page.reload();
  await expect(page.getByTestId("onboarding-checklist")).toBeVisible();
  await expect(tour).toHaveCount(0);

  await page.getByTestId("user-menu-trigger").click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Replay" }).click();
  await expect(tour).toContainText("Message a bot");

  // Escape in the message box belongs to the chat; from inside the card it skips.
  await page.locator('[data-tour="composer"] textarea').press("Escape");
  await expect(tour).toBeVisible();
  await next.press("Escape");
  await expect(tour).toHaveCount(0);
});
