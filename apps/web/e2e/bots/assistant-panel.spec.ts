import { expect, test } from "@playwright/test";
import {
  captureScreenshot,
  completeOnboarding,
  openBotPanel,
  openBotSettings,
  rpc,
  signup,
} from "../helpers/helpers";

test("the personal assistant has its own heading, goals and say in how often it writes", async ({
  page,
}, testInfo) => {
  await signup(page, `assistant-panel-${Date.now()}@lares.test`, "password12", "Test User");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);
  const sidebar = page.locator("aside").first();
  await expect(sidebar.getByText("Personal assistant", { exact: true })).toBeVisible();

  const botId = page.url().split("/").at(-1)!;
  await rpc(page, "scratchpad/create", { botId, title: "Week in Lisbon" });
  const [goal] = await rpc<Array<{ id: string }>>(page, "scratchpad/list", { botId });
  await rpc(page, "scratchpad/update", {
    itemId: goal!.id,
    steps: [
      { title: "Pick the dates", done: true },
      { title: "Compare flights", done: false },
      { title: "Find a place to stay", done: false },
    ],
  });

  await openBotPanel(page);
  const settings = page.getByTestId("bot-settings");
  const goals = settings.getByTestId("bot-goals");
  await expect(goals).toContainText("1 of 3 steps");
  // A goal is not listed a second time as plain open work.
  await expect(settings.getByTestId("bot-scratchpad")).toHaveCount(0);
  await goals.getByRole("button", { name: /Week in Lisbon/ }).click();
  await goals.getByRole("checkbox", { name: "Compare flights" }).click();
  await expect(goals).toContainText("2 of 3 steps");
  const notes = goals.getByRole("textbox", { name: "Notes" });
  await notes.fill("Fly from Boston, not New York.");
  await notes.blur();
  await expect
    .poll(async () => (await rpc<Array<{ notes: string }>>(page, "scratchpad/list", { botId }))[0])
    .toMatchObject({ notes: "Fly from Boston, not New York." });
  await captureScreenshot(page, testInfo, "assistant-panel-goals");

  await openBotSettings(page);
  const pace = settings.getByRole("combobox", { name: /^Writes to you first/ });
  await pace.click();
  await page.getByRole("option", { name: "Less often" }).click();
  await captureScreenshot(page, testInfo, "assistant-messages-you-first");
  await page.reload();
  await openBotSettings(page);
  await expect(pace).toContainText("Less often");
});
