-- A bot's linked tables: where it records that kind of data. A link grants no access.
CREATE TABLE "data_table_bot_links" (
    "tableId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_table_bot_links_pkey" PRIMARY KEY ("tableId","botId")
);

CREATE INDEX "data_table_bot_links_botId_idx" ON "data_table_bot_links"("botId");

ALTER TABLE "data_table_bot_links" ADD CONSTRAINT "data_table_bot_links_tableId_fkey"
    FOREIGN KEY ("tableId") REFERENCES "data_tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "data_table_bot_links" ADD CONSTRAINT "data_table_bot_links_botId_fkey"
    FOREIGN KEY ("botId") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lares_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "data_table_bot_links" TO lares_app;
  END IF;
END $$;

ALTER TABLE "data_table_bot_links" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "data_table_bot_links_tenant" ON "data_table_bot_links"
    USING (EXISTS (
        SELECT 1 FROM "data_tables" t
        WHERE t."id" = "data_table_bot_links"."tableId"
          AND t."spaceId" = NULLIF(current_setting('app.space_id', true), '')
      ));
CREATE POLICY "data_table_bot_links_system" ON "data_table_bot_links"
    USING ((SELECT app_rls_bypass()));
