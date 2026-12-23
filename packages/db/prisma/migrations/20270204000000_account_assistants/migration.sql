-- Additive: the previous release never reads this table.
-- One row per account, ever. The primary key keeps it to one assistant per person, and the row
-- outlives the bot so a deleted assistant is not made again (hence no key on "botId").
CREATE TABLE "account_assistants" (
    "userId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_assistants_pkey" PRIMARY KEY ("userId")
);

CREATE UNIQUE INDEX "account_assistants_botId_key" ON "account_assistants"("botId");

ALTER TABLE "account_assistants" ADD CONSTRAINT "account_assistants_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Same policies as user_profiles.
ALTER TABLE "account_assistants" ENABLE ROW LEVEL SECURITY;
CREATE POLICY account_assistants_tenant ON "account_assistants"
  USING ("userId" = NULLIF(current_setting('app.user_id', true), ''));
CREATE POLICY account_assistants_system ON "account_assistants"
  USING ((SELECT app_rls_bypass()));
