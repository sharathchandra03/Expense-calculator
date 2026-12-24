import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
vi.stubGlobal('window', {})

const { db } = await import('@/db/schema')
const split = await import('./SplitService')
const { summarizeCashFlow } = await import('./LedgerAccountingService')
const { computeShares, computeBalances, SplitService } = split

describe('computeShares', () => {
  it('splits equally without losing a cent', () => {
    const r = computeShares('equal', 100, [{ name: 'a' }, { name: 'b' }, { name: 'c' }])
    expect(r.amounts.reduce((s, v) => s + v, 0)).toBeCloseTo(100, 10)
    expect(r.amounts.sort()).toEqual([33.33, 33.33, 33.34])
  })
  it('validates exact amounts', () => {
    expect(computeShares('custom', 100, [{ name: 'a', input: 60 }, { name: 'b', input: 30 }]).error).toMatch(/10.00 still/)
    expect(computeShares('custom', 100, [{ name: 'a', input: 60 }, { name: 'b', input: 40 }]).error).toBeUndefined()
  })
  it('requires percentages to total 100 and rounds exactly', () => {
    expect(computeShares('percentage', 100, [{ name: 'a', input: 50 }, { name: 'b', input: 40 }]).error).toMatch(/100%/)
    const r = computeShares('percentage', 100, [{ name: 'a', input: 33.33 }, { name: 'b', input: 33.33 }, { name: 'c', input: 33.34 }])
    expect(r.amounts.reduce((s, v) => s + v, 0)).toBeCloseTo(100, 10)
  })
  it('splits by shares proportionally', () => {
    expect(computeShares('shares', 90, [{ name: 'a', input: 1 }, { name: 'b', input: 2 }]).amounts).toEqual([30, 60])
  })
})

async function reset() {
  await db.transaction('rw', db.tables, async () => { for (const t of db.tables) await t.clear() })
  await db.accounts.bulkAdd([
    { id: 'bank', name: 'Bank', type: 'bank', balance: 10_000, openingBalance: 10_000 },
  ])
}

describe('SplitService ledger effects', () => {
  beforeEach(reset)

  it('books the full bill when you pay and nets friend repayments against it', async () => {
    const id = await SplitService.create({
      description: 'Dinner', total: 3_000, paidBy: 'You', accountId: 'bank', mode: 'equal', category: 'Food',
      people: [{ name: 'You' }, { name: 'Asha' }, { name: 'Ravi' }],
    })
    expect((await db.accounts.get('bank'))!.balance).toBe(7_000)

    await SplitService.settle(id, 'Asha', 'bank')
    await SplitService.settle(id, 'Ravi', 'bank')
    expect((await db.accounts.get('bank'))!.balance).toBe(9_000)

    // Real spending is only your own third, not 3000 minus nothing.
    const flow = summarizeCashFlow(await db.transactions.toArray())
    expect(flow.expenses).toBe(1_000)
    expect(flow.income).toBe(0)
  })

  it('reports who owes whom, respecting who paid', async () => {
    await SplitService.create({ description: 'Cab', total: 600, paidBy: 'You', accountId: 'bank', mode: 'equal',
      people: [{ name: 'You' }, { name: 'Asha' }] })
    await SplitService.create({ description: 'Lunch', total: 1_000, paidBy: 'Ravi', mode: 'equal',
      people: [{ name: 'You' }, { name: 'Ravi' }] })
    const t = computeBalances(await db.splits.toArray())
    expect(t.owedToYou).toBe(300)
    expect(t.youOwe).toBe(500)
    expect(t.net).toBe(-200)
  })

  it('books your payment as your expense when a friend paid', async () => {
    const id = await SplitService.create({ description: 'Lunch', total: 1_000, paidBy: 'Ravi', category: 'Food', mode: 'equal',
      people: [{ name: 'You' }, { name: 'Ravi' }] })
    expect(await db.transactions.count()).toBe(0)
    await SplitService.settle(id, 'You', 'bank')
    expect((await db.accounts.get('bank'))!.balance).toBe(9_500)
    expect(summarizeCashFlow(await db.transactions.toArray()).expenses).toBe(500)
  })

  it('reverses everything on unsettle and delete', async () => {
    const id = await SplitService.create({ description: 'Dinner', total: 200, paidBy: 'You', accountId: 'bank', mode: 'equal',
      people: [{ name: 'You' }, { name: 'Asha' }] })
    await SplitService.settle(id, 'Asha', 'bank')
    await SplitService.unsettle(id, 'Asha')
    expect((await db.accounts.get('bank'))!.balance).toBe(9_800)
    await SplitService.remove(id)
    expect((await db.accounts.get('bank'))!.balance).toBe(10_000)
    expect(await db.transactions.count()).toBe(0)
    expect(await db.splits.count()).toBe(0)
  })

  it('rejects an invalid split before touching any data', async () => {
    await expect(SplitService.create({ description: 'x', total: 100, paidBy: 'You', accountId: 'bank', mode: 'custom',
      people: [{ name: 'You', input: 10 }, { name: 'Asha', input: 10 }] })).rejects.toThrow(/still to assign/)
    expect(await db.transactions.count()).toBe(0)
    expect((await db.accounts.get('bank'))!.balance).toBe(10_000)
  })
})
