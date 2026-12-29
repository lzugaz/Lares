import { expect, test } from "@playwright/test";
import { captureScreenshot } from "../helpers/helpers";

const fixture = "/e2e/fixtures/table-cells.html";

test("table cells wrap instead of being cut off", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const name of ["wide", "links", "grid", "markdown"]) {
    await page.goto(`${fixture}?case=${name}`);
    await expect(page.getByRole("table")).toBeVisible();
    // Nothing is wider than the box that holds it, except behind a "Show more".
    const cut = await page.locator("td *").evaluateAll((elements) =>
      elements
        .filter((element) => getComputedStyle(element).textOverflow === "ellipsis")
        .filter((element) => element.scrollWidth > element.clientWidth + 1)
        .map((element) => element.textContent),
    );
    expect(cut, name).toEqual([]);
    await captureScreenshot(page, testInfo, `table-cells-${name}`);
  }
});

test("a wide table shows there is more to the side until scrolled to the end", async ({ page }) => {
  await page.goto(`${fixture}?case=wide`);
  const shade = page.locator('[data-slot="more-to-side"]');
  await expect(shade).toBeVisible();
  await page.getByRole("table").evaluate((table) => table.parentElement?.scrollTo(100_000, 0));
  await expect(shade).toHaveCount(0);
});

test("a very long cell shows its start until Show more", async ({ page }) => {
  await page.goto(`${fixture}?case=huge`);
  const table = page.getByRole("table");
  await expect(table).toBeVisible();
  expect((await table.boundingBox())!.height).toBeLessThan(400);
  await table.getByRole("button", { name: "Show more" }).click();
  await expect(table.getByText("THE END")).toBeVisible();
});

test("a long value on the Tables page opens in full when read-only", async ({ page }) => {
  await page.goto(`${fixture}?case=grid&readonly=1`);
  await page.locator("tbody button").first().click();
  await expect(page.locator("textarea[readonly]").last()).toHaveValue(/THE END$/);
});
