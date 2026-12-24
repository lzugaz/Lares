import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, rpc, signup } from "../helpers/helpers";

test("user bubbles stay neutral while Send wears the avatar color in both themes", async ({
  page,
}, testInfo) => {
  await signup(page, `bubble-colors-${Date.now()}@lares.test`, "password12", "Bubble Demo");
  await completeOnboarding(page);
  // The Assistant's look is fixed, so the color goes on a bot of the person's own.
  const bot = await rpc<{ id: string }>(page, "bots/create", {
    name: "Alpha",
    computerMode: "team",
  });
  await rpc(page, "bots/update", { botId: bot.id, color: "#FF781C" });
  await page.goto(`/app/${bot.id}`);

  const message = "Let's plan the week ahead.";
  const composer = page.getByRole("combobox", { name: /^Message/ });
  await composer.fill(message);
  // The bubble shows before the server stores the send; wait for that before reloading.
  const stored = page.waitForResponse(
    (response) => response.url().includes("/rpc/threads/send") && response.ok(),
  );
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await stored;
  const bubble = page.getByTestId("message-user-bubble").filter({ hasText: message });
  await expect(bubble).toBeVisible();

  for (const [theme, ink, tint] of [
    ["dark", "rgb(239, 235, 227)", "rgb(50, 45, 40)"],
    ["light", "rgb(27, 26, 24)", "rgb(226, 220, 207)"],
  ] as const) {
    await page.evaluate((theme) => localStorage.setItem("lares.uiAppearance", theme), theme);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(bubble).toHaveCSS("color", ink);
    await expect(bubble).toHaveCSS("background-color", tint);
    // The send button stays quiet on an empty draft...
    const send = page.getByRole("button", { name: "Send", exact: true });
    await expect(send).toBeDisabled();
    await expect(send).not.toHaveCSS("background-color", "rgb(241, 107, 0)");
    await captureScreenshot(page, testInfo, `chat-bubble-avatar-color-${theme}`);
    // ...and wears the bot's color once there is something to send.
    await composer.fill("And the week after.");
    await expect(send).toHaveCSS("background-color", "rgb(241, 107, 0)");
    await expect(send).toHaveCSS("color", "rgb(255, 255, 255)");
    await captureScreenshot(page, testInfo, `chat-send-button-bot-color-${theme}`);
    await composer.fill("");
  }
});
