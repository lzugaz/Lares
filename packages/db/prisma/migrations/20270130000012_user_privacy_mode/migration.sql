-- Additive with a default: the previous release never reads this column.
ALTER TABLE "user" ADD COLUMN "privacyMode" BOOLEAN NOT NULL DEFAULT false;
