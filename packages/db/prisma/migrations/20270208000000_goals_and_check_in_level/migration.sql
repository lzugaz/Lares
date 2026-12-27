-- Additive: the previous release ignores both, so its bots keep the daily pace and show a goal as open work.
ALTER TABLE "scratchpad_items" ADD COLUMN "steps" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "bots" ADD COLUMN "checkInLevel" TEXT NOT NULL DEFAULT 'normal';
