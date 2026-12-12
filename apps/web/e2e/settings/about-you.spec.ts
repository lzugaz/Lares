import type { AboutMe } from "@lares/contracts";
import { expect, test } from "@playwright/test";
import {
  captureScreenshot,
  completeOnboarding,
  openUserSettings,
  signup,
} from "../helpers/helpers";

test("the person reads, edits, deletes and forgets what bots know about them", async ({
  page,
}, testInfo) => {
  await signup(page, `about-you-${Date.now()}@lares.test`, "password12", "Reader");
  await completeOnboarding(page);

  // The offline server runs no bot that learns anything, so what they know is presented.
  let about: AboutMe = {
    location: "Denver, CO",
    profile: {
      revision: 3,
      entries: [
        { line: 0, text: "Goes by Sam" },
        { line: 1, text: "Vegetarian" },
        { line: 2, text: "Partner is Alex; daughter Mia is in second grade" },
      ],
    },
    bots: [
      {
        spaceId: "space-1",
        spaceName: "Home",
        botId: "bot-scout",
        botName: "Scout",
        documents: [
          {
            id: "doc-scout",
            revision: 2,
            archived: false,
            entries: [
              { line: 0, text: "Prefers short answers with the decision first" },
              { line: 1, text: "Reviews the weekly report on Fridays" },
            ],
          },
        ],
      },
      {
        spaceId: "space-1",
        spaceName: "Home",
        botId: "bot-chef",
        botName: "Chef",
        documents: [
          {
            id: "doc-chef",
            revision: 1,
            archived: false,
            entries: [{ line: 0, text: "Cooks for four on weekdays" }],
          },
        ],
      },
    ],
  };
  const edits: unknown[] = [];
  const forgets: unknown[] = [];
  await page.route("**/rpc/aboutMe/read", (route) => route.fulfill({ json: { json: about } }));
  await page.route("**/rpc/aboutMe/edit", async (route) => {
    const { json } = route.request().postDataJSON() as {
      json: { documentId?: string; line: number; content: string | null };
    };
    edits.push(json);
    const update = (entries: AboutMe["profile"]["entries"]) =>
      entries.flatMap((entry) =>
        entry.line !== json.line
          ? [entry]
          : json.content === null
            ? []
            : [{ ...entry, text: json.content }],
      );
    about = {
      ...about,
      profile: json.documentId
        ? about.profile
        : { ...about.profile, entries: update(about.profile.entries) },
      bots: about.bots.map((bot) => ({
        ...bot,
        documents: bot.documents.map((doc) =>
          doc.id === json.documentId ? { ...doc, entries: update(doc.entries) } : doc,
        ),
      })),
    };
    await route.fulfill({ json: { json: { ok: true } } });
  });
  await page.route("**/rpc/aboutMe/forgetAll", async (route) => {
    forgets.push(true);
    about = { location: null, profile: { revision: 0, entries: [] }, bots: [] };
    await route.fulfill({ json: { json: { ok: true } } });
  });

  await page.setViewportSize({ width: 1280, height: 1000 });
  const settings = await openUserSettings(page);
  await settings.getByTestId("settings-nav-memory").click();
  const section = settings.getByTestId("about-you");
  await expect(section.getByText("Goes by Sam")).toBeVisible();
  await expect(section.getByTestId("about-you-bot-bot-scout")).toContainText("Scout");
  await captureScreenshot(page, testInfo, "about-you-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await captureScreenshot(page, testInfo, "about-you-dark");
  await page.emulateMedia({ colorScheme: "light" });

  const row = (text: string) => section.locator('[data-slot="settings-row"]', { hasText: text });
  await row("Vegetarian").getByRole("button", { name: "Edit", exact: true }).click();
  await section.getByRole("textbox", { name: "Edit", exact: true }).fill("Vegan");
  await captureScreenshot(page, testInfo, "about-you-edit");
  await page.keyboard.press("Enter");
  await expect(section.getByText("Vegan", { exact: true })).toBeVisible();

  await row("Cooks for four").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(section.getByText("Cooks for four")).toHaveCount(0);
  expect(edits).toEqual([
    { revision: 3, line: 1, content: "Vegan" },
    { documentId: "doc-chef", revision: 1, line: 0, content: null },
  ]);

  await section.getByRole("button", { name: "Forget everything about me" }).click();
  await captureScreenshot(page, testInfo, "about-you-forget");
  await page.getByRole("button", { name: "Forget everything", exact: true }).click();
  await expect(section.getByText("Nothing yet.", { exact: false })).toBeVisible();
  expect(forgets).toHaveLength(1);
});
