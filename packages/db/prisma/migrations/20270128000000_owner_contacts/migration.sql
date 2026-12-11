-- Additive: the previous release never reads this table.
CREATE TABLE "user_owner_contacts" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "secretId" TEXT NOT NULL,
    "phoneNumber" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "codeHash" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "wrongCodes" INTEGER NOT NULL DEFAULT 0,
    "notifyChannel" TEXT,
    "windowStartedAt" TIMESTAMP(3),
    "sentInWindow" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_owner_contacts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "user_owner_contacts_userId_key" ON "user_owner_contacts"("userId");

ALTER TABLE "user_owner_contacts" ADD CONSTRAINT "user_owner_contacts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Same policies as payment_wallets.
ALTER TABLE "user_owner_contacts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY user_owner_contacts_tenant ON "user_owner_contacts"
  USING ("userId" = NULLIF(current_setting('app.user_id', true), ''));
CREATE POLICY user_owner_contacts_system ON "user_owner_contacts"
  USING (current_setting('app.rls_bypass', true) = 'on');
