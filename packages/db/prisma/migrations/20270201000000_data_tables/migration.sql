-- CreateTable
CREATE TABLE "data_tables" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "columns" JSONB NOT NULL,
    "defaultBotAccess" TEXT,
    "createdByBotId" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "data_tables_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_table_rows" (
    "id" TEXT NOT NULL,
    "tableId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "values" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "data_table_rows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_table_bot_access" (
    "tableId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "permission" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_table_bot_access_pkey" PRIMARY KEY ("tableId","botId")
);

-- CreateIndex
CREATE INDEX "data_tables_spaceId_updatedAt_idx" ON "data_tables"("spaceId", "updatedAt");

-- CreateIndex
CREATE INDEX "data_table_rows_tableId_createdAt_id_idx" ON "data_table_rows"("tableId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "data_table_bot_access_botId_idx" ON "data_table_bot_access"("botId");

-- AddForeignKey
ALTER TABLE "data_tables" ADD CONSTRAINT "data_tables_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_tables" ADD CONSTRAINT "data_tables_createdByBotId_fkey" FOREIGN KEY ("createdByBotId") REFERENCES "bots"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_tables" ADD CONSTRAINT "data_tables_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_table_rows" ADD CONSTRAINT "data_table_rows_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "data_tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_table_rows" ADD CONSTRAINT "data_table_rows_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_table_bot_access" ADD CONSTRAINT "data_table_bot_access_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "data_tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_table_bot_access" ADD CONSTRAINT "data_table_bot_access_botId_fkey" FOREIGN KEY ("botId") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;
