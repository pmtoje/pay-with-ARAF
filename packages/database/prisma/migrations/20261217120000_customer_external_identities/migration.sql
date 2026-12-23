-- External identity mapping for federated customer auth (e.g. Dear & Daily -> ARAF).
-- Immutable provider+subject is the ownership key. Do not merge by email alone.

CREATE TABLE IF NOT EXISTS "customer_external_identities" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "customerId" TEXT,
  "portalAccountId" TEXT,
  "email" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_external_identities_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "customer_external_identities_provider_subject_key"
  ON "customer_external_identities"("provider", "subject");
CREATE INDEX IF NOT EXISTS "customer_external_identities_customerId_idx"
  ON "customer_external_identities"("customerId");
CREATE INDEX IF NOT EXISTS "customer_external_identities_portalAccountId_idx"
  ON "customer_external_identities"("portalAccountId");
