# PennyFlow product roadmap

This roadmap prioritizes trust and a narrow paid promise over adding more modules. Dates are intentionally omitted until provider onboarding, migration access, and team capacity are known.

## Phase 1: Revenue-critical improvements

### Product trust

- Make transfer, refund and credit-card calculations consistent across Home, Analysis, Statistics, Health and Insights.
- Route every balance-changing action through a canonical money-movement service.
- Fix backup/restore, sign-out, delete-data and account-deletion coverage for every table and preference.
- Rename Supabase backup accurately and publish real privacy/terms documents.
- Harden the service worker so authenticated and billing APIs are never cached.
- Restore same-browser user isolation before billing launches.

### Monetization foundation

- Add server-owned billing subscriptions, payments, webhook events, usage, overrides and audit logs.
- Add centralized plan and entitlement catalog.
- Add authenticated entitlement summary and server guards.
- Add plan comparison, current plan, usage, payment history and self-serve cancellation UI.
- Add Razorpay behind a provider interface in test mode only until credentials and explicit go-live authorization exist.
- Grant existing authenticated users a documented legacy transition period before enforcement.

### Release gates

- Add unit tests for plan resolution, status/grace behavior, limits, webhook signatures, duplicate events and stale events.
- Add route tests for unauthenticated and cross-user access.
- Require typecheck, targeted lint, tests and production build before release.

**Exit criteria:** A customer can buy Plus in provider test mode; only verified server events can activate it; duplicate/stale events are safe; cancellation and downgrade preserve data; paid server APIs deny Free users.

## Status (2026-12-27)
Phase 1 is complete. Phase 2 is partly done.

| Item | Status |
|---|---|
| Actionable search and notifications | Done |
| Subscription renewal alerts | Done |
| CSV/XLS mapping, per-account targeting, rollback | Done |
| Merchant/category rules (`automation_rules`) | Done |
| Health trends | Done |
| Cash-flow forecast and shortfall alert | Done |
| Report drill-down | Done |
| Live Indian bank provider | Open. Needs FIU/provider onboarding |
| Funnel telemetry, price tests | Open |

## Phase 2: Acquisition and conversion

- Complete CSV/XLS mapping, per-account targeting, duplicate review and rollback.
- ~~Make global search and notifications actionable.~~ Done: search rows open their module; renewal and bill alerts open theirs.
- Standardize advanced report drill-down and export UX.
- Add explainable health trends and planned cash-flow alerts.
- Implement merchant/category rules using the existing learned classification foundation.
- Finish one live Indian deposit-account provider after FIU/provider onboarding.
- Instrument activation and upgrade funnel events with consent-respecting, non-financial telemetry.
- Run price tests within the ranges in `pricing-strategy.md`.

**Exit criteria:** New users can import or connect data safely, see core value in one session, understand the Plus benefit, and complete an upgrade without support.

## Phase 3: Retention and customer lifetime value

- Replace whole-table cloud snapshots with conflict-safe row/version sync.
- Add proactive, actionable cash-flow alerts. Renewal alerts for personal subscriptions are done; a projected-shortfall alert is open.
- Add bank-sync health, transparent provider status and recovery tools.
- Add real household identities, memberships, private/shared scopes and invitation redemption.
- Launch a Family add-on only after privacy and cross-tenant tests pass.
- Add churn and payment-failure recovery that remains easy to cancel.

**Exit criteria:** Paid users can change devices and collaborate without data conflict or privacy leakage; sync failures are visible and recoverable.

## Phase 4: Advanced capabilities

- Aggregate mutual funds, stocks, EPF/NPS and other India-relevant wealth sources where licensed/available.
- Add long-range scenarios and advanced report templates.
- Add scoped API/MCP tokens with explicit read/write permissions and revocation.
- Pilot metered generative insights only after privacy review, factuality tests and cost controls.
- Consider adviser collaboration only with explicit roles, audit history and regulatory review.

**Exit criteria:** Advanced capabilities have measured usage, support cost, retention effect and margin before becoming permanent plan commitments.

## Explicit non-goals for now

- Enterprise SSO/SCIM.
- Credit or insurance lead marketplace.
- Bill-negotiation/cancellation concierge.
- Money movement, trading or custody.
- Lifetime access to recurring-cost cloud/bank services.
