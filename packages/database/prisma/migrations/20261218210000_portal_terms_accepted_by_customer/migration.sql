-- Pay with ARAF account holders accept the Terms and Privacy Notice themselves, on their first visit.
-- An account can therefore exist before acceptance.
ALTER TABLE "customer_portal_accounts" ALTER COLUMN "termsAcceptedAt" DROP NOT NULL;
ALTER TABLE "customer_portal_accounts" ALTER COLUMN "termsVersion" DROP NOT NULL;
ALTER TABLE "customer_portal_accounts" ALTER COLUMN "privacyAcceptedAt" DROP NOT NULL;
ALTER TABLE "customer_portal_accounts" ALTER COLUMN "privacyVersion" DROP NOT NULL;

-- Accounts created by Dear & Daily sign-in were recorded as having accepted texts they were never shown.
-- Clear that so they are asked properly on their next visit.
UPDATE "customer_portal_accounts"
   SET "termsAcceptedAt" = NULL, "termsVersion" = NULL, "privacyAcceptedAt" = NULL, "privacyVersion" = NULL
 WHERE "supabaseUserId" LIKE 'dd:%';
