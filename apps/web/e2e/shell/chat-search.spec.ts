import { expect, test } from "@playwright/test";
import {
  activeBotId,
  captureScreenshot,
  completeOnboarding,
  rpc,
  signup,
} from "../helpers/helpers";

test("search finds an older message and opens the chat at it", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `search-${stamp}@lares.test`, "password12", "Search Tester");
  await completeOnboarding(page);
  const botId = activeBotId(page);

  // Older than a page of chat, so opening it has to load around the message.
  const target = "The heron itinerary: 明日のミーティングは三時からです";
  await rpc(page, "threads/send", { botId, text: target, clientNonce: `target-${stamp}` });
  for (let index = 0; index < 30; index++)
    await rpc(page, "threads/send", {
      botId,
      text: `heron follow-up ${index}`,
      clientNonce: `filler-${stamp}-${index}`,
    });
  await page.reload();

  await page.getByRole("combobox", { name: /Message/ }).waitFor();
  await page.keyboard.press("ControlOrMeta+Shift+F");
  const search = page.locator('input[name="sidebar-search"]');
  await expect(search).toBeFocused();

  await search.fill("heron");
  const results = page.locator("[data-search-result]");
  await expect(results.locator("mark").first()).toHaveText("heron");
  await captureScreenshot(page, testInfo, "chat-search-results");
  await page.getByRole("button", { name: "Older messages" }).click();
  await expect(results.filter({ hasText: "itinerary" }).first()).toBeVisible();

  await search.fill("zzzz-nothing");
  await expect(
    page.getByTestId("bots-sidebar").getByText("No results", { exact: true }),
  ).toBeVisible();

  await search.fill("ミーティング");
  const hit = results.filter({ hasText: "itinerary" }).first();
  await expect(hit.locator("mark")).toHaveText("ミーティング");
  await search.press("ArrowDown");
  await expect(results.first()).toBeFocused();
  await page.keyboard.press("Enter");

  // The bot's reply repeats the message, so on a slow run the newest match is that reply.
  const rows = page.getByTestId("transcript").locator("[data-message-id]").filter({
    hasText: "heron itinerary",
  });
  await expect
    .poll(() =>
      rows.evaluateAll((found) =>
        found.some((row) => {
          const { top, bottom } = row.getBoundingClientRect();
          const chat = row.closest('[data-testid="transcript"]')!.getBoundingClientRect();
          return bottom > chat.top && top < chat.bottom;
        }),
      ),
    )
    .toBe(true);
  await captureScreenshot(page, testInfo, "chat-search-opened");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.keyboard.press("ControlOrMeta+Shift+F");
  await search.fill("heron");
  await expect(results.locator("mark").first()).toBeVisible();
  await captureScreenshot(page, testInfo, "chat-search-phone");
});
