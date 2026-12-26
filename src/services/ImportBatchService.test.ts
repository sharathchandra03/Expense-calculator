import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('window', { localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, location: { origin: 'http://test' } })
vi.stubGlobal('navigator', { serviceWorker: undefined })
const { db } = await import('@/db/schema')
const { ImportBatchService, isDuplicateImport, summariseBatches } = await import('./ImportBatchService')

async function reset() {
  await db.transaction('rw', db.tables, async () => { for (const t of db.tables) await t.clear() })
  await db.accounts.bulkAdd([
    { id: 'bank', name: 'Bank', type: 'bank', balance: 1000, openingBalance: 1000 },
    { id: 'card', name: 'Card', type: 'card', balance: 5000, openingBalance: 5000, creditLimit: 10000 },
  ])
}
const rows = [
  { date: '2026-01-02', description: 'Salary', amount: 500, type: 'income' as const, category: 'Salary' },
  { date: '2026-01-03', description: 'Swiggy', amount: 120, type: 'expense' as const, category: 'Food' },
]

describe('ImportBatchService', () => {
  beforeEach(reset)

  it('imports into the chosen account and moves its balance', async () => {
    const { created } = await ImportBatchService.importRows(rows, 'card', 'card.csv')
    expect(created).toBe(2)
    expect((await db.accounts.get('card'))!.balance).toBe(5380)
    expect((await db.accounts.get('bank'))!.balance).toBe(1000)
    expect(await db.transactions.where('accountId').equals('card').count()).toBe(2)
  })

  it('rolls a batch back and restores the balance exactly', async () => {
    const { batchId } = await ImportBatchService.importRows(rows, 'bank', 'bank.csv')
    expect((await db.accounts.get('bank'))!.balance).toBe(1380)
    const result = await ImportBatchService.rollback(batchId)
    expect(result).toEqual({ removed: 2, kept: 0 })
    expect((await db.accounts.get('bank'))!.balance).toBe(1000)
    expect(await db.transactions.count()).toBe(0)
  })

  it('leaves other batches and manual rows alone', async () => {
    await db.transactions.add({ id: 'manual', date: '2026-01-01', type: 'expense', category: 'Food', amount: 10, accountId: 'bank', description: 'Tea', isRecurring: false })
    const a = await ImportBatchService.importRows(rows, 'bank', 'a.csv')
    const b = await ImportBatchService.importRows(rows, 'bank', 'b.csv')
    await ImportBatchService.rollback(a.batchId)
    const left = await db.transactions.toArray()
    expect(left.filter(t => t.importBatchId === b.batchId)).toHaveLength(2)
    expect(left.some(t => t.id === 'manual')).toBe(true)
    expect(await ImportBatchService.listBatches()).toHaveLength(1)
  })

  it('keeps rows another feature has taken over', async () => {
    const { batchId } = await ImportBatchService.importRows(rows, 'bank', 'x.csv')
    const first = (await db.transactions.toArray())[0]
    await db.transactions.update(first.id, { movementId: 'm1' })
    const result = await ImportBatchService.rollback(batchId)
    expect(result.kept).toBe(1)
    expect(await db.transactions.count()).toBe(1)
  })

  it('creates an account when none exists', async () => {
    await db.accounts.clear()
    await ImportBatchService.importRows(rows, '', 'f.csv')
    const accounts = await db.accounts.toArray()
    expect(accounts).toHaveLength(1)
    expect(accounts[0].balance).toBe(380)
  })
})

describe('duplicate detection and summaries', () => {
  it('matches only the same account, direction, day, amount and note', () => {
    const existing = [{ date: '2026-01-03', amount: 120, type: 'expense' as const, description: ' swiggy ', accountId: 'bank' }]
    expect(isDuplicateImport(existing, rows[1], 'bank')).toBe(true)
    expect(isDuplicateImport(existing, rows[1], 'card')).toBe(false)
    expect(isDuplicateImport(existing, { ...rows[1], amount: 121 }, 'bank')).toBe(false)
    expect(isDuplicateImport(existing, { ...rows[1], type: 'income' }, 'bank')).toBe(false)
  })
  it('summarises batches newest first', () => {
    const out = summariseBatches([
      { importBatchId: 'a', importBatchAt: '2026-01-01T00:00:00Z', importBatchLabel: 'a.csv', type: 'income', amount: 10 },
      { importBatchId: 'a', importBatchAt: '2026-01-01T00:00:00Z', importBatchLabel: 'a.csv', type: 'expense', amount: 4 },
      { importBatchId: 'b', importBatchAt: '2026-02-01T00:00:00Z', importBatchLabel: 'b.csv', type: 'expense', amount: 1 },
      { type: 'expense', amount: 99 },
    ])
    expect(out.map(b => b.id)).toEqual(['b', 'a'])
    expect(out[1]).toMatchObject({ count: 2, moneyIn: 10, moneyOut: 4 })
  })
})
