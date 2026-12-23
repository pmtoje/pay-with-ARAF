-- Ownership mapping for linked Pay with ARAF checkouts: which portal account may act for a partner's
-- customer reference in one environment. Holds no email address, phone number or customer detail.

-- CreateTable
CREATE TABLE "checkout_customer_links" (
    "id" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "environment" "Environment" NOT NULL,
    "customerReference" TEXT NOT NULL,
    "portalAccountId" TEXT NOT NULL,
    "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "checkout_customer_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "checkout_customer_links_portalAccountId_idx" ON "checkout_customer_links"("portalAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "checkout_customer_links_partnerId_environment_customerRefer_key" ON "checkout_customer_links"("partnerId", "environment", "customerReference");

-- AddForeignKey
ALTER TABLE "checkout_customer_links" ADD CONSTRAINT "checkout_customer_links_portalAccountId_fkey" FOREIGN KEY ("portalAccountId") REFERENCES "customer_portal_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
