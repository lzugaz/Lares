-- The model that wrote a bot message. Both columns are nullable, so the previous release
-- keeps working beside this one and older messages show no model.
ALTER TABLE "messages" ADD COLUMN "modelProvider" TEXT;
ALTER TABLE "messages" ADD COLUMN "modelId" TEXT;
