-- Anthropic retired claude-sonnet-4-5, so saved choices of it move to claude-sonnet-5-5,
-- which the previous release also knows. Bedrock still serves the old model and is left alone.
CREATE TEMPORARY TABLE "_retired_model" ("provider" TEXT, "modelId" TEXT);
INSERT INTO "_retired_model" VALUES
  ('anthropic', 'claude-sonnet-4-5'),
  ('anthropic', 'claude-sonnet-4-5-20250929'),
  ('cloudflare-ai-gateway', 'claude-sonnet-4-5'),
  ('opencode', 'claude-sonnet-4-5');

UPDATE "bots" t SET "modelId" = 'claude-sonnet-5-5' FROM "_retired_model" r
  WHERE t."modelProvider" = r."provider" AND t."modelId" = r."modelId";
UPDATE "routines" t SET "modelId" = 'claude-sonnet-5-5' FROM "_retired_model" r
  WHERE t."modelProvider" = r."provider" AND t."modelId" = r."modelId";
UPDATE "space_policies" t SET "modelId" = 'claude-sonnet-5-5' FROM "_retired_model" r
  WHERE t."modelProvider" = r."provider" AND t."modelId" = r."modelId";
UPDATE "deployment_settings" t SET "defaultModelId" = 'claude-sonnet-5-5' FROM "_retired_model" r
  WHERE t."defaultModelProvider" = r."provider" AND t."defaultModelId" = r."modelId";
UPDATE "deployment_settings" t SET "deploymentModelId" = 'claude-sonnet-5-5' FROM "_retired_model" r
  WHERE t."deploymentModelProvider" = r."provider" AND t."deploymentModelId" = r."modelId";
UPDATE "organization_model_connections" t SET "modelId" = 'claude-sonnet-5-5' FROM "_retired_model" r
  WHERE t."provider" = r."provider" AND t."modelId" = r."modelId";
UPDATE "user_model_preferences" t SET "modelId" = 'claude-sonnet-5-5'
  FROM "user_model_credentials" c, "_retired_model" r
  WHERE c."id" = t."credentialId" AND c."provider" = r."provider" AND t."modelId" = r."modelId";
UPDATE "space_model_preferences" t SET "modelId" = 'claude-sonnet-5-5'
  FROM "user_model_credentials" c, "_retired_model" r
  WHERE c."id" = t."credentialId" AND c."provider" = r."provider" AND t."modelId" = r."modelId";

-- A list of fallbacks names each model once, so an old entry beside its replacement goes first.
DELETE FROM "user_model_role_choices" t USING "_retired_model" r
  WHERE t."provider" = r."provider" AND t."modelId" = r."modelId" AND EXISTS (
    SELECT 1 FROM "user_model_role_choices" kept
    WHERE kept."userId" = t."userId" AND kept."role" = t."role" AND kept."provider" = t."provider"
      AND kept."credentialId" IS NOT DISTINCT FROM t."credentialId"
      AND kept."creditOfferingId" IS NOT DISTINCT FROM t."creditOfferingId"
      AND (kept."modelId" = 'claude-sonnet-5-5'
        OR (kept."modelId" IN (SELECT "modelId" FROM "_retired_model")
          AND kept."position" < t."position")));
UPDATE "user_model_role_choices" t SET "modelId" = 'claude-sonnet-5-5' FROM "_retired_model" r
  WHERE t."provider" = r."provider" AND t."modelId" = r."modelId";
DELETE FROM "space_model_role_choices" t USING "_retired_model" r
  WHERE t."provider" = r."provider" AND t."modelId" = r."modelId" AND EXISTS (
    SELECT 1 FROM "space_model_role_choices" kept
    WHERE kept."spaceId" = t."spaceId" AND kept."userId" = t."userId" AND kept."role" = t."role"
      AND kept."provider" = t."provider"
      AND kept."credentialId" IS NOT DISTINCT FROM t."credentialId"
      AND kept."creditOfferingId" IS NOT DISTINCT FROM t."creditOfferingId"
      AND (kept."modelId" = 'claude-sonnet-5-5'
        OR (kept."modelId" IN (SELECT "modelId" FROM "_retired_model")
          AND kept."position" < t."position")));
UPDATE "space_model_role_choices" t SET "modelId" = 'claude-sonnet-5-5' FROM "_retired_model" r
  WHERE t."provider" = r."provider" AND t."modelId" = r."modelId";
DROP TABLE "_retired_model";
