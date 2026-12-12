-- Route the owner-contact bypass through the keyed check like every other table.
DROP POLICY IF EXISTS user_owner_contacts_system ON "user_owner_contacts";
CREATE POLICY user_owner_contacts_system ON "user_owner_contacts"
  USING ((SELECT app_rls_bypass()));
