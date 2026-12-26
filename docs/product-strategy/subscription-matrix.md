# Subscription and entitlement matrix

**Plans at launch:** Free, Plus (₹49 / ₹399 a year) and Pro (₹99 / ₹799 a year). Details in `pricing-strategy.md`.  
**Future add-ons:** Family and metered AI are proposals only.  
**Rollout rule:** Billing enforcement stays off until database migrations, provider test-mode lifecycle, privacy documents and live-feature readiness are verified.

## Feature source of truth

The implementable catalog lives in `src/lib/billing/catalog.ts`. This document explains the commercial policy; code is authoritative for runtime plan checks.

| Feature | Free | Plus | Meter / limit | Minimum plan | Add-on | Preview | Downgrade / expiry behavior |
|---|---|---|---|---|---|---|---|
| Manual income, expense and transfer tracking | Yes | Yes | Unlimited local | Free | No | Full | Remains editable |
| Accounts and categories | Yes | Yes | Unlimited local | Free | No | Full | Remains editable |
| Basic budgets | Yes | Yes | Unlimited local | Free | No | Full | Remains editable |
| Goals, debt and lending records | Yes | Yes | Unlimited local | Free | No | Full | Remains editable |
| Planned payments, manual completion | Yes | Yes | Unlimited local | Free | No | Full | Remains editable |
| Basic Analysis | Yes | Yes | Current and standard ranges | Free | No | Full | Remains available |
| Advanced Statistics / comparisons | Preview | Yes | Unlimited | Plus | No | Read-only sample/feature explanation | Historical data remains; advanced screen locks |
| Explainable advanced insights | Basic cards | Yes | Unlimited deterministic insights | Plus | Future AI pack only for generative queries | Limited cards | Existing data unchanged; basic insights remain |
| Local receipt attachments | Yes | Yes | Device storage | Free | No | Full | Remains available |
| Local backup and restore | Yes | Yes | Device storage | Free | No | Full | Always available |
| CSV data export | Yes | Yes | Unlimited | Free | No | Full | Always available for portability |
| Advanced XLSX/report exports | No | Yes | Unlimited | Plus | No | Format/row preview | CSV remains available |
| Cloud backup / device continuity | Yes | Yes | One snapshot per account, fair use | Free | No | Full | Always available. Only an admin deny can block writes |
| Live bank/UPI connection | No | Yes | Provider support | Plus | No | Provider list and supported-bank explanation | Existing imported rows remain local; new sync/connection stops; consent can still be revoked |
| On-demand bank sync | No | Yes | 30 per calendar month proposed | Plus | Possible future extra-sync pack | Usage meter | Sync denied with clear reset date; imported data remains |
| Daily background bank sync | No | Yes | One normal scheduled refresh/day where provider supports it | Plus | No | Explanation | Stops after grace; consent revocation remains available |
| Transaction categorization rules | No | Yes | Unlimited reasonable rules | Plus | No | Rule builder preview | Existing categories remain; automatic rule execution stops |
| Full financial-health trends/forecast | Score snapshot | Yes | Unlimited | Plus | No | Current score | Snapshot remains; paid trend locks |
| Personal subscription tracking | Yes | Yes | Unlimited local | Free | No | Full | Remains available |
| Shared-wallet local planning | Yes | Yes | Local only | Free | No | Full | Remains available; not marketed as collaboration |
| Real-time household collaboration | No | No at launch | Future member limit | Future Family | Family | Demo only | Shared history becomes read-only; private data remains scoped |
| API/MCP access | No | No at launch | Future token/rate limits | Future advanced | Possible | Docs only | Tokens revoked; export remains |
| Priority support | Standard | Priority target after launch readiness | Fair use | Plus | No | SLA explanation | Open tickets remain; future tickets use standard queue |
| Data export, consent revocation and account deletion | Yes | Yes | Never paywalled | Free | No | Full | Always available |

## Entitlement keys used by implementation

| Key | Type | Free | Plus | Server enforcement |
|---|---|---:|---:|---|
| `core_tracking` | Boolean | Yes | Yes | Core remains local |
| `basic_analytics` | Boolean | Yes | Yes | Client presentation |
| `advanced_analytics` | Boolean | No | Yes | Client gate; any future server report endpoint must also guard |
| `advanced_insights` | Boolean | No | Yes | Client gate; future model endpoint must guard/meter |
| `cloud_sync` | Boolean | Yes | Yes | Always on. `save_user_snapshot` and RLS block it only for an admin deny (migration `20261225000000_free_cloud_sync.sql`) |
| `bank_sync` | Boolean | No | Yes | Every financial connection/sync server route checks it |
| `bank_sync_runs` | Monthly integer | 0 | 30 | Atomic server usage counter |
| `automation_rules` | Count limit | 3 rules | Plus 25, Pro unlimited | Client gate (Rules screen, Quick Add, file import) plus bank import via `activeRules()`. Rules are stored in the backed-up `pennyflow-automation-rules` preference, so no server table exists to guard |
| `advanced_export` | Boolean | No | Yes | Client today; future server generation must guard |
| `family_collaboration` | Boolean | No | No at launch | Future tenant APIs only |
| `api_access` | Boolean | No | No at launch | Future API gateway |

## Trial
A signed-in user who has never had paid access can start one 14-day Plus trial (`POST /api/billing/trial`, rate limited, state `trialing`, no payment method). Expiry returns the user to Free. Local data is untouched.
## Features in the catalog that are not yet sold
`family_collaboration` and `api_access` are disabled in every plan. The billing screen lists none of them. Do not advertise them until the feature ships.
## Plus features built on existing keys
| Feature | Key | Free behaviour |
|---|---|---|
| Score trend and per-signal movement | `advanced_insights` | Snapshots are saved daily; the trend shows a Plus prompt |
| 90-day cash-flow forecast | `advanced_insights` | 30-day forecast and shortfall alert stay free |
| Rules (categorise by note) | `automation_rules` | Free keeps 3 rules; rules past the limit stay saved and stop running |
| Excel export (Export Sheet and Import/Export screen) | `advanced_export` | CSV stays free |
## Status policy

| Subscription state | Paid access |
|---|---|
| `trialing` | Yes until trial end |
| `active` | Yes until current period end |
| `past_due` with grace end in future | Yes, with one non-blocking payment warning |
| `past_due` after grace | No |
| `paused` | No |
| `cancelled` before paid-through end | Yes until current period end |
| `cancelled` after period end | No |
| `expired` / `refunded` | No |

## Override precedence

1. A current explicit admin **deny** for a feature wins.
2. A current explicit admin **allow** or custom limit wins over the plan.
3. Otherwise, the effective active/trial/grace plan supplies the entitlement.
4. Free defaults apply when no paid state exists.
5. Billing enforcement-off rollout mode allows existing application access but never simulates or records a successful payment.

Every override requires an administrator identity, reason, start/end, and audit record.

## Upgrade prompt policy

- Show one clear explanation at the point of intent.
- Name the required plan and current limit.
- Never scatter lock badges across every card.
- Let users view plan details without signing in; require sign-in before checkout.
- When a limit is reached, show the used amount and reset date.
- When billing is unavailable, say configuration is incomplete; do not fake checkout success.

## Three-plan update (2026-12-27)
Wherever this document says "Plus" for bank features, read **Pro**. Current access by plan:

| Key | Free | Plus | Pro |
|---|---|---|---|
| `core_tracking`, `basic_analytics`, `cloud_sync` | Yes | Yes | Yes |
| `automation_rules` | 3 rules | 25 rules | 200 rules (shown as unlimited) |
| `advanced_analytics`, `advanced_insights`, `advanced_export` | No | Yes | Yes |
| `bank_sync` | No | No | Yes |
| `bank_sync_runs` | 0 | 0 | 30 a month |
| `family_collaboration`, `api_access` | No | No | No (future) |

Rules past the plan limit stay saved and stop running; they run again after an upgrade.

### Upgrades and downgrades
- **Free to Plus or Pro:** pay the chosen plan; access starts when the server verifies the payment.
- **Plus to Pro:** a new Pro subscription is created. When it is verified, the Plus renewal is cancelled at once so the customer is never billed for both.
- **Pro to Plus:** cancel the Pro renewal (access stays until the paid date), then subscribe to Plus.
- **Highest active plan wins** when several grants exist (for example a paid Plus and a complimentary Pro).

### Creator and complimentary accounts
No payment is needed for the creator or for anyone you choose. Access is a database record, so it cannot be faked from the browser.

**Your own account (one time)**
1. Sign in to PennyFlow once with your Google account.
2. In the Supabase SQL editor run `select public.billing_grant_creator_access('you@example.com');`.
3. You now have Pro with no expiry and billing-administrator rights. The Plan & billing screen shows an "Open billing administration" button for you (no environment variable needed).

**Everyone else (from the app, no other tool)**
1. Open Plan & billing, then **Open billing administration**, then the **Give access** tab.
2. Enter the email, choose **Plus** or **Pro**, choose **7 days, 14 days, 30 days or No expiry**, add a reason, and tap the button.
3. The person signs in with that Google email. The plan turns on by itself and the days start counting from that first sign-in. If they already have an account, it turns on straight away.
4. The list below the form shows each email as *Waiting for sign-in*, *Active until <date>*, *Expired* or *Removed*. Tap the stop icon to remove access at any time. Their data is never deleted.
5. Only verified emails are matched, and only billing administrators can create or remove grants. Every action is written to the billing audit log.
6. A grant is its own row, separate from any Razorpay subscription, so payments, refunds and cancellations never remove it. If someone has both a grant and a paid plan, the higher plan applies.

Run migration `20261228000000_access_grants.sql` before using this.
