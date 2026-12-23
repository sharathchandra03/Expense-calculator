# PennyFlow pricing strategy

**Date:** 2026-12-23  
**Status:** Recommended launch hypothesis. Competitor prices are verified separately in `competitor-analysis.md`; PennyFlow prices are proposals, not market facts.

## Recommended model

Use a **freemium consumer subscription** with monthly and annual billing, one paid tier at launch, and later optional add-ons.

Do not use per-seat business pricing or five artificial tiers. PennyFlow currently serves individuals. A simple Free + Plus model is easier to understand, cheaper to operate, and matches the strongest value boundary: local manual control versus maintained automation/cloud services.

### Why this model fits

- The local app has near-zero marginal cost for manual tracking, so a useful Free plan supports adoption.
- Bank aggregation, cloud sync, support and future model inference have recurring costs, so subscriptions fit better than lifetime access.
- Annual billing aligns with year-round budgeting and reduces payment churn.
- Monthly billing lowers the commitment barrier and provides a price anchor.
- A future Family add-on can monetize extra identities without forcing every individual into a higher tier.

## Launch plans

| Plan | Target customer | India monthly | India annual | International monthly | International annual | Included users | Main access | Usage limits |
|---|---|---:|---:|---:|---:|---:|---|---|
| Free | Manual tracker, privacy-first user, evaluator | ₹0 | ₹0 | $0 | $0 | 1 | Manual ledger/accounts, budgets, goals/debt/lending, basic analysis, planned items, local receipts, local backup, CSV export | No maintained cloud sync; no live bank sync; advanced reports preview only |
| Plus | User who wants automation, continuity and deeper control | **₹129** | **₹899** | **$4.99** | **$39.99** | 1 | Free + cloud sync, bank import, advanced statistics, advanced insights, automation rules and paid support response target | Proposed 30 on-demand bank syncs/month; normal daily background sync; fair-use cloud storage |

### Launch prerequisites

Do not charge for Plus until all of these are true:

1. At least one live bank provider is reliable for the stated supported institutions.
2. Cloud backup includes every promised table and has tested restore behavior.
3. Core reports exclude transfers/refunds consistently.
4. The billing migration, webhook endpoint, cancellation and account deletion lifecycle pass tests.
5. Privacy and terms pages accurately describe cloud and provider processing.

Until then, the billing implementation should remain in test mode or enforcement-off rollout mode.

## Price rationale

### India

Fold Plus is officially ₹999/year. It offers much stronger production aggregation today, while PennyFlow offers stronger manual budgeting, planned cash flow, debt and lending. A launch annual price of ₹899 acknowledges PennyFlow's earlier automation maturity while staying close enough to test real willingness to pay.

₹129/month gives a low trial-to-paid step while making annual billing clearly better: ₹899 is about 42% below twelve monthly payments. This is deliberately more aggressive than the 15–25% annual discount common in mature SaaS because annual retention and mandate reliability matter at launch.

### International

Spendee Premium is officially $35.99/year; YNAB and Copilot are $109/year, and Monarch Core is $99.99/year. PennyFlow does not yet have their global bank coverage or cloud maturity. $39.99/year positions it near Spendee rather than claiming YNAB/Monarch value prematurely.

International checkout should be deferred until the provider can support tax, currency, refunds and recurring payment requirements. Razorpay is the initial India choice; Stripe remains invite-only for new India accounts according to Stripe's official support page checked on 2026-12-23.

## Price-testing ranges

| Market | Monthly test range | Annual test range | What to measure |
|---|---:|---:|---|
| India | ₹99–₹149 | ₹799–₹1,199 | Trial-to-paid conversion, 90-day retention, mandate success, refund/support rate, bank-sync usage |
| International | $3.99–$6.99 | $34.99–$59.99 | Conversion by supported-bank coverage, retention, support cost, gross margin |

Do not optimize only for checkout conversion. The winning price must also retain users and cover provider, support, storage, tax and payment costs.

## Trial

- Offer a **14-day Plus trial** after sign-in.
- Do not require a payment method for the first product trial while product-market fit is unproven.
- A provider mandate trial can be tested later, but the UI must state the renewal date, price, and cancellation path before authorization.
- Send reminders seven days and one day before conversion if a paid mandate is present.
- Trial expiry returns the customer to Free without deleting data.

## Upgrade triggers

The best contextual triggers are:

- The user wants to connect a bank or run an on-demand sync.
- The user wants device recovery/cloud continuity.
- The user opens advanced Statistics after already recording enough history.
- The user creates a repeated categorization rule.
- The user wants a deeper forecast or insight based on their own history.

Avoid locking basic account creation, transaction editing, local backup, data export or deletion. Those locks damage trust rather than demonstrate value.

## Annual retention strategy

- Give annual users a clear savings amount, not only a percentage.
- Provide a renewal reminder and self-serve cancellation.
- Preserve paid access until the paid-through date after cancellation.
- Keep all historical data readable after downgrade.
- Use payment-failure grace for three days while provider retries occur.
- Never make cancellation harder than upgrade.

## Usage-based and seat-based pricing

- **Usage-based:** Use limits only where PennyFlow incurs provider/model cost. Bank on-demand syncs and future generative queries fit. Manual transactions, budgets and exports do not.
- **Seat-based:** Do not use seats for individual Plus. A future Family add-on can include up to five additional members for a fixed annual fee.

## Future add-ons, not launch commitments

| Add-on | Hypothesis | Launch condition |
|---|---:|---|
| Family | ₹499/year or $19.99/year for up to five additional members | Real tenant membership, private/shared scopes and audit tests pass |
| AI insight pack | ₹99 per 50 questions or included monthly allowance | Model privacy, factuality, unit economics and deletion controls pass |
| Adviser export/review | Partner-specific | Regulatory and partner due diligence complete |

## Provider choice

Use Razorpay first behind a provider interface.

- Razorpay supports India subscriptions with cards, UPI Autopay and eMandate.
- Official December 2026 pricing lists 2% domestic gateway platform fee; card subscriptions add 0.9% plus platform fees, while UPI/NACH/eMandate subscription pricing requires confirmation.
- Razorpay documents raw-body HMAC-SHA256 webhook verification, unique event IDs, retries and out-of-order delivery.
- Stripe's official India support page says new India accounts are invite-only, so it should remain a future adapter rather than a launch dependency.

Sources: [Razorpay pricing](https://razorpay.com/pricing.md), [Razorpay subscriptions](https://razorpay.com/docs/payments/subscriptions), [Razorpay webhook validation](https://razorpay.com/docs/webhooks/validate-test/), [Stripe India availability](https://support.stripe.com/questions/stripe-accounts-are-invite-only-in-india).

## Commercial claims policy

- Do not claim a savings amount without a reproducible calculation and clear population definition.
- Do not call deterministic rules “AI” unless the copy explains what is automated.
- Show taxes and renewal terms before payment authorization.
- Publish one-step self-serve cancellation.
- Treat public pricing as a hypothesis until measured against conversion, retention, support load and gross margin.
