# Payment integration: Razorpay-first provider abstraction

**Status:** Architecture and configuration guide. Live billing must not be enabled without credentials, provider-account review, completed test scenarios and explicit authorization.

## Why Razorpay first

Razorpay is a practical India launch choice because its official documentation supports subscription plans, cards, UPI Autopay and eMandate. Stripe's official India support page says new India accounts are invite-only. The code keeps a provider interface so Stripe or another processor can be added later without replacing entitlement logic.

Official references checked 2026-12-23:

- [Razorpay subscription overview](https://razorpay.com/docs/payments/subscriptions)
- [Razorpay integration and mandatory payment verification](https://razorpay.com/docs/payments/subscriptions/integration-guide/?preferred-country=IN)
- [Subscription webhook events](https://razorpay.com/docs/payments/subscriptions/subscribe-to-webhooks/?preferred-country=IN)
- [Webhook signature, duplicate and ordering guidance](https://razorpay.com/docs/webhooks/validate-test/)
- [Razorpay pricing](https://razorpay.com/pricing.md)
- [Stripe India account availability](https://support.stripe.com/questions/stripe-accounts-are-invite-only-in-india)

## Environments

Use completely separate Razorpay test and live keys, plan IDs and webhook secrets.

```dotenv
# Rollout: off | test | live
PENNYFLOW_BILLING_MODE=off
PENNYFLOW_ENTITLEMENTS_ENFORCED=false

# Razorpay test credentials
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_WEBHOOK_SECRET=
RAZORPAY_PLAN_PLUS_MONTHLY_ID=
RAZORPAY_PLAN_PLUS_ANNUAL_ID=
RAZORPAY_PLAN_PRO_MONTHLY_ID=
RAZORPAY_PLAN_PRO_ANNUAL_ID=

# Existing server storage
SUPABASE_SERVICE_ROLE_KEY=
PENNYFLOW_APP_URL=http://localhost:3000
```

Rules:

- `off`: no checkout; existing app access is preserved during rollout. This does not create paid state.
- `test`: only Razorpay test keys/plans/webhook are accepted.
- `live`: only after explicit authorization and production checks.
- Never expose `KEY_SECRET`, webhook secret or service-role key with `NEXT_PUBLIC_`.

## Razorpay dashboard setup

1. Complete merchant onboarding/KYC.
2. In **Test mode**, create:
   - PennyFlow Plus Monthly: ₹129 each month.
   - PennyFlow Plus Annual: ₹899 each year.
3. Copy the test plan IDs into the test deployment environment.
4. Add the webhook URL:
   - `https://<staging-host>/api/billing/webhooks/razorpay`
5. Subscribe to at least:
   - `subscription.authenticated`
   - `subscription.activated`
   - `subscription.charged`
   - `subscription.pending`
   - `subscription.halted`
   - `subscription.cancelled`
   - `subscription.completed`
   - `subscription.paused`
   - `subscription.resumed`
   - relevant refund/dispute events if enabled by the account
6. Generate a dedicated webhook secret. Do not reuse the API secret.
7. Run every lifecycle case in the test checklist below.
8. Repeat with independently generated live keys/plans/webhook only after approval.

## Checkout flow

1. Browser requests checkout with internal plan code `plus` and period `monthly` or `annual`.
2. Server authenticates the Supabase user.
3. Server maps the internal selection to the environment's allowlisted Razorpay plan ID. Browser amount or currency is ignored.
4. Server creates the provider subscription with the authenticated user ID in notes and stores the provider subscription mapping.
5. Browser opens Razorpay Standard Checkout with the public key and returned subscription ID.
6. Browser sends the returned payment/subscription/signature values to `/api/billing/verify`.
7. Server uses its stored subscription ID and secret to verify `HMAC-SHA256(payment_id + "|" + subscription_id)`.
8. Server reconciles with Razorpay. The UI shows processing until server billing state grants access.
9. Signed webhooks remain the ongoing lifecycle authority.

## Webhook verification

- Read `request.text()` before JSON parsing.
- Compute HMAC-SHA256 over the exact raw body using `RAZORPAY_WEBHOOK_SECRET`.
- Compare signatures with `timingSafeEqual`.
- Require `x-razorpay-event-id` and store it uniquely.
- Do not assume delivery order.
- Do not log full webhook bodies, secrets, card data or customer financial data.

## Failure and recovery behavior

| Event | Product behavior |
|---|---|
| Checkout abandoned | Subscription remains incomplete; no paid access |
| Authorization verified, activation webhook delayed | Show “Payment is being confirmed”; poll summary; do not trust browser state |
| Charge failed / pending | Three-day grace, payment warning, provider retry |
| Retries exhausted / halted | Paid server features lock; local data remains |
| Cancel at period end | Keep Plus through paid-through date; show cancellation date |
| Duplicate webhook | Return success without applying twice |
| Older webhook after newer state | Record as ignored; do not regress state |
| Refund/chargeback | Record payment event and apply access policy; preserve customer data |
| Billing backend unavailable | Free local features continue; never fake payment success |

## Billing history

The customer UI reads normalized verified payment rows. It must show:

- Amount and currency.
- Status.
- Provider payment/invoice reference where safe.
- Date.
- Refund state if applicable.

Do not claim a tax invoice until Razorpay/business tax configuration produces one. Link to the provider receipt/invoice only when an authenticated safe URL is available.

## Test checklist

- New Free account.
- Monthly and annual test checkout.
- Valid checkout signature and invalid signature.
- Activated and charged events.
- Failed charge, retry, grace and halted states.
- Duplicate event ID.
- Same payload with a different event ID.
- Older activation event after cancellation.
- Renewal and period change.
- Cancel at period end.
- Refund and dispute payloads available to the account.
- User A cannot cancel, read or verify User B's subscription ID.
- Missing webhook secret fails closed.
- Test/live environment mismatch fails closed.
- Account deletion cancels renewal before identity removal.

## Remaining external work

Code cannot complete these without account access:

- Merchant KYC and subscription-product approval.
- Razorpay test/live plan creation.
- Webhook registration and secret generation.
- GST/tax invoice configuration.
- Refund policy and customer-facing legal text.
- Live end-to-end test and explicit go-live authorization.

## Razorpay plans to create (four, all INR, GST-inclusive)
| Env variable | Plan | Period | Amount |
|---|---|---|---|
| `RAZORPAY_PLAN_PLUS_MONTHLY_ID` | Plus | 1 month | ₹49 |
| `RAZORPAY_PLAN_PLUS_ANNUAL_ID` | Plus | 12 months | ₹399 |
| `RAZORPAY_PLAN_PRO_MONTHLY_ID` | Pro | 1 month | ₹99 |
| `RAZORPAY_PLAN_PRO_ANNUAL_ID` | Pro | 12 months | ₹799 |
Billing reports "not configured" until all four IDs are set and are different from each other. Run migration `20261227000000_three_plans_and_creator.sql` before enabling Pro.
