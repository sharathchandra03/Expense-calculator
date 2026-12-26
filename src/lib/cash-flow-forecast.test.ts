import { describe, expect, it } from 'vitest'
import { addDays, buildForecast, collectForecastEvents } from './cash-flow-forecast'
import type { Bill, PlannedPayment, Subscription } from '@/db/schema'

const plan = (over: Partial<PlannedPayment>): PlannedPayment => ({
  id: 'p', type: 'expense', category: 'Rent', amount: 100, accountId: 'a', date: '2026-03-10', description: 'Rent',
  frequency: 'one-time', status: 'planned', createdAt: '2026-01-01T00:00:00Z', ...over,
} as PlannedPayment)
const bill = (over: Partial<Bill>): Bill => ({ id: 'b', title: 'Power', amount: 50, dueDate: '2026-03-05', category: 'Utilities', isPaid: false, isRecurring: false, ...over })
const sub = (over: Partial<Subscription>): Subscription => ({ id: 's', name: 'Netflix', amount: 20, cycle: 'monthly', category: 'Fun', nextBilling: '2026-03-03', startDate: '2025-01-01', isActive: true, ...over })
const none = { plannedPayments: [], bills: [], subscriptions: [] }

describe('addDays', () => {
  it('crosses month and leap-year boundaries', () => {
    expect(addDays('2026-02-27', 3)).toBe('2026-03-02')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
  })
})

describe('collectForecastEvents', () => {
  it('expands recurring plans and subscriptions inside the window', () => {
    const ev = collectForecastEvents({
      plannedPayments: [plan({ frequency: 'recurring', recurrenceRule: 'weekly', date: '2026-03-02', amount: 10 })],
      bills: [], subscriptions: [sub({ nextBilling: '2026-03-03' })],
    }, '2026-03-01', '2026-03-31')
    expect(ev.filter(e => e.source === 'planned')).toHaveLength(5)
    expect(ev.filter(e => e.source === 'subscription').map(e => e.date)).toEqual(['2026-03-03'])
  })
  it('counts overdue items once, today, and ignores paid, cancelled and inactive ones', () => {
    const ev = collectForecastEvents({
      plannedPayments: [plan({ date: '2026-02-01' }), plan({ id: 'c', status: 'cancelled' })],
      bills: [bill({ dueDate: '2026-02-20' }), bill({ id: 'paid', isPaid: true })],
      subscriptions: [sub({ isActive: false })],
    }, '2026-03-01', '2026-03-31')
    expect(ev.map(e => [e.source, e.date])).toEqual([['planned', '2026-03-01'], ['bill', '2026-03-01']])
  })
  it('skips items past the horizon and income is positive', () => {
    const ev = collectForecastEvents({
      plannedPayments: [plan({ type: 'income', amount: 500, date: '2026-03-02' }), plan({ id: 'late', date: '2026-05-01' })],
      bills: [], subscriptions: [],
    }, '2026-03-01', '2026-03-31')
    expect(ev).toHaveLength(1)
    expect(ev[0].amount).toBe(500)
  })
})

describe('buildForecast', () => {
  it('tracks the balance day by day and finds the first shortfall', () => {
    const f = buildForecast(100, [
      { date: '2026-03-03', amount: -60, label: 'a', source: 'bill' },
      { date: '2026-03-05', amount: -70, label: 'b', source: 'bill' },
      { date: '2026-03-09', amount: 200, label: 'pay', source: 'planned' },
    ], '2026-03-01', 10)
    expect(f.days).toHaveLength(10)
    expect(f.firstShortfall).toEqual({ date: '2026-03-05', balance: -30 })
    expect(f.lowest).toEqual({ date: '2026-03-05', balance: -30 })
    expect(f.endBalance).toBe(170)
    expect(f.totalIn).toBe(200)
    expect(f.totalOut).toBe(130)
  })
  it('reports no shortfall when money covers everything', () => {
    const f = buildForecast(1000, [{ date: '2026-03-02', amount: -10, label: 'x', source: 'bill' }], '2026-03-01', 30)
    expect(f.firstShortfall).toBeNull()
    expect(f.lowest.balance).toBe(990)
  })
  it('works with no events', () => {
    const f = buildForecast(0, collectForecastEvents(none, '2026-03-01', '2026-03-30'), '2026-03-01', 30)
    expect(f.endBalance).toBe(0)
    expect(f.firstShortfall).toBeNull()
  })
})
