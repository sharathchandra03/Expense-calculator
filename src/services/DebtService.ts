/**
 * DebtService
 *
 * Business logic for the Debt Payoff Planner. Two responsibilities:
 *
 *  1. SIMULATION — avalanche / snowball payoff projection. Previously this was
 *     copy-pasted twice inside the component; it now lives here once and both
 *     the active plan and the comparison call the same function.
 *
 *  2. REAL MONEY — logging a debt payment actually: reduces the debt balance,
 *     splits the payment into interest + principal, debits the linked account
 *     via MoneyMovementService (creating a ledger transaction), records the
 *     payment on the debt, and marks the debt paid when it hits zero. It also
 *     keeps an imported Lending ('borrowed') record in sync.
 *
 * This is what turns the planner from a disconnected calculator into a tool
 * wired to the user's actual balances.
 */

import { db, DebtRecord, DebtPayment, generateUUID, type LendingEntry } from '@/db/schema'
import { MoneyMovementService } from '@/services/MoneyMovementService'
import { formatCurrency } from '@/lib/utils'
import { localDateKey } from '@/lib/planned-payment-schedule'
import { LendingService } from '@/services/LendingService'
import { isConsumption } from '@/services/LedgerAccountingService'
import type { Transaction } from '@/db/schema'

export type DebtStrategy = 'avalanche' | 'snowball'

export interface PayoffProjection {
  months: number
  totalInterestPaid: number
  debtFreeDate: Date
  totalDebt: number
  totalPaid: number
  monthlyPayment: number
  /** Per-debt payoff month (1-based), keyed by debt id. */
  payoffOrder: Array<{ id: string; name: string; payoffMonth: number }>
}

export interface StrategyComparison {
  otherStrategy: DebtStrategy
  otherMonths: number
  otherInterest: number
  interestSaved: number
  monthsSaved: number
  currentIsBetter: boolean
}

const MAX_MONTHS = 600
const round2 = (value: number) => Math.round(value * 100) / 100

export class DebtService {
  /** Sort debts according to the chosen strategy. */
  static orderDebts(debts: DebtRecord[], strategy: DebtStrategy): DebtRecord[] {
    return [...debts].sort((a, b) => {
      if (strategy === 'snowball') return a.balance - b.balance
      return b.interestRate - a.interestRate
    })
  }

  /**
   * Simulate paying off every debt using `strategy` with `extra` applied to the
   * current priority debt each month (classic debt-snowball/avalanche cascade).
   */
  static simulate(debts: DebtRecord[], extra: number, strategy: DebtStrategy): PayoffProjection | null {
    const valid = debts.filter(debt => debt.balance > 0 && debt.minimumPayment > 0)
    if (valid.length === 0) return null

    const sorted = this.orderDebts(valid, strategy)
    const remaining = sorted.map(debt => ({
      id: debt.id,
      name: debt.name,
      interestRate: debt.interestRate,
      minimumPayment: debt.minimumPayment,
      currentBalance: debt.balance,
    }))
    const payoffMonth: Record<string, number> = {}
    const monthlyBudget = valid.reduce((sum, debt) => sum + debt.minimumPayment, 0) + Math.max(0, extra)
    let totalInterestPaid = 0
    let months = 0

    while (remaining.some(debt => debt.currentBalance > 0.004) && months < MAX_MONTHS) {
      months += 1

      // Interest accrues once for the month.
      for (const debt of remaining) {
        if (debt.currentBalance <= 0) continue
        const interest = debt.currentBalance * (debt.interestRate / 100 / 12)
        debt.currentBalance += interest
        totalInterestPaid += interest
      }

      // Keep one fixed monthly budget. Minimum payments from cleared debts roll
      // into the current priority debt instead of disappearing.
      let available = monthlyBudget
      for (const debt of remaining) {
        if (debt.currentBalance <= 0 || available <= 0) continue
        const payment = Math.min(debt.minimumPayment, debt.currentBalance, available)
        debt.currentBalance -= payment
        available -= payment
      }
      for (const debt of remaining) {
        if (debt.currentBalance <= 0 || available <= 0) continue
        const payment = Math.min(debt.currentBalance, available)
        debt.currentBalance -= payment
        available -= payment
      }

      for (const debt of remaining) {
        if (debt.currentBalance < 0.005) {
          debt.currentBalance = 0
          payoffMonth[debt.id] ??= months
        }
      }
    }

    // A projection that does not amortize within 50 years is unsafe to present
    // as a real debt-free date.
    if (remaining.some(debt => debt.currentBalance > 0.004)) return null

    const debtFreeDate = new Date()
    debtFreeDate.setMonth(debtFreeDate.getMonth() + months)
    const totalDebt = valid.reduce((sum, debt) => sum + debt.balance, 0)
    return {
      months,
      totalInterestPaid: Math.round(totalInterestPaid * 100) / 100,
      debtFreeDate,
      totalDebt,
      totalPaid: Math.round((totalDebt + totalInterestPaid) * 100) / 100,
      monthlyPayment: monthlyBudget,
      payoffOrder: sorted.map(debt => ({ id: debt.id, name: debt.name, payoffMonth: payoffMonth[debt.id] })),
    }
  }

  /** Compare the active strategy against the other one. */
  static compare(debts: DebtRecord[], extra: number, strategy: DebtStrategy): StrategyComparison | null {
    const current = this.simulate(debts, extra, strategy)
    if (!current) return null
    const other: DebtStrategy = strategy === 'snowball' ? 'avalanche' : 'snowball'
    const otherProj = this.simulate(debts, extra, other)
    if (!otherProj) return null

    return {
      otherStrategy: other,
      otherMonths: otherProj.months,
      otherInterest: otherProj.totalInterestPaid,
      interestSaved: Math.round(Math.abs(otherProj.totalInterestPaid - current.totalInterestPaid)),
      monthsSaved: Math.abs(otherProj.months - current.months),
      currentIsBetter: current.totalInterestPaid <= otherProj.totalInterestPaid,
    }
  }

  /** Interest accrued for an explicit date range, using actual days. */
  static accruedInterest(balance: number, annualRate: number, fromDate: string, toDate: string): number {
    const from = new Date(`${fromDate}T00:00:00`)
    const to = new Date(`${toDate}T00:00:00`)
    const days = Math.max(0, Math.round((to.getTime() - from.getTime()) / 86_400_000))
    return Math.max(0, balance * (annualRate / 100) * (days / 365))
  }

  /**
   * How a payment is applied: accrued interest first, the rest reduces the
   * balance. Used by both the preview and the real write so they always agree.
   */
  static paymentSplit(debt: DebtRecord, amount: number, date: string) {
    const lastPaymentDate = debt.payments?.at(-1)?.date
    const accruedFrom = debt.lastInterestAccruedAt || lastPaymentDate || debt.createdAt.slice(0, 10) || date
    const interest = round2(this.accruedInterest(debt.balance, debt.interestRate, accruedFrom, date))
    const pay = round2(Math.min(amount, debt.balance + interest))
    const interestPortion = round2(Math.min(interest, pay))
    const principalPortion = round2(Math.max(0, pay - interestPortion))
    return { pay, interest, interestPortion, principalPortion, newBalance: round2(Math.max(0, debt.balance - principalPortion)) }
  }

  /** Interest accrued in an average month (used only for planning previews). */
  static monthlyInterest(balance: number, annualRate: number): number {
    return Math.max(0, balance * (annualRate / 100 / 12))
  }

  /**
   * Log a payment against a debt. Splits into interest-first then principal,
   * reduces the balance, and — when the debt is linked to an account — moves
   * real money (ledger transaction + balance). Marks the debt paid at zero and
   * syncs a linked Lending record.
   */
  static async logPayment(
    debtId: string,
    amount: number,
    opts: { accountId?: string; date?: string; note?: string } = {}
  ): Promise<void> {
    if (amount <= 0) return

    await db.transaction(
      'rw',
      [db.debts, db.lending, db.accounts, db.assets, db.transactions, db.systemLogs, db.notifications, db.plannedPayments],
      async () => {
        const debt = await db.debts.get(debtId)
        if (!debt || debt.balance <= 0) return

        const paymentDate = opts.date || localDateKey()
        const split = this.paymentSplit(debt, amount, paymentDate)
        const { pay, interestPortion, principalPortion } = split

        const accountId = opts.accountId || debt.accountId
        let transactionId: string | undefined

        if (accountId) {
          const account = await db.accounts.get(accountId)
          if (!account) throw new Error('The payment account no longer exists. Choose another account before logging this payment.')
          const res = await MoneyMovementService.apply({
            accountId,
            type: 'expense',
            amount: pay,
            category: 'Debt Payment',
            accounting: 'debt_principal',
            sourceEntityType: 'debt',
            sourceEntityId: debt.id,
            principalAmount: principalPortion,
            interestAmount: interestPortion,
            description: `Payment on ${debt.name}`,
            logType: 'system',
            date: paymentDate,
            tags: ['debt', debt.name],
          })
          transactionId = res.transactionId
        }

        await this.recordPayment(debt, split, { date: paymentDate, accountId, transactionId, note: opts.note })
        if (!accountId) {
          // Counter-only payment still deserves a timeline entry.
          await db.systemLogs.add({
            id: generateUUID(),
            timestamp: new Date().toISOString(),
            type: 'system',
            description: `Logged ${formatCurrency(pay)} payment on ${debt.name}`,
            amount: -pay,
          })
        }

      }
    )
  }

  /**
   * Write a payment onto a debt record (balance, history, linked Lending entry,
   * paid-off notice). Money movement is done by the caller. Must run inside a
   * Dexie transaction covering debts, lending, notifications and plannedPayments.
   */
  static async recordPayment(
    debt: DebtRecord,
    split: ReturnType<typeof DebtService.paymentSplit>,
    ctx: { date: string; accountId?: string; transactionId?: string; note?: string; linkedExpense?: boolean }
  ): Promise<void> {
    const { pay, interestPortion, principalPortion, newBalance } = split
    const paymentDate = ctx.date
    const { accountId, transactionId } = ctx
    const payment: DebtPayment = {
      id: generateUUID(),
      date: paymentDate,
      amount: pay,
      principal: principalPortion,
      interest: interestPortion,
      accountId,
      transactionId,
      note: ctx.note,
      ...(ctx.linkedExpense ? { linkedExpense: true } : {}),
    }
    const nowPaid = newBalance <= 0
    await db.debts.update(debt.id, {
      balance: newBalance,
      payments: [...(debt.payments || []), payment],
      status: nowPaid ? 'paid' : 'active',
      lastInterestAccruedAt: paymentDate,
    })
    if (debt.lendingId) {
      const lending = await db.lending.get(debt.lendingId)
      if (lending) {
        const entry: LendingEntry = {
          id: payment.id,
          kind: nowPaid ? 'settlement' : 'repayment',
          date: paymentDate,
          amount: principalPortion,
          principalPart: principalPortion,
          interestPart: 0,
          balanceAfter: newBalance,
          accountId,
          transactionId,
          note: ctx.note || `Loans & Dues payment on ${debt.name}`,
          createdAt: new Date().toISOString(),
        }
        await db.lending.update(debt.lendingId, {
          amount: newBalance,
          status: nowPaid ? 'paid' : 'active',
          history: [...(lending.history || []), entry],
        })
      }
    }
    if (nowPaid) {
      // Nothing left to pay: stop any monthly reminder or auto-pay.
      if (debt.reminderPlanId) await db.plannedPayments.update(debt.reminderPlanId, { status: 'cancelled' })
      await db.notifications.add({
        id: generateUUID(),
        type: 'system',
        title: 'Debt cleared! 🎉',
        message: `You paid off "${debt.name}". One less debt to worry about.`,
        read: false,
        timestamp: new Date().toISOString(),
      })
    }
  }

  /** True while the debt exists and still has a balance. */
  static async isOpen(debtId: string): Promise<boolean> {
    const debt = await db.debts.get(debtId)
    return !!debt && debt.balance > 0
  }

  /** Regular expenses (last 4 months) that can be linked to a debt. */
  static linkableExpenses(transactions: Transaction[], sinceDays = 120): Transaction[] {
    const since = new Date()
    since.setDate(since.getDate() - sinceDays)
    const sinceKey = localDateKey(since)
    return transactions
      .filter(t => t.type === 'expense' && !t.sourceEntityType && !t.plannedPaymentId && isConsumption(t) && t.date >= sinceKey)
      .sort((a, b) => `${b.date} ${b.time ?? ''}`.localeCompare(`${a.date} ${a.time ?? ''}`))
  }

  /**
   * Turn an expense already in Transactions into a payment on a debt. No money
   * moves again. The whole amount reduces the balance; no interest to enter.
   */
  static async linkExpense(transactionId: string, debtId: string): Promise<void> {
    await db.transaction('rw', [db.debts, db.lending, db.transactions, db.notifications, db.plannedPayments], async () => {
      const tx = await db.transactions.get(transactionId)
      const debt = await db.debts.get(debtId)
      if (!tx || tx.type !== 'expense') throw new Error('That expense no longer exists')
      if (tx.sourceEntityType) throw new Error('This expense already belongs to another feature')
      if (!isConsumption(tx)) throw new Error('Only regular expenses can be linked to a debt')
      if (!debt || debt.balance <= 0) throw new Error('Choose a debt that still has a balance')
      const amount = round2(Math.abs(tx.amount))
      const principal = round2(Math.min(amount, debt.balance))
      const newBalance = round2(Math.max(0, debt.balance - principal))
      await db.transactions.update(tx.id, {
        originalCategory: tx.category,
        category: 'Debt Payment',
        accounting: 'debt_principal',
        sourceEntityType: 'debt',
        sourceEntityId: debt.id,
        principalAmount: principal,
        interestAmount: round2(amount - principal),
      })
      await this.recordPayment(debt, { pay: amount, interest: 0, interestPortion: round2(amount - principal), principalPortion: principal, newBalance }, {
        date: tx.date, accountId: tx.accountId, transactionId: tx.id, note: tx.description || undefined, linkedExpense: true,
      })
    })
  }

  /** Import active 'borrowed' lending records as debts (idempotent by lendingId). */
  static async importFromLending(): Promise<number> {
    const [lending, debts] = await Promise.all([db.lending.toArray(), db.debts.toArray()])
    const already = new Set(debts.map(d => d.lendingId).filter(Boolean))
    const borrowed = lending.filter(l => l.type === 'borrowed' && l.status === 'active' && !already.has(l.id))

    for (const l of borrowed) {
      await db.debts.add({
        id: generateUUID(),
        name: l.contactName || 'Borrowed',
        kind: 'personal_loan',
        balance: l.amount,
        originalBalance: l.amount,
        interestRate: LendingService.annualRate(l),
        minimumPayment: Math.max(1, Math.round(l.amount / 12)),
        lendingId: l.id,
        payments: [],
        status: 'active',
        createdAt: new Date().toISOString(),
      })
    }
    return borrowed.length
  }

  static async create(input: {
    name: string
    kind?: DebtRecord['kind']
    kindLabel?: string
    balance: number
    interestRate: number
    minimumPayment: number
    dueDay?: number
    accountId?: string
  }): Promise<string> {
    const id = generateUUID()
    await db.debts.add({
      id,
      name: input.name.trim(),
      kind: input.kind || 'other',
      kindLabel: input.kindLabel?.trim() || undefined,
      balance: input.balance,
      originalBalance: input.balance,
      interestRate: input.interestRate,
      minimumPayment: input.minimumPayment,
      dueDay: input.dueDay,
      accountId: input.accountId,
      payments: [],
      status: 'active',
      createdAt: new Date().toISOString(),
    })
    return id
  }

  /**
   * Undo one logged payment: reverses its ledger transaction, puts the
   * principal back on the balance and removes the matching Lending entry.
   */
  static async removePayment(debtId: string, paymentId: string): Promise<void> {
    await db.transaction('rw', [db.debts, db.lending, db.accounts, db.assets, db.transactions, db.systemLogs], async () => {
      const debt = await db.debts.get(debtId)
      const payment = debt?.payments?.find(p => p.id === paymentId)
      if (!debt || !payment) return
      if (payment.transactionId && payment.linkedExpense) {
        // The expense existed before: put it back as normal spending, keep the money.
        const tx = await db.transactions.get(payment.transactionId)
        if (tx) {
          await db.transactions.update(tx.id, {
            category: tx.originalCategory ?? 'Other', originalCategory: undefined, accounting: undefined,
            sourceEntityType: undefined, sourceEntityId: undefined, principalAmount: undefined, interestAmount: undefined,
          })
        }
      } else if (payment.transactionId) await MoneyMovementService.reverse(payment.transactionId)

      const payments = (debt.payments ?? []).filter(p => p.id !== paymentId)
      const balance = round2(debt.balance + payment.principal)
      await db.debts.update(debtId, {
        balance,
        payments,
        status: balance > 0 ? 'active' : 'paid',
        lastInterestAccruedAt: payments.at(-1)?.date,
      })

      if (debt.lendingId) {
        const lending = await db.lending.get(debt.lendingId)
        if (lending) {
          const history = (lending.history ?? []).filter(e => e.id !== paymentId)
          await db.lending.update(debt.lendingId, { amount: balance, status: balance > 0 ? 'active' : 'paid', history })
        }
      }
    })
  }

  /** Delete a debt. Payments already made stay in Transactions (the money did leave). */
  static async delete(debtId: string): Promise<void> {
    await db.transaction('rw', [db.debts, db.plannedPayments], async () => {
      const debt = await db.debts.get(debtId)
      if (debt?.reminderPlanId) await db.plannedPayments.delete(debt.reminderPlanId)
      await db.debts.delete(debtId)
    })
  }

  /** Totals for the planner header. */
  static summarize(debts: DebtRecord[]) {
    const active = debts.filter(d => d.balance > 0)
    const totalBalance = active.reduce((s, d) => s + d.balance, 0)
    const totalMinPayment = active.reduce((s, d) => s + d.minimumPayment, 0)
    const totalOriginal = debts.reduce((s, d) => s + (d.originalBalance || d.balance), 0)
    const totalPaid = debts.reduce(
      (s, d) => s + (d.payments || []).reduce((ps, p) => ps + p.principal, 0),
      0
    )
    const weightedRate = totalBalance > 0
      ? active.reduce((s, d) => s + d.balance * d.interestRate, 0) / totalBalance
      : 0
    return {
      totalBalance,
      totalMinPayment,
      totalOriginal,
      totalPaid,
      paidOffCount: debts.filter(d => d.balance <= 0).length,
      activeCount: active.length,
      avgInterestRate: weightedRate,
      overallProgress: totalOriginal > 0 ? ((totalOriginal - totalBalance) / totalOriginal) * 100 : 0,
    }
  }
}
