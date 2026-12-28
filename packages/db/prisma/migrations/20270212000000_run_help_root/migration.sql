-- Nullable: the previous release neither writes nor reads it.
ALTER TABLE "runs" ADD COLUMN "helpRootRunId" TEXT;

CREATE INDEX "runs_helpRootRunId_idx" ON "runs"("helpRootRunId");
