# Merchant Domain Approval Rebuild

Branch: `feature/merchant-domain-approval-rebuild`

## Objective

Make merchant return/cancel origin registration, review, approval, and checkout diagnostics explicit and auditable. Preserve the existing payment engine and hosted customer journey. Do not weaken origin validation or introduce a wildcard bypass.

## Audit findings

1. `PartnerDomain` is already tenant- and environment-aware: unique key is partner + environment + kind + value.
2. Checkout session creation validates both `return_url` and `cancel_url` against approved `RETURN_URL_ORIGIN` records for the partner resolved from the API credential and the credential's environment.
3. Partner configuration submission normalizes submitted URLs to `URL.origin` and creates `PartnerDomain` records with `approved: false`.
4. `activateConfig()` currently approves every domain for a partner using only `partnerId`. It does not scope the update to the active platform environment and does not distinguish domains explicitly reviewed by an onboarding officer.
5. Partner admin detail already displays approved and pending domain rows, but there is no dedicated per-origin review action in the UI/API.
6. Partner integration overview currently loads approved domains without filtering by environment in its initial query; its embedded-origin list applies an environment filter later. This should be made consistent.
7. A mismatch between the API credential's partner/environment and the domain record can cause `RETURN_URL_NOT_APPROVED`. Diagnostics must identify the expected partner/environment and missing origin without exposing credentials or customer data.

## Target design

### Domain lifecycle

- `PENDING_APPROVAL`: submitted by partner onboarding/configuration.
- `APPROVED`: approved by an authorized Bank onboarding/checker role.
- `REJECTED`: rejected with a reason.
- Keep existing boolean `approved` compatibility initially; if adding a status column, migrate existing rows safely and backfill from the boolean.
- Every decision records actor, timestamp, environment, origin, partner, and reason in the audit trail.
- Enforce maker-checker separation where required by the existing Bank approval policy.
- Approval/rejection must update only the exact domain row (partnerId + environment + kind + normalized origin), never all domains for a partner.

### API behavior

- Add authenticated Bank-admin actions to review a specific domain row.
- Validate the domain row belongs to the partner in the route and to the requested environment.
- Normalize origins consistently (scheme + host + effective port; reject credentials, paths, query, fragments, non-HTTPS in non-local environments).
- Never accept partnerId from an untrusted body when it can be derived from the route/session.
- Keep checkout fail-closed. On rejection, return a stable machine-readable error with safe diagnostic metadata: expected environment, expected origin, and whether a matching partner-domain row exists/is pending/rejected. Never return API key material.
- Ensure API credential partner and environment are the source of truth for checkout validation.

### Admin UI

- In Bank Admin → Partner → Integration/Domain approvals, list origins grouped by environment and state.
- Allow authorized staff to approve/reject a single pending origin with a required reason for rejection.
- Show who approved it, when, and the exact origin/environment.
- Show credential environment and partner association using non-secret metadata only.
- Partner portal remains read-only for approval status; merchants can request additions but cannot self-approve.

### Tests

- Exact approved origin for same partner/environment succeeds.
- Same origin for another partner fails.
- Same origin in another environment fails.
- Pending and rejected origins fail.
- Approving one origin does not approve sibling origins or another environment.
- Maker cannot approve own request where maker-checker applies.
- Rejection requires a reason and is auditable.
- Error response never includes key, webhook secret, BVN, OTP, or customer data.
- Existing checkout, payment, webhook, vendor eligibility, and hosted-checkout flows remain unchanged.

## Rollout

1. Implement on this feature branch only.
2. Add migration only if required; preserve existing domain rows and their current approval state.
3. Run targeted API tests, full API tests, typecheck, and portal builds.
4. Deploy to an isolated ARAF sandbox service/database first.
5. Verify Dear & Daily's sandbox credential partner/environment matches the approved origin.
6. Promote only after explicit review; production remains untouched.
