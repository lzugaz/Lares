-- Additive: the previous release never reads this table.
CREATE TABLE "purchase_limits" (
    "userId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchase_limits_pkey" PRIMARY KEY ("userId")
);

ALTER TABLE "purchase_limits" ADD CONSTRAINT "purchase_limits_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A user's own, in every Space, as spending_limits.
ALTER TABLE "purchase_limits" ENABLE ROW LEVEL SECURITY;
CREATE POLICY purchase_limits_tenant ON "purchase_limits"
  USING ("userId" = NULLIF(current_setting('app.user_id', true), ''));
CREATE POLICY purchase_limits_system ON "purchase_limits"
  USING ((SELECT app_rls_bypass()));
