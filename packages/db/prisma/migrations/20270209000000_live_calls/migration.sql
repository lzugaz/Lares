-- Live calls are off until a person turns them on. Both columns are nullable, so the
-- previous release keeps working beside this one.
ALTER TABLE "user" ADD COLUMN "liveCallProvider" TEXT;
ALTER TABLE "user" ADD COLUMN "liveCallModel" TEXT;
