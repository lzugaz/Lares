-- Additive: the previous release never reads this table.
CREATE TABLE "memory_embeddings" (
    "spaceId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "vector" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "memory_embeddings_pkey" PRIMARY KEY ("spaceId","model","contentHash")
);

ALTER TABLE "memory_embeddings" ADD CONSTRAINT "memory_embeddings_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "memory_embeddings" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "memory_embeddings_tenant" ON "memory_embeddings"
    USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY "memory_embeddings_system" ON "memory_embeddings"
    USING ((SELECT app_rls_bypass()));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rakazo_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "memory_embeddings" TO rakazo_app;
  END IF;
END $$;
