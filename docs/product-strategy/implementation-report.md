# Implementation report

**Updated:** 2026-12-27. See also `docs/DATABASE_AUDIT.md` and `docs/PLAY_STORE_LAUNCH.md`.

## Roadmap Phase 1 status

| Requirement | Status |
|---|---|
| Consistent transfer/refund/card/lending/goal calculations | Done. Shared `LedgerAccountingService` |
| Canonical money movement | Transfers, bills, goals, debts, lending, planned payments go through services |
| Backup, restore, sign-out, delete-data, account deletion | Done. Atomic, validated, covers all tables |
| Accurate cloud naming; real privacy and terms | Done |
| Service worker never caches authenticated APIs | Already true; offline fallback and safe updates added |
| Same-browser user isolation | Done. Owner marker plus lock screen |
| Server-owned billing, entitlements, Razorpay in test mode | Existed. Fixed cancellation visibility, refund handling, unready-feature advertising |
| Release gates | 64 tests, CI workflow, 0 production advisories |

## Validation

- `npm test`: 64 passed (was 37).
- `npm run typecheck`: clean. `npm run build`: passes.
- `npm audit --omit=dev`: 0 vulnerabilities (was 5).
- Smoke test on the production server: public pages 200, protected APIs 401, bad support payload 400.
- Lint still has existing debt in untouched files. New and changed release-critical files lint clean.

## External configuration remaining

Apply migrations, provision admins, Razorpay test plans and webhook, Play Billing, legal review, live AA provider. Details in the two docs above.

## Phase 2 progress (2026-12-27)
| Change | Files |
|---|---|
| Search results open the owning screen | `src/lib/search-destination.ts`, `global-search.tsx`, `page.tsx` |
| Subscription renewal notifications (3-day window, one per renewal date) | `src/lib/subscription-renewal.ts`, `NotificationGenerator.ts` |
| Docs aligned with code: free cloud backup, 14-day trial, unsold catalog keys | `subscription-matrix.md`, `pricing-strategy.md`, `monetisation-architecture.md`, `feature-gap-analysis.md`, `feature-roadmap.md` |
| Transaction rules (Plus) | `lib/automation-rules.ts`, `transaction-rules.tsx`, Quick Add, `csv-import.tsx`, `ImportService.ts` |
| Undoable file imports, account picker, per-account duplicates | `ImportBatchService.ts`, `csv-import.tsx` |
| Health score history and trend (Plus) | `lib/health-history.ts`, `health-trend.tsx` |
| Cash-flow forecast and shortfall alert | `lib/cash-flow-forecast.ts`, `forecast-card.tsx`, `NotificationGenerator.ts` |
| Category drill-down in Statistics | `category-drill-sheet.tsx`, `statistics-engine.ts` |
| Fix: Excel export on Import/Export was free; CSV there now escapes quotes and formulas | `csv-import.tsx` |
Not built: live bank provider (needs provider onboarding), household collaboration, investment aggregation, API/MCP and AI chat (need new server-side models).
