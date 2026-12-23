-- Dear & Daily demo: when the signed-in customer's checkout was recorded as submitted (application.submitted sent once).
ALTER TABLE "checkout_sessions" ADD COLUMN "submittedAt" TIMESTAMP(3);
