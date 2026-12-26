# Monetisation architecture

## Goals

- One plan/feature catalog.
- Server authority for subscription, overrides and metered server features.
- No use of the existing personal-expense `subscriptions` Dexie table for PennyFlow billing.
- No client-supplied plan or price authority.
- Safe replay, duplicate and out-of-order webhook handling.
- Free access to data export, account deletion and consent revocation.
- No data deletion on downgrade.

## Important local-first constraint

PennyFlow ships most finance logic to the browser and keeps its source data in IndexedDB. A determined user can modify downloaded JavaScript or local browser state. Client-only features therefore cannot have cryptographically strong DRM without moving their computation/data to a trusted server.

The architecture uses:

- **Hard server enforcement** for cloud writes, bank APIs, billing actions, future model/API calls and usage counters.
- **Reusable client gating** for local advanced screens, as a product experience rather than a claim of unbreakable DRM.
- **No financial-data upload solely for entitlement enforcement.**

## Components

```text
Supabase Auth token
       |
       v
Next.js billing API ----> Billing provider adapter ----> Razorpay
       |                           ^                         |
       v                           |                         v
BillingStore (service role)        +---- verified API -------+
       |                                                     |
       v                                                     v
Supabase billing tables <---- raw-body signed webhook ---- Razorpay webhook
       |
       +--> EntitlementService --> requireEntitlement / consumeUsage
       |
       +--> customer summary --> SubscriptionProvider --> FeatureGate / Billing UI
```

## Runtime source of truth

- `src/lib/billing/catalog.ts`: plan names, display prices, feature access and usage limits.
- Supabase billing tables: customer-to-provider mapping, subscription state, payments, events, usage and overrides.
- Provider plan IDs come only from server environment variables.
- Browser values are display requests only and are validated against the catalog.

## Proposed server-owned tables

| Table | Purpose | Client write access |
|---|---|---|
| `billing_customers` | Auth user to provider customer identity and display email snapshot | None |
| `billing_subscriptions` | Provider/manual subscription lifecycle and paid-through dates | None |
| `billing_payments` | Verified charge/refund records for customer history | None |
| `billing_webhook_events` | Unique provider event, hash, processing/ignored/error state | None |
| `feature_usage` | Atomic usage by user, feature and period | None |
| `admin_entitlement_overrides` | Temporary allow/deny/custom limit with reason | None |
| `billing_admins` | Stable UUID-based administrator role | None |
| `billing_audit_log` | Admin and lifecycle changes | None |
| `billing_settings` | Server-side rollout switch | None |

The existing Dexie `subscriptions` table remains the user's Netflix/Spotify-style recurring-expense tracker.

## Entitlement resolution

```text
resolve(user, feature, now):
  if server rollout enforcement is off:
    return rollout-access result (never a paid/payment state)

  activeOverride = current override for user + feature
  if explicit deny: deny
  if explicit allow/custom limit: allow with override limit

  subscription = newest effective trial/active/grace/paid-through-cancelled subscription
  plan = catalog[subscription.planCode] or Free
  return plan feature + current period usage
```

A client cannot pass `planCode` to unlock access. The server derives the user from a verified Supabase bearer token and reads server-owned billing state.

## API surface

| Endpoint | Purpose | Authority |
|---|---|---|
| `GET /api/billing/plans` | Public safe plan comparison | Catalog |
| `GET /api/billing/summary` | Current plan, status, dates, features, usage, payment history | Auth + BillingStore |
| `POST /api/billing/checkout` | Create an allowlisted provider subscription | Auth + catalog + provider env mapping |
| `POST /api/billing/verify` | Verify Checkout HMAC and reconcile status | Auth + provider secret/API |
| `POST /api/billing/manage` | Cancel at period end | Auth + provider ownership mapping |
| `POST /api/billing/webhooks/razorpay` | Raw-body signature verification and event application | Webhook secret + idempotent DB operation |
| `GET/POST /api/billing/admin` | List customers, assign manual access, add/revoke overrides | Auth + `billing_admins` server check |

## Backend feature enforcement

`requireEntitlement(userId, feature)` returns a stable denial payload:

- HTTP 403 `feature_not_available` with minimum plan.
- HTTP 429 `usage_limit_reached` with limit, used and reset date.
- HTTP 503 `billing_not_configured` for a live enforcement environment missing required server configuration.

Financial API policy:

- Listing/revoking existing consent remains available so users retain control over their data.
- Creating a new consent and fetching new provider data require `bank_sync`.
- Each on-demand sync atomically consumes `bank_sync_runs`; failed provider fetches refund the reservation.

Cloud policy:

- Owner `SELECT`/`DELETE` remains available for portability and cleanup.
- Cloud backup is free: `cloud_sync` is always on for signed-in users. Writes go through `save_user_snapshot`, which checks `auth.uid()`, the generation token and any active admin deny.

## Webhook safety

1. Read the unmodified request body.
2. Verify `X-Razorpay-Signature` using HMAC-SHA256 and a server-only webhook secret.
3. Require the provider event ID.
4. Hash the payload for audit.
5. Claim/apply the event through a database operation with a unique `(provider,event_id)` key.
6. Resolve the local subscription from the provider subscription ID; never trust a browser plan.
7. Ignore state regressions from older provider timestamps while retaining the event record.
8. Upsert payment identity to make charge retries safe.
9. Return non-2xx for transient processing errors so the provider retries; duplicates return success.

## Lifecycle policy

- Checkout creation stores an `incomplete` local row before the browser opens the provider checkout.
- A browser redirect or callback never directly grants access.
- A valid checkout signature can mark the authorization as verified, but entitlement activation follows a verified provider state/webhook.
- `active`, `trialing`, and `past_due` within a three-day grace period grant paid access.
- Cancellation defaults to period end. Access continues until the paid-through timestamp.
- Refund/chargeback events remove paid access according to policy and are audited.
- Account deletion must cancel provider renewal, revoke consents, delete cloud data where allowed, and follow legal retention for billing records.

## Existing-user migration

1. Migration creates billing tables and leaves enforcement off.
2. Existing authenticated users receive a temporary manual Plus transition grant before enforcement is enabled.
3. Validate plan summary, RLS, webhook and cancellation in staging/test mode.
4. Announce the date and paid boundary.
5. Enable enforcement through the server-owned setting.
6. Guests remain on Free; their local core data and functions continue to work.

## Performance

- Entitlement summary is fetched once per session and refreshed on auth/billing events.
- Server checks query indexed user/status/period columns.
- Usage updates use one atomic RPC rather than read-then-write.
- UI components call one context/hook rather than each fetching independently.
- Webhook processing uses unique provider IDs and minimal normalized payload fields.

## Security boundaries

- Service-role and provider secrets stay server-only.
- Test and live key sets are separate.
- Live mode refuses test-looking configuration and vice versa where identifiers expose mode.
- Billing APIs are excluded from service-worker caching.
- Admin authorization uses stable auth UUIDs in the database, not a client email allowlist.
- Every admin mutation records actor, subject, reason and details.
