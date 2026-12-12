-- Additive: the previous release never reads this table.
CREATE TABLE "user_profiles" (
    "userId" TEXT NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_profiles_pkey" PRIMARY KEY ("userId")
);

ALTER TABLE "user_profiles" ADD CONSTRAINT "user_profiles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Same policies as user_owner_contacts.
ALTER TABLE "user_profiles" ENABLE ROW LEVEL SECURITY;
CREATE POLICY user_profiles_tenant ON "user_profiles"
  USING ("userId" = NULLIF(current_setting('app.user_id', true), ''));
CREATE POLICY user_profiles_system ON "user_profiles"
  USING ((SELECT app_rls_bypass()));
