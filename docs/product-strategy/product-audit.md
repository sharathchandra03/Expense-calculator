# PennyFlow existing product audit

**Audit date:** 2026-12-23  
**Code snapshot:** `main` at `b0bc364`, with unrelated in-progress workspace edits preserved  
**Method:** Static inspection of all tracked source files, database schemas, migrations, services, UI modules, configuration, and deployment files. Visible controls were not counted as working unless their data path and side effects were verified.

## Product in one sentence

PennyFlow is a mobile-first, local-first personal finance PWA for individuals, especially India-based users, who want manual money tracking, budgeting, goals, debt/lending records, planning, and on-device analysis without making cloud storage mandatory.

## Likely customer and job to be done

The current product best fits an individual or household member who wants one place to understand cash flow, accounts, obligations, goals, debts, money lent to friends, and net worth. INR defaults, UPI/payment-mode concepts, Account Aggregator work, and lending flows point to India as the initial market. The app also supports other currencies and can serve privacy-conscious manual trackers elsewhere.

The strongest customer jobs are:

- Record and correct income, expenses, and transfers.
- Understand where money went and what is available.
- Plan bills, budgets, goals, debt payments, and repayments.
- Keep data usable offline and exportable.
- Consolidate net worth across accounts, assets, investments, and lending.

## Architecture actually present

| Layer | Actual implementation | Audit conclusion |
|---|---|---|
| Client | Next.js 16 App Router, React 19, TypeScript, Tailwind 4, Framer Motion | One client-rendered app shell with dynamically loaded modules; mobile-first phone frame on desktop. |
| Primary data | Dexie/IndexedDB, database version 14 | The browser is authoritative for almost all financial data. Most records have no local user/tenant owner field. |
| Business logic | Services plus direct component writes | Several mature services exist, but many screens bypass them and write to Dexie directly. Repository classes are largely unused. |
| Authentication | Optional Supabase Google OAuth/PKCE | The app works as a guest. Authentication mainly enables cloud backup and financial APIs. |
| Cloud | Supabase `user_data`, support tables, financial consent registry | Cloud sync stores whole-table JSON snapshots. It is backup/sync, not a normalized server ledger. |
| Server APIs | `/api/fin/*` only | Server routes authenticate and isolate Account Aggregator consent operations. Core finance CRUD is not server-backed. |
| Integrations | Supabase, support email function, mock AA provider, ReBIT mapper | Live AA provider adapters are not implemented. |
| PWA | Manifest and service worker | Installable, but runtime caching currently includes same-origin authenticated GET APIs and needs hardening. |
| Deployment | Vercel config and manual Supabase SQL setup | No CI, test framework, migration pipeline, cron, or deployment verification is committed. |

## Status definitions

- **Fully implemented:** The primary workflow and material side effects are wired.
- **Partially implemented:** Useful behavior exists, but material cases or consistency are missing.
- **UI-only / placeholder:** A visible feature does not perform the promised operation.
- **Needs improvement:** Works, but trust, correctness, accessibility, or maintainability issues block commercial use.
- **Missing:** No implementation exists.

## Complete feature inventory

| Module | Existing feature | Current functionality | Completion status | Business value |
|---|---|---|---|---|
| App shell | Branded launch, five-tab navigation, history, code splitting | Home, Analysis, Quick Add, Wallet, and More are wired; secondary modules render from `page.tsx`. | Fully implemented; deep-link `?tab=` reload is incomplete | High: discoverability and app-like feel |
| Onboarding | First-run tutorial | A tutorial module exists, but current workspace changes retire it in favor of the launch animation. | In transition | Medium: activation |
| Home | Daily financial overview | Live balances, net worth, bills, budgets, goals, recent transactions, health and insight cards. | Fully implemented with inherited calculation issues | Very high: primary retention surface |
| Quick Add | Expense and income | Creates ledger rows, adjusts accounts, stores tags/receipts, logs activity. | Needs improvement: recurring flags, bill matching, and goal auto-save paths are inconsistent | Very high: core action |
| Quick Add | Transfer | Creates paired internal-transfer rows and updates both accounts. | Fully implemented | Very high: ledger correctness |
| Quick Add | Lending, asset, bill, goal, planned item shortcuts | Creates records through a mix of services and direct writes. | Partially implemented; shortcuts do not always preserve richer module semantics | High |
| Ledger | Transaction list and views | Search, filters, daily/monthly/calendar/total/notes views, edit, duplicate, delete, transfer pairing, undo. | Fully implemented; local notes sit outside Dexie | Very high: financial audit trail |
| Transaction editing | Correct records | Adjusts account balances when amount/type/account changes and protects imported fields. | Fully implemented; paired-transfer edge cases need review | Very high |
| Accounts | Account/card/wallet management | CRUD, balances, history, payment modes, balance concealment. | Needs improvement: account-screen transfers bypass ledger; deletion leaves orphans | Very high |
| Wallet | Account-focused dashboard | Account selection, balances, scoped activity, quick actions, biometric reveal. | Fully implemented | High |
| Analysis | Spending analysis | Date ranges, category chart, budget status, weekday spend, payment modes, comparisons, export. | Needs improvement: internal transfers inflate totals | High; paid depth candidate after fixes |
| Statistics / Reports | Advanced reporting | Cash flow, comparisons, credit, spending, reports, net worth, CSV/JSON actions. `reports` aliases this module. | Partially implemented: transfer and card calculations diverge; share buttons are inert | High; clear premium candidate after fixes |
| Insights | Rule-based personalized insights | Local historical comparisons, trends, forecasts, recommendations, action links. | Fully implemented as deterministic rules, not generative AI | High retention value if described accurately |
| Financial health | Composite score | Calculates savings, stability, budget, emergency fund, debt, investment, bill, and lending factors. | Needs improvement: budget math does not use the shared multi-category service | High |
| Budgets | Spending limits | Weekly/monthly/yearly and multi-category budgets, per-category limits, start-fresh choice, progress and undo. | Fully implemented | Very high recurring value |
| Bills | Reminder list | CRUD, due dates, search/filter, paid state, alerts. | Partially implemented: paying does not create a transaction; recurring does not roll forward | Medium until consolidated with Planned Payments |
| Planned payments | Future cash flow | Validated plans, projections, manual completion, optional due-date execution, recurring roll-forward. | Fully implemented; execution only occurs when the app runs | High; automation value |
| Personal subscriptions | Track external recurring charges | CRUD, normalized monthly/yearly costs, upcoming renewals, recurring detection. | Partially implemented: cancel only stops local tracking; no merchant action; `lastUsed` has no writer | High if positioned as tracking, not cancellation |
| Goals | Savings goals | CRUD, pacing, milestones, contribution history, linked account movement, monthly auto-save. | Fully implemented in the module; Quick Add bypasses parts of the service model | High |
| Debt planner | Debt payoff | Snowball/avalanche projections and real linked payments with principal/interest history. | Fully implemented with simplified projections | High willingness-to-pay potential |
| Lending | Money lent/borrowed | Interest, repayments, settlements, account/ledger movements, history, reversible entries. | Strong implementation; deleting an entire record does not reverse history | High and India-relevant differentiator |
| Assets | Manual asset tracking | Values, history, account mirrors, net-worth integration, lending summary. | Fully implemented with some overlap with Lending | High |
| Investments | Manual portfolio | Holdings, allocation, gain/loss, net-worth contribution. | Partially implemented: no live prices/import and edit UI is unreachable | Medium now; high later |
| Split expenses | Split a bill | Equal-split records and some reimbursement settlement into an account. | Partially implemented: custom/percentage modes still behave equally; source transaction link is empty | Medium; acquisition loop after completion |
| Shared wallets | Local group expense model | Local members, expenses, balances and who-pays-whom calculation. | UI/data-only collaboration: no invitation redemption, backend membership, role enforcement, or settlement | Low until real collaboration exists |
| Receipts | Receipt gallery | Displays compressed receipt images attached to transactions, search and lightbox. | Partially implemented: no export/download, delete, or transaction drill-down | Medium |
| Categories | Custom taxonomy | Add/edit/delete custom categories, hide defaults, reorder, icon/color preferences. | Fully implemented; Settings uses an older category source | High data-quality value |
| CSV/XLS import | Data migration | Parse CSV/XLS/XLSX, map columns, preview, deduplicate, import and adjust balances. | Needs improvement: first-account default, weak duplicate key, no rollback | High acquisition value |
| Export | Data portability | Configurable date/type/account filters and CSV/XLSX export in `ExportSheet`; other screens use less complete exports. | Fully implemented in one flow, inconsistently reused | Essential trust feature; keep a free format |
| Local backup/restore | Full-device backup | Downloads and restores JSON-like backups. | Needs improvement: several Dexie tables and app preferences are omitted | Essential; must stay free |
| Cloud backup/sync | Supabase backup | Optional whole-table uploads/restores under owner RLS. | Needs improvement: mislabeled as Google Drive, non-atomic, omitted tables, last-write conflict risk | Strong paid service only after reliability fixes |
| Bank connections | Account Aggregator consent/import | Authenticated consent APIs, mock provider, idempotent local import, review queue, learned categories. | Sandbox complete; all live providers are placeholders | Highest-value future paid feature |
| Notifications | In-app alerts | Generates bill/budget/goal alerts and supports read/delete. | Partially implemented: actions and OS scheduling are absent; several settings are cosmetic | Medium retention value |
| Search | Global lookup | Searches transactions, bills, assets, goals and lending. | Read-only result list; clicking does not navigate | Medium |
| Day / Calendar / Custom views | Alternate transaction views | Live date navigation, calendar totals, and custom filters. | Functional but mostly read-only | Medium |
| App lock | PIN/biometric privacy screen | Local PIN and WebAuthn-style balance reveal/preferences. | Functional UI privacy, not encryption at rest | Medium perceived trust |
| Profile | Local profile/avatar | Inline edit and compressed avatar storage; auth identity shown when signed in. | Fully implemented | Low direct revenue |
| Support | Ticket intake | Multi-step tickets, attachments, diagnostics, offline queue, optional Supabase upload. | Partially implemented; anonymous abuse controls and backup coverage are weak | High operational value |
| Support admin | Operator inbox | Server-authorized RPC list/status changes and attachment access. | Implemented with duplicated client/server email allowlists | Medium internal value |
| Settings | Preferences | Currency, theme, defaults, lock, backup, cloud sign-in, and many toggles. | Partially implemented; multiple flags have no consumer and Pro crowns do not gate actions | High trust/conversion surface after cleanup |
| SaaS billing | PennyFlow plan purchase | “Upgrade to Pro” routes to health; restore purchases is a toast. | UI-only / missing | Revenue blocker |
| Entitlements | Central feature access | No plan, entitlement, usage, trial, add-on, override, or backend guard exists. | Missing | Revenue and security blocker |
| Payment processing | Checkout/webhooks | No provider SDK, checkout API, signature verification, webhook, invoice or payment table. | Missing | Revenue blocker |
| Legal/privacy | Privacy and terms | Labels route to About; product copy overstates local-only behavior when cloud sync is used. | Missing / misleading | Launch blocker |
| Testing/CI | Automated release gates | TypeScript/build scripts exist; no tests or CI. Lint has substantial pre-existing debt. | Missing | Launch and billing-risk blocker |

## Strongest selling points

1. **Local-first breadth:** Most useful personal-finance workflows function without mandatory cloud storage.
2. **India-relevant money workflows:** INR defaults, UPI/payment modes, lending/borrowing, and Account Aggregator architecture fit real local behavior.
3. **A broad planning system:** Budgets, planned cash flow, goals, debt payoff, lending, subscriptions, assets, and net worth live in one app.
4. **Polished mobile interaction:** The app has a coherent purple visual language, app-like navigation, motion, haptics hooks, and useful shared money components.
5. **Data portability foundations:** Local backup and export already exist, even though table coverage must be repaired.

## Commercial blockers found

- Core calculations differ by screen, especially internal transfers and credit-card balances.
- Backup, sign-out, and delete flows do not cover every data table.
- Same-browser user isolation is incomplete.
- Cloud backup is described as Google Drive but uses Supabase.
- Live bank integration does not exist.
- Current “Pro” markers are cosmetic and sometimes mark settings that do not affect behavior.
- No billing authority, webhook processing, entitlement model, usage meter, or admin audit exists.
- The service worker can cache authenticated API GET responses by URL.
- Accessibility gaps include disabled pinch zoom, custom dialogs without complete focus management, silent toasts, and undersized controls.
- README claims such as “Production Ready,” “all features implemented,” and measured performance are not supported by committed test or measurement artifacts.

## Audit conclusion

PennyFlow already has more functional breadth than a typical expense-tracker prototype. Its best commercial path is not to add many more modules. The next work should make financial results consistent, make backup/account lifecycle trustworthy, complete one live Indian bank-import path, and sell automation plus dependable cloud services. Manual tracking, the ledger, basic analysis, local backup, and user data export should remain free.
