-- Additive: a push channel has no phone number. The previous release only creates rows that have one.
ALTER TABLE "user_owner_contacts" ALTER COLUMN "phoneNumber" DROP NOT NULL;
