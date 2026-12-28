import { randomUUID } from "node:crypto";
import { createDb, openWaitingItem, runAsSystem } from "@lares/db";
import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, rpc, signup } from "../helpers/helpers";

test("coming back after a while shows once what needs you, failed and got done", async ({
  page,
}, testInfo) => {
  await signup(page, `away-${randomUUID()}@lares.test`, "password12", "Test User");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);
  const assistantBotId = page.url().split("/").at(-1)!;
  const card = page.getByTestId("away-brief");
  // Nothing happened yet, so there is nothing to say.
  await expect(card).toHaveCount(0);

  const names = ["Inbox", "Travel", "Research", "Invoices", "Garden", "News"];
  const bots: Array<{ id: string }> = [];
  for (const name of names) {
    bots.push(await rpc<{ id: string }>(page, "bots/create", { name }));
  }
  const { userId, spaceId } = await rpc<{ userId: string; spaceId: string }>(page, "me", {});
  await page.goto("about:blank");

  const { prisma, pool } = createDb(process.env.DATABASE_URL!);
  try {
    await runAsSystem("seed work done while the person was away", async () => {
      const ended = new Date(Date.now() - 60 * 60_000);
      const seed = async (index: number, status: "completed" | "failed", reply: string) => {
        const botId = bots[index]!.id;
        const thread = await prisma.thread.findUniqueOrThrow({ where: { botId } });
        const scope = { spaceId, botId, userId, threadId: thread.id };
        const task = await prisma.task.create({
          data: { ...scope, prompt: "report", status: "completed" },
        });
        const run = await prisma.run.create({
          data: {
            ...scope,
            taskId: task.id,
            trigger: "user",
            status,
            error: status === "failed" ? "The site did not answer." : null,
            completedAt: ended,
            createdAt: ended,
          },
        });
        const { _max } = await prisma.message.aggregate({
          where: { threadId: thread.id },
          _max: { seq: true },
        });
        const seq = (_max.seq ?? -1) + 1;
        const message = await prisma.message.create({
          data: {
            threadId: thread.id,
            seq,
            role: "bot",
            runId: run.id,
            blocks: [{ kind: "text", text: reply }],
          },
        });
        await prisma.thread.update({
          where: { id: thread.id },
          data: { nextMessageSeq: seq + 1 },
        });
        await prisma.threadRead.upsert({
          where: { threadId_userId: { threadId: thread.id, userId } },
          create: { threadId: thread.id, userId, spaceId, unread: true },
          update: { unread: true },
        });
        return { scope, run, message };
      };
      const question = await seed(0, "completed", "Should I send the reply to Sam today?");
      await openWaitingItem(prisma, {
        ...question.scope,
        kind: "reply",
        subjectId: question.message.id,
        now: ended,
      });
      const failure = await seed(1, "failed", "I could not finish this.");
      await openWaitingItem(prisma, {
        ...failure.scope,
        kind: "failure",
        subjectId: failure.run.id,
        now: ended,
      });
      await seed(2, "completed", "Compared **three** options and saved a summary.");
      await seed(3, "completed", "Filed this month's invoices.");
      await seed(4, "completed", "The watering plan is ready.");
      await seed(5, "completed", "Here is today's digest.");
      const lastActiveAt = new Date(Date.now() - 5 * 60 * 60_000);
      await prisma.awayState.upsert({
        where: { userId },
        create: { userId, lastActiveAt },
        update: { lastActiveAt, awayFrom: null, returnedAt: null },
      });
    });
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }

  await page.goto(`/app/${assistantBotId}`);
  await expect(card).toContainText("While you were away");
  await expect(card.getByRole("region", { name: "Needs your OK" })).toContainText("Inbox");
  await expect(card.getByRole("region", { name: "Failed" })).toContainText(
    "The site did not answer.",
  );
  await expect(card.getByRole("region", { name: "Done" })).toContainText("and 1 more");
  await captureScreenshot(page, testInfo, "away-brief");
  await page.emulateMedia({ colorScheme: "dark" });
  await captureScreenshot(page, testInfo, "away-brief-dark");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card).toBeVisible();
  await captureScreenshot(page, testInfo, "away-brief-phone");

  const seen = page.waitForResponse((response) => response.url().includes("/rpc/away/seen"));
  await card.getByRole("button", { name: "Dismiss" }).click();
  await seen;
  await expect(card).toHaveCount(0);

  const read = page.waitForResponse((response) => response.url().includes("/rpc/away/get"));
  await page.reload();
  await read;
  await expect(card).toHaveCount(0);
});
