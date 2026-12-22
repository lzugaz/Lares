-- Polling state for chat apps the server long-polls. Nullable, so the previous release is unaffected.
ALTER TABLE "messaging_installations"
  ADD COLUMN "pollOffset" BIGINT,
  ADD COLUMN "pollOffsetAt" TIMESTAMP(3),
  ADD COLUMN "pollProblem" TEXT;
