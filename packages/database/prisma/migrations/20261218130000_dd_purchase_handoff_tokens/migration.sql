CREATE TABLE IF NOT EXISTS "dd_purchase_handoff_tokens" (
  "id" TEXT NOT NULL,
  "transactionId" TEXT NOT NULL,
  "orderReference" TEXT NOT NULL,
  "merchantId" TEXT NOT NULL,
  "amountKobo" INTEGER NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'NGN',
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "consumedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "dd_purchase_handoff_tokens_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "dd_purchase_handoff_tokens_tokenHash_key" ON "dd_purchase_handoff_tokens"("tokenHash");
CREATE INDEX IF NOT EXISTS "dd_purchase_handoff_tokens_orderReference_idx" ON "dd_purchase_handoff_tokens"("orderReference");
CREATE INDEX IF NOT EXISTS "dd_purchase_handoff_tokens_transactionId_idx" ON "dd_purchase_handoff_tokens"("transactionId");
