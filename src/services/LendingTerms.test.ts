import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
vi.stubGlobal('window', {})
const { db } = await import('@/db/schema')
const { LendingService } = await import('./LendingService')
const { summarizeCashFlow, moneyFlow } = await import('./LedgerAccountingService')

const at = (d: string) => new Date(`${d}T00:00:00`)
const bank = async () => (await db.accounts.get('bank'))!.balance

async function lend(opts: { rate: number; period: 'month' | 'year'; amount?: number; start?: string; type?: 'simple' | 'compound' }) {
  const amount = opts.amount ?? 10_000
  await db.lending.add({
    id: 'r', contactName: 'Ravi', type: 'lent', amount, status: 'active', createdAt: '2026-01-01T00:00:00.000Z', history: [],
    interestType: opts.type ?? 'simple', interestRate: opts.rate, ratePeriod: opts.period, startDate: opts.start ?? '2026-01-01',
  })
  await db.transaction('rw', LendingService.TABLES, async () => {
    await LendingService.record({ recordId: 'r', kind: 'lent', contact: 'Ravi', event: 'initial', amount, date: opts.start ?? '2026-01-01', accountId: 'bank' })
  })
}
const pay = (amount: number, date: string, split?: { principal: number; interest: number }, event: 'repayment' | 'settlement' = 'repayment') =>
  db.transaction('rw', LendingService.TABLES, async () =>
    await LendingService.record({ recordId: 'r', kind: 'lent', contact: 'Ravi', event, amount, date, split, accountId: 'bank' }))
const rec = async () => (await db.lending.get('r'))!

beforeEach(async () => {
  await Promise.all([db.lending.clear(), db.transactions.clear(), db.accounts.clear(), db.systemLogs.clear(), db.debts.clear(), db.assets.clear()])
  await db.accounts.add({ id: 'bank', name: 'Bank', type: 'bank', balance: 100_000, openingBalance: 100_000 })
})

describe('lending terms and payment splits', () => {
  it('a rate per month is 12x per year', async () => {
    await lend({ rate: 2, period: 'month' })
    // 2%/month = 24%/yr simple: 365 days on 10,000 = 2,400
    expect(LendingService.accruedInterest(await rec(), at('2027-01-01'))).toBeCloseTo(2_400, 0)
    expect(LendingService.rateLabel(await rec())).toContain('2% a month (24% a year)')
  })

  it('a payment pays interest due first, then principal', async () => {
    await lend({ rate: 12, period: 'year', amount: 36_500 })
    // 30 days at 12% on 36,500 = 360 interest
    await pay(1_000, '2026-01-31')
    const r = await rec()
    expect(r.amount).toBeCloseTo(36_500 - 640, 2)
    const entry = r.history!.at(-1)!
    expect(entry).toMatchObject({ interestPart: 360, principalPart: 640 })
    expect(LendingService.summarize(r)).toMatchObject({ interestPaid: 360, repaid: 640 })
    expect(LendingService.accruedInterest(r, at('2026-01-31'))).toBe(0)
  })

  it('an interest-only payment keeps the principal and counts as income', async () => {
    await lend({ rate: 2, period: 'month' })
    await pay(200, '2026-02-01', { principal: 0, interest: 200 })
    const r = await rec()
    expect(r.amount).toBe(10_000)
    expect(r.status).toBe('active')
    const rows = await db.transactions.toArray()
    expect(summarizeCashFlow(rows).income).toBe(200)
    expect(moneyFlow(rows).in.repaidToYou).toBe(0)
    expect(await bank()).toBe(100_000 - 10_000 + 200)
  })

  it('a custom split is saved exactly as chosen', async () => {
    await lend({ rate: 2, period: 'month' })
    await pay(1_000, '2026-02-01', { principal: 700, interest: 300 })
    const r = await rec()
    expect(r.amount).toBe(9_300)
    expect(r.history!.at(-1)).toMatchObject({ principalPart: 700, interestPart: 300 })
    await expect(pay(1_000, '2026-02-02', { principal: 600, interest: 300 })).rejects.toThrow()
  })

  it('a rate change applies from its date only', async () => {
    await lend({ rate: 12, period: 'year', amount: 36_500 })
    await db.transaction('rw', LendingService.TABLES, async () => {
      await LendingService.changeTerms('r', { interestRate: 24, ratePeriod: 'year', interestType: 'simple' }, '2026-01-31')
    })
    // 30 days at 12% (360) + 30 days at 24% (720)
    expect(LendingService.accruedInterest(await rec(), at('2026-03-02'))).toBeCloseTo(1_080, 0)
  })

  it('removing a payment with interest restores principal and balance correctly', async () => {
    await lend({ rate: 12, period: 'year', amount: 36_500 })
    const e = await pay(1_000, '2026-01-31')
    await db.transaction('rw', LendingService.TABLES, async () => { await LendingService.removeEntry('r', e.id) })
    const r = await rec()
    expect(r.amount).toBe(36_500)
    expect(await bank()).toBe(100_000 - 36_500)
  })

  it('settling for less forgives the rest without moving extra money', async () => {
    await lend({ rate: 0, period: 'month', type: 'simple' })
    await db.lending.update('r', { interestType: 'none' })
    await pay(8_000, '2026-03-01', { principal: 8_000, interest: 0 }, 'settlement')
    const r = await rec()
    expect(r.status).toBe('paid')
    expect(LendingService.summarize(r)).toMatchObject({ repaid: 8_000, writtenOff: 2_000 })
    expect(await bank()).toBe(98_000)
  })
})
