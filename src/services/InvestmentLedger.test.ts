import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
vi.stubGlobal('window', {})
const { db } = await import('@/db/schema')
const { InvestmentLedgerService } = await import('./InvestmentLedgerService')
const { summarizeCashFlow, summarizeCashBasis } = await import('./LedgerAccountingService')

const balance = async () => (await db.accounts.get('bank'))!.balance
const all = () => db.transactions.toArray()

beforeEach(async () => {
  await Promise.all([db.accounts.clear(), db.transactions.clear(), db.investments.clear(), db.systemLogs.clear(), db.assets.clear()])
  await db.accounts.add({ id: 'bank', name: 'Bank', type: 'bank', balance: 100_000, openingBalance: 100_000 })
})

describe('InvestmentLedgerService', () => {
  it('buy → payout → partial sale → full sale keeps ledger, balance and holding in sync', async () => {
    const { investmentId } = await InvestmentLedgerService.buy({ target: { newHolding: { name: 'Nifty fund' } }, amount: 10_000, accountId: 'bank', date: '2026-12-01' })
    await InvestmentLedgerService.buy({ target: { investmentId }, amount: 5_000, accountId: 'bank', date: '2026-12-02' })
    expect(await balance()).toBe(85_000)

    let flow = summarizeCashFlow(await all())
    expect(flow).toMatchObject({ income: 0, expenses: 0, invested: 15_000, leftover: -15_000 })

    await InvestmentLedgerService.recordReturn({ investmentId, amount: 300, accountId: 'bank', date: '2026-12-03' })
    flow = summarizeCashFlow(await all())
    expect(flow.income).toBe(300)

    // Value grows to 18,000; sell half for 9,000: cost released 7,500, profit 1,500.
    await InvestmentLedgerService.updateValue(investmentId, 18_000)
    await InvestmentLedgerService.sell({ investmentId, amountReceived: 9_000, fraction: 0.5, accountId: 'bank', date: '2026-12-04' })
    let inv = (await db.investments.get(investmentId))!
    let stats = InvestmentLedgerService.stats(inv, await all())
    expect(stats).toMatchObject({ invested: 15_000, costBasis: 7_500, realisedGain: 1_500, currentValue: 9_000, returns: 300 })
    flow = summarizeCashFlow(await all())
    expect(flow.income).toBe(1_800) // payout + profit only
    expect(flow.invested).toBe(7_500) // 15,000 in − 7,500 principal back

    // Sell the rest at a loss: 7,000 for cost 7,500.
    await InvestmentLedgerService.sell({ investmentId, amountReceived: 7_000, fraction: 1, accountId: 'bank', date: '2026-12-05' })
    inv = (await db.investments.get(investmentId))!
    stats = InvestmentLedgerService.stats(inv, await all())
    expect(stats).toMatchObject({ isClosed: true, costBasis: 0, currentValue: 0, realisedGain: 1_000 })
    flow = summarizeCashFlow(await all())
    expect(flow.income).toBe(1_800) // the loss is not income and not spending
    expect(flow.expenses).toBe(0)
    expect(flow.invested).toBe(500) // 15,000 − 7,500 − 7,000
    // leftover equals the real change in cash.
    expect(flow.leftover).toBe((await balance()) - 100_000)
  })

  it('linking an existing expense moves no money and unlinking restores its category', async () => {
    await db.transactions.add({ id: 't1', date: '2026-12-01', type: 'expense', category: 'Shopping', accounting: 'expense', amount: 4_000, accountId: 'bank', description: 'Gold coin', isRecurring: false })
    const investmentId = await InvestmentLedgerService.linkExpense('t1', { newHolding: { name: 'Gold coin' } })
    expect(await balance()).toBe(100_000)
    let tx = (await db.transactions.get('t1'))!
    expect(tx).toMatchObject({ category: 'Investments', accounting: 'investment', sourceEntityId: investmentId, originalCategory: 'Shopping' })
    expect(summarizeCashFlow([tx])).toMatchObject({ expenses: 0, invested: 4_000 })

    await InvestmentLedgerService.removeEntry('t1')
    tx = (await db.transactions.get('t1'))!
    expect(tx.category).toBe('Shopping')
    expect(tx.sourceEntityType).toBeUndefined()
    expect(summarizeCashFlow([tx])).toMatchObject({ expenses: 4_000, invested: 0 })
  })

  it('deleting a holding with all entries restores the balance, and undo brings it back', async () => {
    const { investmentId } = await InvestmentLedgerService.buy({ target: { newHolding: { name: 'Stock' } }, amount: 2_000, accountId: 'bank' })
    await InvestmentLedgerService.recordReturn({ investmentId, amount: 100, accountId: 'bank' })
    const snap = await InvestmentLedgerService.deleteHolding(investmentId, 'all')
    expect(await balance()).toBe(100_000)
    expect(await db.transactions.count()).toBe(0)
    await InvestmentLedgerService.restore(snap!)
    expect(await db.investments.get(investmentId)).toBeTruthy()
    expect(await db.transactions.count()).toBe(2)
  })

  it('normalize renames old "Investment" income and links legacy holdings', async () => {
    await db.transactions.bulkAdd([
      { id: 'inc', date: '2026-12-01', type: 'income', category: 'Investment', accounting: 'income', amount: 700, accountId: 'bank', description: 'Dividend', isRecurring: false },
      { id: 'buy', date: '2026-12-01', type: 'expense', category: 'Investments', accounting: 'investment', amount: 3_000, accountId: 'bank', description: 'SIP', isRecurring: false },
    ])
    await db.investments.add({ id: 'h', name: 'SIP', type: 'mutual_fund', quantity: 1, buyPrice: 3_000, currentPrice: 3_000, currentValue: 3_000, purchaseDate: '2026-12-01', accountId: 'bank', transactionId: 'buy' })
    await InvestmentLedgerService.normalize()
    await InvestmentLedgerService.normalize() // idempotent
    expect(await db.transactions.get('inc')).toMatchObject({ category: 'Investment returns', accounting: 'investment_return' })
    expect(await db.transactions.get('buy')).toMatchObject({ sourceEntityType: 'investment', sourceEntityId: 'h' })
    const inv = (await db.investments.get('h'))!
    expect(inv.openingCost).toBe(0)
    expect(InvestmentLedgerService.stats(inv, await all()).costBasis).toBe(3_000)
  })

  it('Home and Overview agree on income and invested', async () => {
    const { investmentId } = await InvestmentLedgerService.buy({ target: { newHolding: { name: 'ETF' } }, amount: 1_000, accountId: 'bank' })
    await InvestmentLedgerService.recordReturn({ investmentId, amount: 50, accountId: 'bank' })
    const rows = await all()
    const overview = summarizeCashFlow(rows)
    const home = summarizeCashBasis(rows, new Set())
    expect(home.income).toBe(overview.income)
    expect(home.invested).toBe(overview.invested)
    expect(home.net).toBe(overview.leftover)
  })
})
