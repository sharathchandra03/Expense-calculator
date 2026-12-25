/**
 * DebtPlanService
 *
 * The planning layer of the Debt Planner, connected to the rest of the app:
 *
 *  - Credit cards: what you owe on a card account (limit minus available
 *    credit) is a real debt. It appears in the plan as a virtual entry that
 *    mirrors the account, so it is never counted twice, and paying it creates
 *    the same card-payment transfer as the Accounts screen.
 *  - Cash flow: the extra you can afford each month is estimated from your own
 *    recent income and spending.
 *  - Planned Payments: a monthly reminder can be created for any debt.
 */
import { db, type Account, type DebtRecord, type Transaction } from '@/db/schema'
import { cardOutstanding } from '@/services/AccountBalanceService'
import { DebtService, type DebtStrategy } from '@/services/DebtService'
import { summarizeCashFlow } from '@/services/LedgerAccountingService'
import { PlannedPaymentService } from '@/services/PlannedPaymentService'
import { TransferService } from '@/services/TransferService'
import { localDateKey } from '@/lib/planned-payment-schedule'

const MAX_MONTHS = 600
const round2 = (n: number) => Math.round(n * 100) / 100

/** Typical Indian credit-card APR, used until the user enters their own. */
export const DEFAULT_CARD_APR = 36

export type PlannerDebt = DebtRecord & {
  source: 'debt' | 'card'
  /** For cards: the account that owns this liability. */
  cardAccountId?: string
  /** True when the rate or minimum is an estimate the user has not confirmed. */
  estimated?: boolean
}

export const isCardDebt = (d: { id: string }) => d.id.startsWith('card:')

/** Standalone debts plus every card that currently has a balance due. */
export function plannerDebts(debts: DebtRecord[], accounts: Account[]): PlannerDebt[] {
  const own: PlannerDebt[] = debts.map(d => ({ ...d, source: 'debt' as const }))
  const cards: PlannerDebt[] = accounts
    .filter(a => a.type === 'card' && cardOutstanding(a) > 0)
    .map(a => {
      const due = round2(cardOutstanding(a))
      return {
        id: `card:${a.id}`,
        name: a.name,
        kind: 'credit_card' as const,
        balance: due,
        originalBalance: due,
        interestRate: a.apr ?? DEFAULT_CARD_APR,
        // Statement minimums are usually ~5% of the amount due.
        minimumPayment: Math.min(due, Math.max(round2(due * 0.05), 100)),
        dueDay: a.paymentDueDay,
        createdAt: new Date(0).toISOString(),
        status: 'active' as const,
        payments: [],
        source: 'card' as const,
        cardAccountId: a.id,
        estimated: a.apr === undefined,
      }
    })
  return [...own, ...cards]
}

export interface PlanRun {
  months: number
  totalInterest: number
  finished: boolean
  /** Total remaining balance at the end of each month, starting at month 0. */
  series: number[]
  payoffMonth: Record<string, number>
}

/**
 * Month-by-month payoff. With `rollover` the whole monthly budget (all minimums
 * plus extra) keeps going to the priority debt as others clear, which is what
 * makes avalanche/snowball work. Without it each debt only gets its own minimum.
 */
export function runPlan(debts: DebtRecord[], extra: number, strategy: DebtStrategy, rollover = true): PlanRun {
  const live = DebtService.orderDebts(debts.filter(d => d.balance > 0), strategy)
    .map(d => ({ id: d.id, rate: d.interestRate, min: d.minimumPayment, bal: d.balance }))
  const budget = live.reduce((s, d) => s + d.min, 0) + Math.max(0, extra)
  const series = [round2(live.reduce((s, d) => s + d.bal, 0))]
  const payoffMonth: Record<string, number> = {}
  let interestTotal = 0
  let months = 0

  while (live.some(d => d.bal > 0.004) && months < MAX_MONTHS) {
    months += 1
    for (const d of live) {
      if (d.bal <= 0) continue
      const interest = d.bal * (d.rate / 100 / 12)
      d.bal += interest
      interestTotal += interest
    }
    let available = rollover ? budget : 0
    for (const d of live) {
      if (d.bal <= 0) continue
      const pay = Math.min(d.min, d.bal, rollover ? available : d.min)
      d.bal -= pay
      if (rollover) available -= pay
    }
    if (rollover) {
      for (const d of live) {
        if (d.bal <= 0 || available <= 0) continue
        const pay = Math.min(d.bal, available)
        d.bal -= pay
        available -= pay
      }
    }
    for (const d of live) {
      if (d.bal < 0.005 && d.bal !== 0) d.bal = 0
      if (d.bal === 0) payoffMonth[d.id] ??= months
    }
    series.push(round2(live.reduce((s, d) => s + d.bal, 0)))
  }
  const finished = !live.some(d => d.bal > 0.004)
  return { months, totalInterest: round2(interestTotal), finished, series, payoffMonth }
}

export interface PlanComparison {
  plan: PlanRun
  minimumOnly: PlanRun
  /** Interest saved versus paying only minimums (null when minimums never clear the debt). */
  interestSaved: number | null
  monthsSaved: number | null
}

export function comparePlan(debts: DebtRecord[], extra: number, strategy: DebtStrategy): PlanComparison {
  const plan = runPlan(debts, extra, strategy, true)
  const minimumOnly = runPlan(debts, 0, strategy, false)
  return {
    plan,
    minimumOnly,
    interestSaved: plan.finished && minimumOnly.finished ? round2(minimumOnly.totalInterest - plan.totalInterest) : null,
    monthsSaved: plan.finished && minimumOnly.finished ? minimumOnly.months - plan.months : null,
  }
}

/**
 * Average money left over per month, from the user's own last complete months
 * (earned income minus real spending; transfers, lending and savings excluded).
 */
export function monthlySurplus(transactions: Transaction[], now = new Date()): { amount: number; months: number } {
  const monthsBack = 3
  const perMonth: number[] = []
  for (let i = 1; i <= monthsBack; i += 1) {
    const start = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const key = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`
    const inMonth = transactions.filter(t => t.date.startsWith(key))
    if (inMonth.length === 0) continue
    const flow = summarizeCashFlow(inMonth)
    if (flow.income > 0) perMonth.push(flow.net)
  }
  if (perMonth.length === 0) return { amount: 0, months: 0 }
  const avg = perMonth.reduce((s, v) => s + v, 0) / perMonth.length
  return { amount: Math.max(0, Math.round(avg)), months: perMonth.length }
}

/** Days until the next due day (0 = today). Null when there is no due day. */
export function daysToDue(dueDay: number | undefined, now = new Date()): number | null {
  if (!dueDay) return null
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const lastDay = (y: number, m: number) => new Date(y, m + 1, 0).getDate()
  let target = new Date(today.getFullYear(), today.getMonth(), Math.min(dueDay, lastDay(today.getFullYear(), today.getMonth())))
  if (target < today) target = new Date(today.getFullYear(), today.getMonth() + 1, Math.min(dueDay, lastDay(today.getFullYear(), today.getMonth() + 1)))
  return Math.round((target.getTime() - today.getTime()) / 86_400_000)
}

export class DebtPlanError extends Error {}

export class DebtPlanService {
  /** Pay a card from another account: same linked transfer as the Accounts screen. */
  static async payCard(cardAccountId: string, fromAccountId: string, amount: number): Promise<void> {
    await TransferService.create({
      fromAccountId, toAccountId: cardAccountId, amount,
      description: 'Credit card bill payment',
    })
  }

  static async setCardApr(cardAccountId: string, apr: number): Promise<void> {
    if (!(apr >= 0 && apr <= 100)) throw new DebtPlanError('Enter a rate between 0 and 100.')
    await db.accounts.update(cardAccountId, { apr })
  }

  /** Create (once) a monthly reminder in Planned Payments. It never moves money by itself. */
  static async enableReminder(debt: DebtRecord, fallbackAccountId?: string, mode: 'remind' | 'auto' = 'remind', startDate?: string): Promise<string> {
    if (debt.reminderPlanId && await db.plannedPayments.get(debt.reminderPlanId)) return debt.reminderPlanId
    const auto = mode === 'auto'
    if (auto && !debt.accountId) throw new DebtPlanError('Choose the account to pay from so auto-pay knows where to deduct.')
    const accountId = debt.accountId || fallbackAccountId
    if (!accountId) throw new DebtPlanError('Add an account to this debt first so the reminder has somewhere to point.')
    if (!debt.dueDay) throw new DebtPlanError('Set the due day first.')
    const now = new Date()
    const day = Math.min(debt.dueDay, new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate())
    let date = new Date(now.getFullYear(), now.getMonth(), day)
    if (date < new Date(now.getFullYear(), now.getMonth(), now.getDate())) {
      date = new Date(now.getFullYear(), now.getMonth() + 1, Math.min(debt.dueDay, new Date(now.getFullYear(), now.getMonth() + 2, 0).getDate()))
    }
    const id = await PlannedPaymentService.create({
      type: 'expense',
      amount: debt.minimumPayment,
      category: 'Debt Payment',
      accountId,
      // A date the user picked wins; otherwise the next occurrence of the due day.
      date: startDate && startDate >= localDateKey() ? startDate : localDateKey(date),
      description: auto ? `${debt.name} auto-pay` : `${debt.name} payment due`,
      frequency: 'recurring',
      recurrenceRule: 'monthly',
      tags: ['debt'],
      // Reminder: you log the payment yourself. Auto-pay: deducted on the due
      // day and applied to the debt (interest first), so nothing is typed in.
      autoExecute: auto,
      debtId: auto ? debt.id : undefined,
    })
    await db.debts.update(debt.id, { reminderPlanId: id })
    return id
  }

  static async disableReminder(debt: DebtRecord): Promise<void> {
    if (debt.reminderPlanId) await db.plannedPayments.delete(debt.reminderPlanId)
    await db.debts.update(debt.id, { reminderPlanId: undefined })
  }
}
