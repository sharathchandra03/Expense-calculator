# Database and data-security audit

Date: 2026-12-24. Scope: browser database (Dexie), Supabase schema and RLS, server routes, backup, restore, sync and deletion.

## Storage layers

| Layer | Holds | Owner boundary |
|---|---|---|
| IndexedDB (Dexie v15) | All finance records, 27 tables | Local-owner marker (`guest` or `user:<uuid>`); app is blocked if the signed-in user differs |
| localStorage | Preferences, lock settings | Registry-listed keys only; wiped on device clear |
| `user_sync_state` + 27 `pf_*` tables (Supabase) | One real table per kind of data (`pf_transactions`, `pf_accounts`, `pf_goals`, ...), one row per record. Free for every signed-in user. Restored automatically on sign-in when the device is empty | Every row has `user_id` (FK to `auth.users`, cascade delete); primary key `(user_id, id)`; RLS owner read-only; writes only via `save_user_snapshot` RPC |
| `user_backups` (Supabase, legacy) | Old one-blob-per-user backup, kept only as a rollback copy after migration | Drop in a later migration once verified |
| `user_data` (Supabase, legacy) | Old per-table rows | Known table names only, 10 MB cap; read and delete retained for migration |
| Billing / consent tables | Server-owned | RLS read-only for owner; writes service-role only |
| `support_tickets` + storage | Tickets and screenshots | No direct anon writes; only `/api/support` |

## Findings fixed

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | Critical | Cloud sync replaced whole tables, so a stale device could overwrite newer data | Single atomic backup row with a generation token. A stale device gets `backup_conflict` and nothing is overwritten. Guest merge is by record ID |
| 2 | Critical | No local owner boundary: a second account on the same browser saw and uploaded the first user's data | Owner marker checked before any finance UI renders. Mismatch shows a lock screen with sign-out, or backup-then-clear |
| 3 | Critical | "Delete Account" cleared 10 of 27 tables and did nothing server-side | `DELETE /api/account` cancels renewals, revokes consents, removes attachments, tickets, backups and the auth user. Local clear covers every table and key |
| 4 | High | Restore cleared tables, swallowed errors and reported success | Full validation, SHA-256 manifest and row counts first, then one Dexie transaction. Any failure rolls back |
| 5 | High | Backup silently wrote empty arrays when a table read failed | Fails closed; reads in one transaction |
| 6 | High | Anonymous clients could insert unlimited tickets and upload any file | Direct anon policies dropped. Server route validates size, type and magic bytes, with DB-backed rate limiting |
| 7 | High | Support email function accepted calls when its secret was unset, and embedded raw URLs | Fails closed, constant-time compare, attribute escaping, URLs limited to the project host |
| 8 | High | A personal email was seeded as support and billing admin in migrations | Seed removed; admins are UUID rows in `support_admins` / `billing_admins` |
| 9 | High | Re-running `schema.sql` recreated permissive write policies that bypass entitlements | `schema.sql` deprecated; migrations are the only source; launch migration drops legacy policies |
| 10 | High | Billing audit foreign keys blocked auth-user deletion | `ON DELETE SET NULL` |
| 11 | Medium | A newer "allow" could override an emergency "deny" | Any active deny wins, in SQL |
| 12 | Medium | CSV exports allowed spreadsheet formula injection | Shared `csvCell` encoder |
| 13 | Medium | Missing preference keys in backup; one key survived sign-out | One registry for backup and cleanup |
| 14 | Medium | `user_data` accepted arbitrary table names and sizes | CHECK constraints |
| 15 | Medium | Account deletion in the UI left orphaned history | Accounts with linked history cannot be deleted |
| 16 | Critical | Cloud backup and restore required the Plus plan, so free users could not save data or get it back after reinstalling | `cloud_sync` is a free feature in the catalog and in `billing_user_has_feature` (migration `20261225000000_free_cloud_sync.sql`). An admin deny override still wins |
| 17 | Medium | A backup write could store any JSON in a user's row | `user_backups_payload_shape` check and a non-null `auth.uid()` check in `save_user_backup` |
| 19 | High | All of a user's data lived in one JSON blob, so it could not be inspected, queried or sized per data type | Migration `20261226000000_structured_user_data.sql`: per-entity `pf_*` tables keyed by `(user_id, id)`. Existing blobs are copied over with their generation token. Only changed rows are written and deleted rows are removed, in one transaction |
| 18 | Medium | Every focus or edit uploaded the full backup even when nothing changed | Upload is skipped when the backup checksum matches the last uploaded one |

## Financial integrity fixed

- Transfers get a stable `movementId` on both legs. Editing one leg updates both and conserves money. A regression test caught and fixed a stale-balance bug in this path.
- One accounting classification (`LedgerAccountingService`) now drives Home, Analysis, Statistics, Budgets, Health and Insights, so transfers, card payments, lending, goal savings, investments and debt principal no longer inflate income or spending.
- Goal auto-save no longer fires from income entry; each monthly run is one transaction with its month marker.
- Bills create a real transaction when paid; fuzzy auto-payment removed.
- Net worth includes goal savings, standalone debts and card overpayments. Wealth chart uses the same figure.
- Debt payments accrue interest by actual days, keep cents, and roll freed minimums into the next debt. Non-amortizing plans no longer show a fake debt-free date.
- Feature-owned rows (goal, debt, lending, bill, planned payment) cannot be edited or deleted from the generic ledger.
- Connected-bank balances are never adjusted locally.
- Date defaults use local dates instead of UTC.

## Remaining risks (not code-fixable here)

- **Device data is not encrypted.** The app lock is a privacy screen. For a store release, either describe it that way (done in privacy policy) or add key-derived encryption.
- **Whole-snapshot sync.** Data is stored per record, but a device still uploads its full state and a stale device is rejected rather than merged. True multi-device editing needs row-level sync (Phase 3).
- **Rate limits** on billing and bank routes are still per-instance memory; support uses the database.
- **Migrations are not applied to your Supabase project.** Run `supabase db push`, then provision admins by UUID.
- **Storage size.** Each user is one JSON row (receipt images are inside it). The Supabase free database is 500 MB, so many users with receipts can fill it. Watch per-user size with `select user_id, count(*) from pf_transactions group by 1 order by 2 desc`.
- **Imported-vs-manual duplicate matching** and stable bank-account identity across reconnects are not implemented (bank sync is sandbox-only).
- **Lending interest** still differs between two screens (annual vs monthly compounding).
- Legal text is a draft and needs counsel review.
