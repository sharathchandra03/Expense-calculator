import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
vi.stubGlobal('window', {})

const { db } = await import('@/db/schema')
const { ImportService, ledgerIdFor } = await import('./ImportService')

const localIso = (date: string) => new Date(`${date}T12:00:00`).toISOString()

async function seed() {
  await db.transaction('rw', db.tables, async () => { for (const t of db.tables) await t.clear() })
  await db.accounts.add({ id: 'acc', name: 'HDFC', type: 'bank', balance: 5_000, linkedAccountId: 'link' })
  await db.linkedAccounts.add({
    id: 'link', consentId: 'c', providerAccountRef: 'r', fiType: 'DEPOSIT', institutionName: 'HDFC',
    accountType: 'SAVINGS', maskedNumber: 'XX1', currency: 'INR', localAccountId: 'acc', isSimulated: false, createdAt: '',
  })
}
const bankRow = (id: string, date: string, amount: number, direction: 'debit' | 'credit' = 'debit') => ({
  id, consentId: 'c', linkedAccountId: 'link', providerAccountRef: 'r', amount, direction,
  timestamp: localIso(date), date, narration: 'UPI/SWIGGY', mode: 'UPI', counterpartyType: 'merchant' as const,
  category: 'Food & Dining', confidence: 0.9, categorySource: 'merchant_dictionary', needsReview: false,
  accounting: direction === 'debit' ? 'expense' : 'income', isSimulated: false, importedAt: '',
})
const manual = (id: string, date: string, amount: number, extra = {}) => ({
  id, date, type: 'expense' as const, category: 'Dining out', amount, accountId: 'acc',
  description: 'Lunch', isRecurring: false, ...extra,
})

describe('manual and bank row reconciliation', () => {
  beforeEach(seed)

  it('adopts a matching manual entry instead of creating a duplicate', async () => {
    await db.transactions.add(manual('m1', '2026-12-10', 450))
    await db.importedTransactions.add(bankRow('b1', '2026-12-11', 450))
    await ImportService.applyLedger(['b1'], false)
    const rows = await db.transactions.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: 'm1', category: 'Dining out', importedId: 'b1', reconciledWithImport: true })
  })

  it('does not guess when two manual entries fit', async () => {
    await db.transactions.bulkAdd([manual('m1', '2026-12-10', 450), manual('m2', '2026-12-10', 450)])
    await db.importedTransactions.add(bankRow('b1', '2026-12-10', 450))
    await ImportService.applyLedger(['b1'], false)
    expect((await db.transactions.toArray()).map(t => t.id).sort()).toEqual([ledgerIdFor('b1'), 'm1', 'm2'].sort())
  })

  it('does not match a different amount, direction or account', async () => {
    await db.transactions.add(manual('m1', '2026-12-10', 451))
    await db.importedTransactions.add(bankRow('b1', '2026-12-10', 450))
    await ImportService.applyLedger(['b1'], false)
    expect(await db.transactions.count()).toBe(2)
  })

  it('is stable when the same bank row is applied again', async () => {
    await db.transactions.add(manual('m1', '2026-12-10', 450))
    await db.importedTransactions.add(bankRow('b1', '2026-12-10', 450))
    await ImportService.applyLedger(['b1'], false)
    await ImportService.applyLedger(['b1'], false)
    expect(await db.transactions.count()).toBe(1)
  })

  it('merges a manual entry typed after the bank row, keeping the user category', async () => {
    await db.importedTransactions.add(bankRow('b1', '2026-12-10', 450))
    await ImportService.applyLedger(['b1'], false)
    expect(await db.transactions.count()).toBe(1)
    await db.transactions.add(manual('m1', '2026-12-10', 450))
    const merged = await ImportService.reconcileManualEntries()
    const rows = await db.transactions.toArray()
    expect(merged).toBe(1)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: 'm1', category: 'Dining out', importedId: 'b1' })
  })
})
