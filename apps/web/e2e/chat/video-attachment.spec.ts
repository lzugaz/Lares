import path from "node:path";
import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, signup } from "../helpers/helpers";

const clip = path.join(import.meta.dirname, "../fixtures/clip.webm");

test("a video waits in the composer with its length and plays in the chat", async ({
  page,
}, testInfo) => {
  await signup(page, `video-${Date.now()}@lares.test`, "password12", "Video Sender");
  await completeOnboarding(page);
  const composer = page.getByRole("combobox", { name: /Message/ });
  await expect(composer).toBeVisible();

  await page.locator('input[type="file"]').setInputFiles(clip);
  await expect(page.getByRole("button", { name: "Preview clip.webm" })).toBeVisible();
  await expect(page.getByText("0:07")).toBeVisible();
  await captureScreenshot(page, testInfo, "composer-video-chip");

  await composer.fill("What happens here?");
  await composer.press("Enter");
  await expect(page.getByRole("button", { name: "Play clip.webm" }).first()).toBeVisible();
  await expect(page.getByText("0:07")).toBeVisible();
  await captureScreenshot(page, testInfo, "chat-video");

  await page.getByRole("button", { name: "Play clip.webm" }).first().click();
  await expect(page.locator("video[controls]")).toHaveJSProperty("readyState", 4);
});
