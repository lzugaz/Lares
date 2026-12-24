-- Additive: the previous release never reads this table, and a wait it starts only goes without
-- follow-ups.
CREATE TABLE "waiting_items" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "since" TIMESTAMP(3) NOT NULL,
    "reminders" INTEGER NOT NULL DEFAULT 0,
    "nextReminderAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "waiting_items_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "waiting_items_kind_subjectId_key" ON "waiting_items"("kind", "subjectId");
CREATE INDEX "waiting_items_nextReminderAt_idx" ON "waiting_items"("nextReminderAt");
CREATE INDEX "waiting_items_userId_since_idx" ON "waiting_items"("userId", "since");
CREATE INDEX "waiting_items_threadId_idx" ON "waiting_items"("threadId");

ALTER TABLE "waiting_items" ADD CONSTRAINT "waiting_items_spaceId_fkey"
    FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "waiting_items" ADD CONSTRAINT "waiting_items_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "waiting_items" ADD CONSTRAINT "waiting_items_botId_fkey"
    FOREIGN KEY ("botId") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "waiting_items" ADD CONSTRAINT "waiting_items_threadId_fkey"
    FOREIGN KEY ("threadId") REFERENCES "threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lares_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "waiting_items" TO lares_app;
  END IF;
END $$;

ALTER TABLE "waiting_items" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "waiting_items_tenant" ON "waiting_items"
    USING ("spaceId" = current_setting('app.space_id', true) AND "userId" = current_setting('app.user_id', true));
CREATE POLICY "waiting_items_system" ON "waiting_items" USING ((SELECT app_rls_bypass()));

-- Runs already waiting join the list. Their first follow-up is spread from now, so an upgrade
-- does not send everything at once, and old waits are listed without follow-ups.
INSERT INTO "waiting_items" ("id", "spaceId", "userId", "botId", "threadId", "kind", "subjectId", "since", "nextReminderAt")
SELECT 'wait_' || r."id", r."spaceId", r."userId", r."botId", r."threadId", 'run', r."id", r."updatedAt",
       CASE WHEN r."status" = 'waiting_input' AND r."updatedAt" > (now() AT TIME ZONE 'utc') - interval '1 day'
            THEN (now() AT TIME ZONE 'utc') + interval '30 minutes' END
FROM "runs" r
WHERE r."status" IN ('waiting_input', 'waiting_takeover')
ON CONFLICT ("kind", "subjectId") DO NOTHING;
