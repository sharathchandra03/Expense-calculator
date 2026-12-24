import type { Transaction } from '@/db/schema'

/**
 * Persisted meaning of a ledger row. `income` and `expense` are real earned
 * income/consumption. Other values move principal or convert one owned asset
 * into another and must not inflate income, spending or savings-rate totals.
 */
export type LedgerAccountingKind =
  | 'income'
  | 'expense'
  | 'transfer_own'
  | 'card_bill_payment'
  | 'investment'
  | 'savings_transfer'
  | 'refund'
  | 'lending_principal'
  | 'borrowing_principal'
  | 'debt_principal'
  | 'reimbursement'
  | 'adjustment'
  | 'unknown'

export interface CashFlowSummary {
  income: number
  expenses: number
  net: number
  incomeCount: number
  expenseCount: number
  refundTotal: number
}

const normalized = (value: string | undefined) => (value ?? '').trim().toLowerCase()

/** Infer old rows once; all new money paths should persist `accounting`. */
export function accountingKind(transaction: Pick<Transaction, 'type' | 'category' | 'accounting'>): LedgerAccountingKind {
  if (transaction.accounting) return transaction.accounting
  const category = normalized(transaction.category)
  if (category === 'transfer' || category === 'transfers') return 'transfer_own'
  if (category === 'credit card payment' || category === 'credit card payments') return 'card_bill_payment'
  if (category === 'investment' || category === 'investments') return 'investment'
  if (category === 'savings' || category === 'savings withdrawal') return 'savings_transfer'
  if (category === 'lending') return 'lending_principal'
  if (category === 'borrowing') return 'borrowing_principal'
  if (category === 'debt' || category === 'debt payment' || category === 'loan repayment') return 'debt_principal'
  if (category === 'refund') return 'refund'
  if (category === 'reimbursement') return 'reimbursement'
  if (category === 'adjustment' || category === 'balance adjustment') return 'adjustment'
  return transaction.type === 'income' ? 'income' : 'expense'
}

export function isEarnedIncome(transaction: Transaction): boolean {
  return accountingKind(transaction) === 'income' && transaction.type === 'income'
}

export function isConsumption(transaction: Transaction): boolean {
  return accountingKind(transaction) === 'expense' && transaction.type === 'expense'
}

export function isRefund(transaction: Transaction): boolean {
  const kind = accountingKind(transaction)
  return kind === 'refund' || kind === 'reimbursement'
}

/** Signed impact on earned-income/consumption cash flow. */
export function cashFlowEffect(transaction: Transaction): { income: number; expenses: number; refund: number } {
  const amount = Math.abs(Number(transaction.amount) || 0)
  if (isEarnedIncome(transaction)) return { income: amount, expenses: 0, refund: 0 }
  if (isConsumption(transaction)) return { income: 0, expenses: amount, refund: 0 }
  if (isRefund(transaction) && transaction.type === 'income') {
    return { income: 0, expenses: -amount, refund: amount }
  }
  if (accountingKind(transaction) === 'debt_principal' && transaction.type === 'expense') {
    const interest = Math.max(0, Math.min(amount, Number(transaction.interestAmount) || 0))
    return { income: 0, expenses: interest, refund: 0 }
  }
  return { income: 0, expenses: 0, refund: 0 }
}

export function summarizeCashFlow(transactions: Transaction[]): CashFlowSummary {
  let income = 0
  let expenses = 0
  let incomeCount = 0
  let expenseCount = 0
  let refundTotal = 0
  for (const transaction of transactions) {
    const effect = cashFlowEffect(transaction)
    income += effect.income
    expenses += effect.expenses
    refundTotal += effect.refund
    if (effect.income > 0) incomeCount += 1
    if (effect.expenses > 0) expenseCount += 1
  }
  // Refunds can reduce tracked spending to zero, never below it.
  expenses = Math.max(0, expenses)
  return { income, expenses, net: income - expenses, incomeCount, expenseCount, refundTotal }
}

export function cashFlowTransactions(transactions: Transaction[], side: 'income' | 'expense'): Transaction[] {
  return transactions.filter(transaction => side === 'income' ? isEarnedIncome(transaction) : isConsumption(transaction))
}

export function isInternalMovement(transaction: Transaction): boolean {
  return !isEarnedIncome(transaction) && !isConsumption(transaction) && !isRefund(transaction)
}
