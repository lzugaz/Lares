-- Additive: the previous release never reads this table.
CREATE TABLE "user_knowledge_folders" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_knowledge_folders_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "user_knowledge_folders_userId_path_key" ON "user_knowledge_folders"("userId", "path");

ALTER TABLE "user_knowledge_folders" ADD CONSTRAINT "user_knowledge_folders_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Same policies as user_profiles.
ALTER TABLE "user_knowledge_folders" ENABLE ROW LEVEL SECURITY;
CREATE POLICY user_knowledge_folders_tenant ON "user_knowledge_folders"
  USING ("userId" = NULLIF(current_setting('app.user_id', true), ''));
CREATE POLICY user_knowledge_folders_system ON "user_knowledge_folders"
  USING ((SELECT app_rls_bypass()));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rakazo_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "user_knowledge_folders" TO rakazo_app;
  END IF;
END $$;
