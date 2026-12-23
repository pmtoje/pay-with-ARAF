# Dear & Daily → Pay with ARAF demo: setup

The demo journey (sandbox only; no BVN, no credit check, no ARAF):

1. The customer signs in to Dear & Daily, fills the cart, chooses **Pay with ARAF** and places the order.
2. Dear & Daily creates the Pay with ARAF checkout server-to-server with its sandbox API key, sending the cart and
   `customer_reference` = sha256("dd-customer:" + Dear & Daily user ID), then redirects the browser to it.
3. The checkout page sees the browser is not yet signed in to Pay with ARAF and goes straight through Dear & Daily
   sign-in (`/api/customer/auth/dear-daily/start` → Dear & Daily `/api/araf/handoff/start` → back to the
   checkout). The customer is already signed in at Dear & Daily, so no sign-in or sign-up screen appears.
4. On the first visit only, the customer reads the Pay with ARAF Terms and Privacy Notice and agrees (tick box,
   "Agree and continue"). Nothing is recorded as accepted until they do; the exact versions shown are recorded.
5. The customer sees their own cart and the tracker at **Submitted**. The page then records the checkout as
   submitted (`POST /api/checkout/sessions/{id}/submit`, signed-in customer only, after the terms) and Pay with ARAF
   sends Dear & Daily one signed webhook, `application.submitted`, with `data.status = "SUBMITTED"` (plus
   `application_reference` and `merchant_order_reference`). Repeats never send it twice. The application state is not
   moved: there is no credit check or ARAF review in the demo. Anyone signed in as a different Dear & Daily
   customer is refused (`CHECKOUT_OTHER_ACCOUNT`); a guest cannot choose Pay with ARAF at all.

The terms wording in `apps/api/src/customer-account/documents.ts` is PROPOSED: Legal and Compliance must supply and
approve the full Terms and Privacy Notice before real customers use it. Changing the text needs a new version string,
and customers are then asked again.

Branches: Pay with ARAF `feature/customer-portal-integration`, Dear & Daily `feat/araf-single-portal-redirect`.

## Settings

Use one new random value for the shared secret (`S1`, at least 32 characters) and keep it in each host's secret
settings, never in the repository. Replace the example hosts with the real ones.

| App (host) | Setting | Value |
| --- | --- | --- |
| Pay with ARAF API | `ARAF_DD_HANDOFF_EXCHANGE_URL` | `https://<dear-daily>/api/araf/handoff/exchange` |
| Pay with ARAF API | `ARAF_DD_HANDOFF_SECRET` | `S1` |
| Pay with ARAF API | `ARAF_DD_HANDOFF_CLIENT_ID` | `pay-with-araf-checkout` |
| Pay with ARAF API | `ARAF_DD_HANDOFF_CALLBACK_URL` | `https://<checkout>/api/customer/auth/dear-daily/callback` |
| Pay with ARAF API | `CUSTOMER_FINANCING_ENABLED` | `false` (the demo: no BVN, credit or ARAF) |
| Pay with ARAF checkout | `ARAF_API_URL` | `https://<pay-with-araf-api>` |
| Pay with ARAF checkout | `ARAF_DD_HANDOFF_START_URL` | `https://<dear-daily>/api/araf/handoff/start` |
| Pay with ARAF checkout | `ARAF_DD_HANDOFF_CLIENT_ID` | same as the API |
| Pay with ARAF checkout | `ARAF_DD_HANDOFF_CALLBACK_URL` | same as the API |
| Dear & Daily | `DD_ARAF_HANDOFF_SECRET` | `S1` |
| Dear & Daily | `DD_ARAF_HANDOFF_ALLOWED_CALLBACKS` | `https://<checkout>/api/customer/auth/dear-daily/callback` |
| Dear & Daily | `ARAF_MODE` | `sandbox` |
| Dear & Daily | `ARAF_BASE_URL` | `https://<pay-with-araf-api>/api/v1` |
| Dear & Daily | `ARAF_SECRET_KEY` | the sandbox key (`sk_test_…`) from step 2 below |
| Dear & Daily | `ARAF_WEBHOOK_SECRET` | the webhook signing secret (`whsec_…`) from step 2 below |

Leave `DD_ARAF_HANDOFF_ISSUER` and `DD_ARAF_HANDOFF_AUDIENCE` unset (defaults `dear-daily` / `pay-with-araf`).

## Once

1. **Databases.** Pay with ARAF: `cd packages/database && npx prisma migrate deploy` (this adds
   `checkout_sessions.submittedAt` and also clears the terms
   acceptance that earlier Dear & Daily sign-ins recorded without showing the terms, so those customers are asked). Dear & Daily: apply
   `supabase/migrations/20261217000200_araf_handoff_codes.sql` and
   `20261218120000_araf_purchase_handoff_tokens.sql` to its Supabase project.
2. **Partner.** In the Pay with ARAF admin portal (sandbox), onboard Dear & Daily as a partner; in its partner
   portal create a sandbox API key and register the webhook URL `https://<dear-daily>/api/webhooks/araf`.
3. **Supabase (Dear & Daily).** Keep email confirmation on, so nobody can sign up with someone else's email.

## Check

Sign in to Dear & Daily as customer A, place an order with Pay with ARAF: you land on the checkout with A's cart and
"Submitted" highlighted, with no screen in between. Copy that checkout address, sign in to Dear & Daily as customer
B in a private window and open it: Pay with ARAF refuses it.

Automated: `apps/api/test/dear-daily-handoff.test.ts` (Pay with ARAF: sign-in, Mr A / Mr B, terms, one
`application.submitted`) and
`tests/unit/araf-sandbox.test.ts` (Dear & Daily).

## Known gaps (demo)

* `customer_external_identities.customerId` has no foreign key in the database although the schema declares the
  relation; add it with a small migration.
* The `dd-demo` route still reads Dear & Daily's database with its admin key when `NEXT_PUBLIC_DD_DEMO_MODE=true`;
  leave that off.
