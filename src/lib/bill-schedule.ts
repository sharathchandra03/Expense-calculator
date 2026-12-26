/**
 * Pure bill rules shared by the Bills screen, Home, More, Health and alerts,
 * so every screen agrees on what is overdue, due and paid.
 * Dates are YYYY-MM-DD strings compared in UTC, so time zones never shift a day.
 */
import type { Bill, BillPayment } from '@/db/schema'
import { advancePlannedDate, isValidDateKey } from '@/lib/planned-payment-schedule'

export type BillRepeat = 'none' | 'monthly' | 'yearly'
export type BillStateKind = 'paid' | 'overdue' | 'today' | 'soon' | 'later'

/** Days within which an unpaid bill counts as "due soon". */
export const BILL_SOON_DAYS = 7

const DAY = 86_400_000
const utc = (key: string) => Date.parse(`${key.slice(0, 10)}T00:00:00Z`)

export function daysBetween(from: string, to: string): number {
  return Math.round((utc(to) - utc(from)) / DAY)
}

export function billRepeat(bill: Pick<Bill, 'isRecurring' | 'recurrenceRule'>): BillRepeat {
  return bill.isRecurring ? (bill.recurrenceRule ?? 'monthly') : 'none'
}

export interface BillState {
  kind: BillStateKind
  /** Days until due (negative = overdue). */
  days: number
}

export function billState(bill: Pick<Bill, 'isPaid' | 'dueDate'>, today: string): BillState {
  const days = isValidDateKey(bill.dueDate) ? daysBetween(today, bill.dueDate) : 0
  if (bill.isPaid) return { kind: 'paid', days }
  if (days < 0) return { kind: 'overdue', days }
  if (days === 0) return { kind: 'today', days }
  if (days <= BILL_SOON_DAYS) return { kind: 'soon', days }
  return { kind: 'later', days }
}

export function billStateLabel(state: BillState): string {
  switch (state.kind) {
    case 'paid': return 'Paid'
    case 'overdue': return state.days === -1 ? 'Overdue by 1 day' : `Overdue by ${-state.days} days`
    case 'today': return 'Due today'
    case 'soon': return state.days === 1 ? 'Due tomorrow' : `Due in ${state.days} days`
    default: return `Due in ${state.days} days`
  }
}

/** Next due date after paying the current one, using the original anchor. */
export function nextDueDate(bill: Pick<Bill, 'dueDate' | 'anchorDate' | 'isRecurring' | 'recurrenceRule'>): string | null {
  const repeat = billRepeat(bill)
  if (repeat === 'none') return null
  return advancePlannedDate(bill.dueDate, repeat, bill.anchorDate ?? bill.dueDate)
}

/** Every payment of a bill, including a legacy one-time payment stored before history existed. */
export function billPayments(bill: Bill): BillPayment[] {
  const list = [...(bill.payments ?? [])]
  if (bill.paymentTransactionId && !list.some(p => p.transactionId === bill.paymentTransactionId)) {
    list.push({
      transactionId: bill.paymentTransactionId,
      dueDate: bill.dueDate,
      amount: bill.amount,
      accountId: bill.accountId ?? '',
      paidOn: (bill.paidAt ?? '').slice(0, 10) || bill.dueDate,
      paidAt: bill.paidAt ?? '',
    })
  }
  return list.sort((a, b) => (a.paidAt || a.paidOn).localeCompare(b.paidAt || b.paidOn))
}

export interface BillTotals {
  unpaidCount: number
  unpaidAmount: number
  overdueCount: number
  overdueAmount: number
  /** Unpaid and due on or before the last day of this month (overdue included). */
  dueThisMonthAmount: number
  dueThisMonthCount: number
  /** Money paid towards bills this calendar month. */
  paidThisMonth: number
  nextDue: { bill: Bill; state: BillState } | null
}

export function billTotals(bills: readonly Bill[], today: string): BillTotals {
  const monthEnd = (() => {
    const [y, m] = today.split('-').map(Number)
    const d = new Date(Date.UTC(y, m, 0))
    return d.toISOString().slice(0, 10)
  })()
  const month = today.slice(0, 7)
  const t: BillTotals = {
    unpaidCount: 0, unpaidAmount: 0, overdueCount: 0, overdueAmount: 0,
    dueThisMonthAmount: 0, dueThisMonthCount: 0, paidThisMonth: 0, nextDue: null,
  }
  for (const bill of bills) {
    for (const p of billPayments(bill)) if (p.paidOn.slice(0, 7) === month) t.paidThisMonth += p.amount
    if (bill.isPaid) continue
    const state = billState(bill, today)
    t.unpaidCount++
    t.unpaidAmount += bill.amount
    if (state.kind === 'overdue') { t.overdueCount++; t.overdueAmount += bill.amount }
    if (bill.dueDate <= monthEnd) { t.dueThisMonthCount++; t.dueThisMonthAmount += bill.amount }
    if (!t.nextDue || bill.dueDate < t.nextDue.bill.dueDate) t.nextDue = { bill, state }
  }
  const r = (n: number) => Math.round(n * 100) / 100
  t.unpaidAmount = r(t.unpaidAmount); t.overdueAmount = r(t.overdueAmount)
  t.dueThisMonthAmount = r(t.dueThisMonthAmount); t.paidThisMonth = r(t.paidThisMonth)
  return t
}

/** Share of recorded payments made on or before their due date (null when none). */
export function onTimeRate(bills: readonly Bill[]): number | null {
  const all = bills.flatMap(billPayments)
  if (!all.length) return null
  return all.filter(p => p.paidOn <= p.dueDate).length / all.length
}
