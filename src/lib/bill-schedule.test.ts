import { describe, expect, it } from 'vitest'
import type { Bill } from '@/db/schema'
import { billState, billStateLabel, billTotals, nextDueDate, onTimeRate, billPayments } from './bill-schedule'

const bill = (over: Partial<Bill> = {}): Bill => ({
  id: 'b', title: 'Power', amount: 100, dueDate: '2026-03-10', category: 'Utilities', isPaid: false, isRecurring: false, ...over,
})

describe('billState', () => {
  it('classifies overdue, today, soon, later and paid', () => {
    expect(billState(bill({ dueDate: '2026-03-08' }), '2026-03-10')).toEqual({ kind: 'overdue', days: -2 })
    expect(billState(bill(), '2026-03-10').kind).toBe('today')
    expect(billState(bill({ dueDate: '2026-03-17' }), '2026-03-10').kind).toBe('soon')
    expect(billState(bill({ dueDate: '2026-03-18' }), '2026-03-10').kind).toBe('later')
    expect(billState(bill({ isPaid: true, dueDate: '2026-01-01' }), '2026-03-10').kind).toBe('paid')
  })
  it('labels days correctly', () => {
    expect(billStateLabel({ kind: 'overdue', days: -1 })).toBe('Overdue by 1 day')
    expect(billStateLabel({ kind: 'soon', days: 1 })).toBe('Due tomorrow')
  })
  it('counts across month ends without time-zone drift', () => {
    expect(billState(bill({ dueDate: '2026-03-01' }), '2026-02-28').days).toBe(1)
  })
})

describe('nextDueDate', () => {
  it('keeps month-end anchors', () => {
    expect(nextDueDate(bill({ isRecurring: true, recurrenceRule: 'monthly', dueDate: '2026-02-28', anchorDate: '2026-01-31' }))).toBe('2026-03-31')
    expect(nextDueDate(bill({ isRecurring: true, recurrenceRule: 'yearly', dueDate: '2026-03-10' }))).toBe('2027-03-10')
    expect(nextDueDate(bill())).toBeNull()
  })
})

describe('billTotals', () => {
  it('sums unpaid, overdue, this month and paid this month', () => {
    const t = billTotals([
      bill({ id: '1', dueDate: '2026-03-05', amount: 50 }),
      bill({ id: '2', dueDate: '2026-03-25', amount: 70 }),
      bill({ id: '3', dueDate: '2026-04-02', amount: 30 }),
      bill({ id: '4', isPaid: true, amount: 999, payments: [{ transactionId: 't', dueDate: '2026-03-01', amount: 999, accountId: 'a', paidOn: '2026-03-01', paidAt: '2026-03-01T00:00:00Z' }] }),
    ], '2026-03-10')
    expect(t).toMatchObject({ unpaidCount: 3, unpaidAmount: 150, overdueCount: 1, overdueAmount: 50, dueThisMonthCount: 2, dueThisMonthAmount: 120, paidThisMonth: 999 })
    expect(t.nextDue?.bill.id).toBe('1')
  })
})

describe('payments history', () => {
  it('includes a legacy one-time payment and rates on-time payments', () => {
    const legacy = bill({ isPaid: true, paymentTransactionId: 'old', paidAt: '2026-03-12T10:00:00Z' })
    expect(billPayments(legacy)).toHaveLength(1)
    expect(onTimeRate([legacy])).toBe(0)
    expect(onTimeRate([bill()])).toBeNull()
  })
})
