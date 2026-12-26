/**
 * File imports (CSV / Excel) as undoable batches.
 *
 * Every imported row carries importBatchId/At/Label. A batch can be listed and
 * rolled back as a whole: the rows are deleted and each account balance moves
 * by the exact opposite of what the import did, in one database transaction.
 */
import { db, generateUUID, syncAccountToAsset, type Account, type Transaction } from '@/db/schema'
import { balanceEffect } from '@/services/AccountBalanceService'

export interface ImportRow {
  date: string
  description: string
  amount: number
  type: 'income' | 'expense'
  category: string
}

export interface ImportBatchSummary {
  id: string
  at: string
  label: string
  count: number
  moneyIn: number
  moneyOut: number
}

const round2 = (n: number) => Math.round(n * 100) / 100
const norm = (s: string) => s.trim().toLowerCase()

/** Same account, day, direction, amount and note: a row that is already in the ledger. */
export function isDuplicateImport(
  existing: readonly Pick<Transaction, 'date' | 'amount' | 'type' | 'description' | 'accountId'>[],
  row: ImportRow,
  accountId: string,
): boolean {
  return existing.some(tx =>
    tx.accountId === accountId
    && tx.date === row.date
    && tx.type === row.type
    && Math.abs(tx.amount - row.amount) < 0.005
    && norm(tx.description || '') === norm(row.description))
}

export function summariseBatches(rows: readonly Pick<Transaction, 'importBatchId' | 'importBatchAt' | 'importBatchLabel' | 'type' | 'amount'>[]): ImportBatchSummary[] {
  const map = new Map<string, ImportBatchSummary>()
  for (const r of rows) {
    if (!r.importBatchId) continue
    const entry = map.get(r.importBatchId) ?? {
      id: r.importBatchId,
      at: r.importBatchAt ?? '',
      label: r.importBatchLabel || 'File import',
      count: 0, moneyIn: 0, moneyOut: 0,
    }
    entry.count += 1
    if (r.type === 'income') entry.moneyIn = round2(entry.moneyIn + r.amount)
    else entry.moneyOut = round2(entry.moneyOut + r.amount)
    map.set(r.importBatchId, entry)
  }
  return [...map.values()].sort((a, b) => b.at.localeCompare(a.at))
}

async function moveBalance(accountId: string, delta: number) {
  const account: Account | undefined = await db.accounts.get(accountId)
  if (!account || account.linkedAccountId || !delta) return
  const balance = round2((account.balance || 0) + delta)
  await db.accounts.update(accountId, { balance })
  await syncAccountToAsset(account.name, balance)
}

export class ImportBatchService {
  /** Adds rows to one account as a single batch. Returns the batch id. */
  static async importRows(rows: readonly ImportRow[], accountId: string, label: string): Promise<{ batchId: string; created: number }> {
    const batchId = generateUUID()
    const at = new Date().toISOString()
    await db.transaction('rw', [db.transactions, db.accounts, db.assets, db.systemLogs], async () => {
      let target = accountId
      if (!target || !(await db.accounts.get(target))) {
        target = generateUUID()
        await db.accounts.add({ id: target, name: 'Imported Account', type: 'bank', balance: 0 })
      }
      let net = 0
      for (const row of rows) {
        await db.transactions.add({
          id: generateUUID(),
          date: row.date,
          type: row.type,
          category: row.category,
          amount: row.amount,
          accountId: target,
          description: row.description,
          isRecurring: false,
          importBatchId: batchId,
          importBatchAt: at,
          importBatchLabel: label,
        })
        net += balanceEffect(row)
      }
      await moveBalance(target, net)
      await db.systemLogs.add({
        id: generateUUID(), timestamp: at, type: 'system',
        description: `Imported ${rows.length} transactions from ${label}`,
      })
    })
    return { batchId, created: rows.length }
  }

  static async listBatches(): Promise<ImportBatchSummary[]> {
    const rows = await db.transactions.filter(t => !!t.importBatchId).toArray()
    return summariseBatches(rows)
  }

  /**
   * Removes a whole import and puts balances back. Rows that another feature
   * has since taken over (a transfer, a goal payment, ...) are kept.
   */
  static async rollback(batchId: string): Promise<{ removed: number; kept: number }> {
    let removed = 0
    let kept = 0
    await db.transaction('rw', [db.transactions, db.accounts, db.assets, db.systemLogs], async () => {
      const rows = await db.transactions.filter(t => t.importBatchId === batchId).toArray()
      const effects = new Map<string, number>()
      for (const row of rows) {
        if (row.sourceEntityType || row.movementId || row.plannedPaymentId) { kept++; continue }
        await db.transactions.delete(row.id)
        effects.set(row.accountId, (effects.get(row.accountId) ?? 0) - balanceEffect(row))
        removed++
      }
      for (const [accountId, delta] of effects) await moveBalance(accountId, delta)
      await db.systemLogs.add({
        id: generateUUID(), timestamp: new Date().toISOString(), type: 'system',
        description: `Undid an import: removed ${removed} transactions${kept ? `, kept ${kept} that are now linked elsewhere` : ''}`,
      })
    })
    return { removed, kept }
  }
}
