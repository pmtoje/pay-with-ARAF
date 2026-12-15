ALTER TABLE "partner_domains"
ADD COLUMN "configurationId" TEXT;

CREATE INDEX "partner_domains_partnerId_environment_kind_approved_idx"
ON "partner_domains"("partnerId", "environment", "kind", "approved");

CREATE INDEX "partner_domains_configurationId_idx"
ON "partner_domains"("configurationId");
