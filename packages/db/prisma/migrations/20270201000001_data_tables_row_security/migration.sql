DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lares_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "data_tables" TO lares_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "data_table_rows" TO lares_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "data_table_bot_access" TO lares_app;
  END IF;
END $$;

ALTER TABLE "data_tables" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "data_tables_tenant" ON "data_tables"
    USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY "data_tables_system" ON "data_tables"
    USING ((SELECT app_rls_bypass()));

ALTER TABLE "data_table_rows" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "data_table_rows_tenant" ON "data_table_rows"
    USING ("spaceId" = NULLIF(current_setting('app.space_id', true), '')
      AND EXISTS (
        SELECT 1 FROM "data_tables" t
        WHERE t."id" = "data_table_rows"."tableId"
          AND t."spaceId" = "data_table_rows"."spaceId"
      ));
CREATE POLICY "data_table_rows_system" ON "data_table_rows"
    USING ((SELECT app_rls_bypass()));

ALTER TABLE "data_table_bot_access" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "data_table_bot_access_tenant" ON "data_table_bot_access"
    USING (EXISTS (
        SELECT 1 FROM "data_tables" t
        WHERE t."id" = "data_table_bot_access"."tableId"
          AND t."spaceId" = NULLIF(current_setting('app.space_id', true), '')
      ));
CREATE POLICY "data_table_bot_access_system" ON "data_table_bot_access"
    USING ((SELECT app_rls_bypass()));
