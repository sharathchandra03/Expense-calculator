# Subscription and entitlement matrix

**Plans at launch:** Free and Plus.  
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
| Cloud sync / device continuity | Read existing cloud export only | Yes | Fair use | Plus | No | Status and explanation | New cloud writes stop; local data and read/export access remain |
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
| `cloud_sync` | Boolean | No | Yes | Supabase RLS blocks Free writes; UI also gates |
| `bank_sync` | Boolean | No | Yes | Every financial connection/sync server route checks it |
| `bank_sync_runs` | Monthly integer | 0 | 30 | Atomic server usage counter |
| `automation_rules` | Boolean | No | Yes | Future rule service must guard |
| `advanced_export` | Boolean | No | Yes | Client today; future server generation must guard |
| `family_collaboration` | Boolean | No | No at launch | Future tenant APIs only |
| `api_access` | Boolean | No | No at launch | Future API gateway |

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
