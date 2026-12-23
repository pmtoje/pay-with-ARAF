-- Separate customer portal authentication from financing/KYC identity.
-- BVN remains on customers and is only used by the financing identity-verification journey.

CREATE TABLE "customer_portal_accounts" (
  "id" TEXT NOT NULL,
  "environment" "Environment" NOT NULL,
  "email" TEXT NOT NULL,
  "emailNormalized" TEXT NOT NULL,
  "emailVerifiedAt" TIMESTAMP(3),
  "supabaseUserId" TEXT NOT NULL,
  "fullName" TEXT NOT NULL,
  "phoneEncrypted" TEXT,
  "customerId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "termsAcceptedAt" TIMESTAMP(3) NOT NULL,
  "termsVersion" TEXT NOT NULL,
  "privacyAcceptedAt" TIMESTAMP(3) NOT NULL,
  "privacyVersion" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "customer_portal_accounts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customer_portal_accounts_customerId_fkey"
    FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "customer_portal_accounts_environment_emailNormalized_key"
  ON "customer_portal_accounts"("environment", "emailNormalized");
CREATE UNIQUE INDEX "customer_portal_accounts_environment_supabaseUserId_key"
  ON "customer_portal_accounts"("environment", "supabaseUserId");
CREATE UNIQUE INDEX "customer_portal_accounts_customerId_key"
  ON "customer_portal_accounts"("customerId");

-- Existing BVN-verified sessions remain valid. New sessions can belong to a portal account
-- before that account has any KYC customer record.
ALTER TABLE "customer_portal_sessions"
  ALTER COLUMN "customerId" DROP NOT NULL,
  ADD COLUMN "loginAccountId" TEXT;

ALTER TABLE "customer_portal_sessions"
  ADD CONSTRAINT "customer_portal_sessions_loginAccountId_fkey"
    FOREIGN KEY ("loginAccountId") REFERENCES "customer_portal_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "customer_portal_sessions_has_identity_check"
    CHECK ("customerId" IS NOT NULL OR "loginAccountId" IS NOT NULL);

CREATE INDEX "customer_portal_sessions_loginAccountId_idx"
  ON "customer_portal_sessions"("loginAccountId");

-- Retire pre-change BVN-authenticated portal sessions; users sign in again using email OTP or Google.
UPDATE "customer_portal_sessions"
SET "revokedAt" = CURRENT_TIMESTAMP
WHERE "loginAccountId" IS NULL AND "revokedAt" IS NULL;
