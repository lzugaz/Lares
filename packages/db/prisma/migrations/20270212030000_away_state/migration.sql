-- Additive: the previous release never reads this table or column.
ALTER TABLE "user" ADD COLUMN "awayBrief" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "away_states" (
    "userId" TEXT NOT NULL,
    "lastActiveAt" TIMESTAMP(3) NOT NULL,
    "awayFrom" TIMESTAMP(3),
    "returnedAt" TIMESTAMP(3),

    CONSTRAINT "away_states_pkey" PRIMARY KEY ("userId")
);

ALTER TABLE "away_states" ADD CONSTRAINT "away_states_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Same policies as user_profiles.
ALTER TABLE "away_states" ENABLE ROW LEVEL SECURITY;
CREATE POLICY away_states_tenant ON "away_states"
  USING ("userId" = NULLIF(current_setting('app.user_id', true), ''));
CREATE POLICY away_states_system ON "away_states"
  USING ((SELECT app_rls_bypass()));
