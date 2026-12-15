-- Recover the best-known original merchant and merchant relationships for customers that
-- existed before ARAF customer registration was introduced. We use each customer's earliest
-- linked application; no customer identity or acceptance evidence is fabricated.

WITH first_application AS (
  SELECT DISTINCT ON (fa."customerId")
    fa."customerId",
    fa.environment,
    fa."partnerId",
    fa."checkoutSessionId",
    fa.id AS "firstApplicationId"
  FROM "financing_applications" fa
  JOIN "customers" c
    ON c.id = fa."customerId"
   AND c.environment = fa.environment
  WHERE fa."customerId" IS NOT NULL
  ORDER BY fa."customerId", fa."createdAt" ASC, fa.id ASC
)
INSERT INTO "customer_acquisitions" (
  id,
  "customerId",
  environment,
  "partnerId",
  "originCheckoutSessionId",
  channel,
  "firstApplicationId",
  "registeredAt"
)
SELECT
  'legacy_acq_' || md5(c.id),
  c.id,
  first_application.environment,
  first_application."partnerId",
  first_application."checkoutSessionId",
  'MERCHANT_CHECKOUT',
  first_application."firstApplicationId",
  COALESCE(c."registeredAt", c."createdAt")
FROM "customers" c
JOIN first_application ON first_application."customerId" = c.id
WHERE c."registeredAt" IS NOT NULL
ON CONFLICT ("customerId") DO NOTHING;

WITH merchant_history AS (
  SELECT
    fa."customerId",
    fa."partnerId",
    fa.environment,
    (array_agg(fa.id ORDER BY fa."createdAt" ASC, fa.id ASC))[1] AS "firstApplicationId",
    MIN(fa."createdAt") AS "firstSeenAt",
    MAX(fa."createdAt") AS "lastSeenAt"
  FROM "financing_applications" fa
  JOIN "customers" c
    ON c.id = fa."customerId"
   AND c.environment = fa.environment
  WHERE fa."customerId" IS NOT NULL
  GROUP BY fa."customerId", fa."partnerId", fa.environment
)
INSERT INTO "customer_merchant_relationships" (
  id,
  "customerId",
  "partnerId",
  environment,
  "firstApplicationId",
  "firstSeenAt",
  "lastSeenAt"
)
SELECT
  'legacy_rel_' || md5(
    merchant_history."customerId" || ':' ||
    merchant_history."partnerId" || ':' ||
    merchant_history.environment::text
  ),
  merchant_history."customerId",
  merchant_history."partnerId",
  merchant_history.environment,
  merchant_history."firstApplicationId",
  merchant_history."firstSeenAt",
  merchant_history."lastSeenAt"
FROM merchant_history
ON CONFLICT ("customerId", "partnerId", environment) DO NOTHING;
