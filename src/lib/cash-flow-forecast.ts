/**
 * Cash-flow forecast: projects the money you hold (cash, bank, wallet) day by
 * day from planned payments, unpaid bills and personal subscriptions, and finds
 * the first day it would go below zero.
 *
 * Pure and date-key based (YYYY-MM-DD) so it is timezone-safe and testable.
 */
import { advancePlannedDate, parseDateKey } from '@/lib/planned-payment-schedule'
import type { Bill, PlannedPayment, Subscription } from '@/db/schema'

export interface ForecastEvent {
  date: string
  /** Positive = money in, negative = money out. */
  amount: number
  label: string
  source: 'planned' | 'bill' | 'subscription'
}

export interface ForecastDay {
  date: string
  balance: number
  events: ForecastEvent[]
}

export interface Forecast {
  from: string
  to: string
  startBalance: number
  days: ForecastDay[]
  endBalance: number
  lowest: { date: string; balance: number }
  /** First day the balance is below zero, or null. */
  firstShortfall: { date: string; balance: number } | null
  totalIn: number
  totalOut: number
}

const MAX_OCCURRENCES = 400
const round2 = (n: number) => Math.round(n * 100) / 100

export function addDays(dateKey: string, days: number): string {
  const p = parseDateKey(dateKey)
  if (!p) throw new Error('Invalid date')
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + days))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}

/** Dates of a recurring item inside [from, to]. Dates before `from` land on `from`. */
function occurrences(start: string, rule: 'weekly' | 'monthly' | 'yearly' | null, anchor: string, from: string, to: string): string[] {
  if (!parseDateKey(start)) return []
  const out: string[] = []
  let current = start
  let guard = 0
  // Overdue items are still owed: count them once, today.
  if (current < from) {
    if (!rule) return [from]
    while (current < from && guard++ < MAX_OCCURRENCES) current = advancePlannedDate(current, rule, anchor)
    out.push(from)
    if (current === from) current = advancePlannedDate(current, rule, anchor)
  }
  while (current <= to && out.length < MAX_OCCURRENCES) {
    if (current >= from) out.push(current)
    if (!rule) break
    current = advancePlannedDate(current, rule, anchor)
  }
  return out
}

export function collectForecastEvents(
  input: { plannedPayments: readonly PlannedPayment[]; bills: readonly Bill[]; subscriptions: readonly Subscription[] },
  from: string,
  to: string,
): ForecastEvent[] {
  const events: ForecastEvent[] = []

  for (const plan of input.plannedPayments) {
    if (plan.status !== 'planned' || !(plan.amount > 0)) continue
    const rule = plan.frequency === 'recurring' ? (plan.recurrenceRule ?? null) : null
    for (const date of occurrences(plan.date, rule, plan.recurrenceAnchorDate ?? plan.date, from, to)) {
      events.push({
        date, source: 'planned',
        amount: plan.type === 'income' ? plan.amount : -plan.amount,
        label: plan.description || plan.category,
      })
    }
  }

  // An unpaid bill is one occurrence; paying a recurring bill creates the next one.
  for (const bill of input.bills) {
    if (bill.isPaid || !(bill.amount > 0) || !parseDateKey(bill.dueDate)) continue
    if (bill.dueDate > to) continue
    events.push({ date: bill.dueDate < from ? from : bill.dueDate, source: 'bill', amount: -bill.amount, label: bill.title })
  }

  for (const sub of input.subscriptions) {
    if (!sub.isActive || !(sub.amount > 0) || !sub.nextBilling) continue
    const rule = sub.cycle
    for (const date of occurrences(sub.nextBilling.slice(0, 10), rule, sub.nextBilling.slice(0, 10), from, to)) {
      events.push({ date, source: 'subscription', amount: -sub.amount, label: sub.name })
    }
  }

  return events.sort((a, b) => a.date.localeCompare(b.date))
}

export function buildForecast(startBalance: number, events: readonly ForecastEvent[], from: string, days: number): Forecast {
  const horizon = Math.max(1, Math.min(366, Math.floor(days)))
  const to = addDays(from, horizon - 1)
  const byDate = new Map<string, ForecastEvent[]>()
  for (const e of events) {
    if (e.date < from || e.date > to) continue
    const list = byDate.get(e.date) ?? []
    list.push(e)
    byDate.set(e.date, list)
  }
  const out: ForecastDay[] = []
  let balance = round2(startBalance)
  let totalIn = 0
  let totalOut = 0
  let lowest = { date: from, balance }
  let firstShortfall: Forecast['firstShortfall'] = null
  for (let i = 0; i < horizon; i++) {
    const date = addDays(from, i)
    const todays = byDate.get(date) ?? []
    for (const e of todays) {
      balance = round2(balance + e.amount)
      if (e.amount > 0) totalIn = round2(totalIn + e.amount)
      else totalOut = round2(totalOut - e.amount)
    }
    out.push({ date, balance, events: todays })
    if (balance < lowest.balance) lowest = { date, balance }
    if (!firstShortfall && balance < 0) firstShortfall = { date, balance }
  }
  return { from, to, startBalance: round2(startBalance), days: out, endBalance: balance, lowest, firstShortfall, totalIn, totalOut }
}
