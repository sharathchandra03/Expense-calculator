# PennyFlow pricing strategy

**Date:** 2026-12-23  
**Status:** Recommended launch hypothesis. Competitor prices are verified separately in `competitor-analysis.md`; PennyFlow prices are proposals, not market facts.

## Recommended model (revised 2026-12-27)
Freemium with **three plans**: Free, Plus and Pro. Every monthly price is under ₹100. Each plan can be paid monthly or yearly, and the yearly price is shown as a per-month figure with the saving.

| Plan | For | Monthly | Yearly | Yearly per month | You save yearly | Intl monthly | Intl yearly |
|---|---|---:|---:|---:|---|---:|---:|
| Free | Manual trackers | ₹0 | ₹0 | ₹0 | n/a | $0 | $0 |
| Plus | People who want to understand their money | **₹49** | **₹399** | ₹33.3 | ₹189 (32%, about 4 months free) | $1.49 | $11.99 |
| Pro | People who want the bank to do the typing | **₹99** | **₹799** | ₹66.6 | ₹389 (33%, about 4 months free) | $2.99 | $23.99 |

Prices are tax-inclusive display prices. The single source of truth is `src/lib/billing/catalog.ts`; `catalog.test.ts` fails if a monthly price reaches ₹100 or yearly stops being cheaper.

### What each plan includes, and why it is split this way
| Feature | Free | Plus ₹49 | Pro ₹99 |
|---|---|---|---|
| Manual tracking, budgets, goals, debt, lending | Yes | Yes | Yes |
| Cloud backup and restore | Yes | Yes | Yes |
| Basic analysis, CSV export | Yes | Yes | Yes |
| Auto-categorise rules | 3 | 25 | Unlimited |
| 30-day cash-flow forecast and shortfall alert | Yes | Yes | Yes |
| Statistics with category drill-down | Locked | Yes | Yes |
| Insights, health-score trend, 90-day forecast | Locked | Yes | Yes |
| Excel and report exports | Locked | Yes | Yes |
| Bank and UPI auto-import | Locked | Locked | Yes |
| On-demand bank syncs | None | None | 30 a month |
| Support | Standard | Standard | Priority |

Design choices that push free users to pay without taking away trust features:
1. **Free is useful but visibly capped.** The 3-rule limit is felt the first time someone sets up a fourth merchant. The Statistics, Insights and trend screens are previewed with a clear Plus prompt at the moment of intent.
2. **Plus is an easy yes.** ₹49 is under the cost of a tea-and-snack. It unlocks the screens people already tap on (Statistics, Insights, Excel).
3. **Pro holds the one feature with a real running cost.** Bank import costs money per sync, so it is only in Pro with a monthly sync cap.
4. **Yearly is shown first.** The yearly toggle is selected by default and every card shows the per-month price next to the struck-through monthly price.
5. **Backup, export and deletion are never paywalled.** That keeps trust and avoids store-policy and consumer-law problems.

### Margin check (do before going live)
At ₹99 inclusive of tax, a GST-registered seller keeps about ₹84 after 18% GST. Razorpay's fee comes out of that. Bank sync must therefore cost well under ₹30 per user per month. Confirm the Account Aggregator provider's per-fetch price before live billing. If it is higher, lower the 30-sync cap rather than raising the price above ₹99.

### Launch prerequisites

Do not charge for Plus until all of these are true:

1. At least one live bank provider is reliable for the stated supported institutions.
2. Cloud backup includes every promised table and has tested restore behavior.
3. Core reports exclude transfers/refunds consistently.
4. The billing migration, webhook endpoint, cancellation and account deletion lifecycle pass tests.
5. Privacy and terms pages accurately describe cloud and provider processing.

Until then, the billing implementation should remain in test mode or enforcement-off rollout mode.

## Price rationale
- ₹49 and ₹99 sit under common impulse thresholds and below Fold Plus (₹999 a year) per month, so PennyFlow is cheap to try while its bank coverage is still growing.
- Yearly at about a third off (4 months free) is large enough to be obvious and small enough to protect revenue. Yearly buyers also churn less.
- International prices are display-only until a provider that bills in those currencies is connected.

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
