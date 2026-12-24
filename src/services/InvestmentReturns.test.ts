import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
vi.stubGlobal('window', {})
const { db } = await import('@/db/schema')
const { InvestmentLedgerService } = await import('./InvestmentLedgerService')
const { xirr, fixedIncomeValue, grow } = await import('@/lib/investment-math')

beforeEach(async () => {
  await Promise.all([db.accounts.clear(), db.transactions.clear(), db.investments.clear(), db.systemLogs.clear(), db.assets.clear()])
  await db.accounts.add({ id: 'bank', name: 'Bank', type: 'bank', balance: 1_000_000, openingBalance: 1_000_000 })
})

describe('investment maths', () => {
  it('XIRR of -1000 then +1100 a year later is 10%', () => {
    expect(xirr([{ date: '2025-01-01', amount: -1000 }, { date: '2026-01-01', amount: 1100 }])).toBeCloseTo(0.1, 4)
  })
  it('XIRR handles a monthly SIP', () => {
    const flows = Array.from({ length: 12 }, (_, i) => ({ date: `2025-${String(i + 1).padStart(2, '0')}-01`, amount: -1000 }))
    flows.push({ date: '2026-01-01', amount: 12_800 })
    const r = xirr(flows)!
    expect(r).toBeGreaterThan(0.11)
    expect(r).toBeLessThan(0.14)
  })
  it('bank FD compounds quarterly: 1,00,000 at 7% for a year', () => {
    expect(grow(100_000, 7, 'quarterly', 1)).toBeCloseTo(100_000 * Math.pow(1.0175, 4), 2)
    expect(fixedIncomeValue([{ date: '2025-01-01', amount: 100_000 }], 7, 'quarterly', '2027-01-01', '2026-01-01')).toBeCloseTo(107_185.9, 0)
  })
})

describe('units and fixed income holdings', () => {
  it('uses the average cost when selling units', async () => {
    const { investmentId } = await InvestmentLedgerService.buy({ target: { newHolding: { name: 'Nifty fund', type: 'mutual_fund' } }, amount: 0, units: 10, unitPrice: 100, accountId: 'bank', date: '2026-01-01' })
    await InvestmentLedgerService.buy({ target: { investmentId }, amount: 0, units: 10, unitPrice: 200, accountId: 'bank', date: '2026-02-01' })
    let inv = (await db.investments.get(investmentId))!
    let s = InvestmentLedgerService.stats(inv, await db.transactions.toArray(), '2026-03-01')
    expect(s).toMatchObject({ units: 20, avgCost: 150, costBasis: 3_000 })
    await InvestmentLedgerService.updateValue(investmentId, 0, { unitPrice: 250 })
    inv = (await db.investments.get(investmentId))!
    expect(inv.currentValue).toBe(5_000)
    // Sell 5 units for 1,250: cost released 5 x 150 = 750, profit 500
    await InvestmentLedgerService.sell({ investmentId, amountReceived: 1_250, fraction: 0, units: 5, accountId: 'bank', date: '2026-03-01' })
    inv = (await db.investments.get(investmentId))!
    s = InvestmentLedgerService.stats(inv, await db.transactions.toArray(), '2026-03-01')
    expect(s).toMatchObject({ units: 15, costBasis: 2_250, realisedGain: 500, avgCost: 150 })
    expect(inv.currentPrice).toBe(250)
  })

  it('an FD value grows by the rate and stops at maturity', async () => {
    const { investmentId } = await InvestmentLedgerService.buy({
      target: { newHolding: { name: 'SBI FD', type: 'fd', interestRate: 7, maturityDate: '2027-01-01' } },
      amount: 100_000, accountId: 'bank', date: '2026-01-01',
    })
    const inv = (await db.investments.get(investmentId))!
    expect(inv.compounding).toBe('quarterly')
    const tx = await db.transactions.toArray()
    const mid = InvestmentLedgerService.stats(inv, tx, '2026-07-01')
    expect(mid.currentValue).toBeGreaterThan(103_000)
    const after = InvestmentLedgerService.stats(inv, tx, '2028-01-01')
    expect(after.currentValue).toBeCloseTo(107_185.9, 0)
    expect(after.matured).toBe(true)
    expect(after.maturityValue).toBeCloseTo(107_185.9, 0)
  })

  it('shows a due SIP until this month is recorded', async () => {
    const { investmentId } = await InvestmentLedgerService.buy({ target: { newHolding: { name: 'SIP' } }, amount: 5_000, accountId: 'bank', date: '2026-01-05' })
    await InvestmentLedgerService.updateDetails(investmentId, { sip: { amount: 5_000, day: 5, accountId: 'bank', active: true } })
    const inv = (await db.investments.get(investmentId))!
    expect(InvestmentLedgerService.sipDue(inv, await db.transactions.toArray(), '2026-01-20')).toBe(false)
    expect(InvestmentLedgerService.sipDue(inv, await db.transactions.toArray(), '2026-02-04')).toBe(false)
    expect(InvestmentLedgerService.sipDue(inv, await db.transactions.toArray(), '2026-02-06')).toBe(true)
  })
})
