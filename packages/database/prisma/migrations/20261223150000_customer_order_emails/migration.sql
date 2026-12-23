-- Customer order emails for Dear & Daily checkouts (sent by SMTP/Resend when configured):
--   CHECKOUT_STARTED       the shopper chose Pay with ARAF (new)
--   APPLICATION_SUBMITTED  the request went to the Bank / was submitted in the short demo
--   FINANCING_APPROVED / FINANCING_DECLINED, IDENTITY_OTP
-- Templates normally come from the seed; deployments that never ran the seed would silently skip these emails
-- ("missing template"). Insert any that are missing; existing templates (and edits to them) are left alone.
INSERT INTO "notification_templates" ("id", "code", "channel", "audience", "subject", "body", "version", "active")
SELECT gen_random_uuid()::text, t.code, t.channel, t.audience, t.subject, t.body, 1, true
FROM (VALUES
  ('CHECKOUT_STARTED', 'EMAIL', 'CUSTOMER', 'You chose Pay with ARAF for order {{order}}', 'Thank you for choosing Pay with ARAF at {{store}} for order {{order}} ({{amount}}). Your request {{reference}} has started. Nothing is approved yet: please finish the steps in the Pay with ARAF window. We will email you when the Bank approves or declines it.'),
  ('IDENTITY_OTP', 'SMS', 'CUSTOMER', 'Pay with ARAF verification code', 'Your Pay with ARAF code is {{code}}. It expires in 5 minutes. Never share this code. The Alternative Bank will never ask for it.'),
  ('APPLICATION_SUBMITTED', 'EMAIL', 'CUSTOMER', 'Financing application received', 'Application {{reference}} has been received for review. It is not yet approved. We will update you.'),
  ('FINANCING_APPROVED', 'EMAIL', 'CUSTOMER', 'Financing approved — next steps', 'Application {{reference}} has been approved. Please review and sign your financing documents.'),
  ('FINANCING_DECLINED', 'EMAIL', 'CUSTOMER', 'Update on your financing application', 'We are unable to offer financing for application {{reference}} at this time. You can choose another payment method with the merchant.')
) AS t(code, channel, audience, subject, body)
ON CONFLICT ("code", "channel", "version") DO NOTHING;
