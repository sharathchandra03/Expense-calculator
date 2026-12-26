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
  | 'investment' // money put INTO an investment (buy / top-up); a bank credit with this kind is money taken back out
  | 'investment_return' // dividend, interest or payout from a holding: earned income
  | 'investment_sale' // sale/redemption: principal comes back, only gainAmount (if > 0) is income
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
  /** Income − spending. This is "saved" money (investing counts as saving). */
  net: number
  /**
   * Money moved into investments minus principal taken back out. Not spending,
   * but no longer available cash, so Overview/Home show it on its own line.
   */
  invested: number
  /** What is left after spending AND investing: income − expenses − invested. */
  leftover: number
  incomeCount: number
  expenseCount: number
  refundTotal: number
}

const normalized = (value: string | undefined) => (value ?? '').trim().toLowerCase()

/** Names of the income category for investment payouts (old + new name). */
export const INVESTMENT_RETURN_CATEGORY = 'Investment returns'
export const INVESTMENT_EXPENSE_CATEGORY = 'Investments'
const RETURN_CATEGORIES = new Set(['investment returns', 'investment return', 'investment', 'dividend', 'dividends'])
const INVEST_CATEGORIES = new Set(['investments', 'investment'])

/** Infer old rows once; all new money paths should persist `accounting`. */
export function accountingKind(transaction: Pick<Transaction, 'type' | 'category' | 'accounting'>): LedgerAccountingKind {
  // A specific persisted kind (transfer, lending, refund, ...) always wins.
  // The generic 'income' / 'expense' values are only defaults stamped at
  // creation time: they go stale when the user later edits the type or the
  // category, so for those the current type + category decide.
  const persisted = transaction.accounting
  if (persisted && persisted !== 'income' && persisted !== 'expense' && persisted !== 'unknown') {
    // A kind that contradicts the direction (e.g. a buy stamped on an income row
    // after the type was edited) is stale too.
    if (persisted === 'investment_return' && transaction.type !== 'income') return 'investment'
    if (persisted === 'investment_sale' && transaction.type !== 'income') return 'investment'
    return persisted
  }
  const category = normalized(transaction.category)
  if (category === 'transfer' || category === 'transfers') return 'transfer_own'
  if (category === 'credit card payment' || category === 'credit card payments') return 'card_bill_payment'
  // Money OUT to an investment is a buy; money IN under an investment-income
  // category (returns, dividends) is earned income from that investment.
  if (transaction.type === 'income' && RETURN_CATEGORIES.has(category)) return 'investment_return'
  if (transaction.type === 'expense' && INVEST_CATEGORIES.has(category)) return 'investment'
  if (category === 'savings' || category === 'savings withdrawal') return 'savings_transfer'
  if (category === 'lending') return 'lending_principal'
  if (category === 'borrowing') return 'borrowing_principal'
  if (category === 'debt' || category === 'debt payment' || category === 'loan repayment') return 'debt_principal'
  if (category === 'refund') return 'refund'
  if (category === 'reimbursement') return 'reimbursement'
  if (category === 'adjustment' || category === 'balance adjustment') return 'adjustment'
  return transaction.type === 'income' ? 'income' : 'expense'
}

/** Income rows that count in full: regular earnings and investment payouts. */
export function isEarnedIncome(transaction: Transaction): boolean {
  if (transaction.type !== 'income') return false
  const kind = accountingKind(transaction)
  return kind === 'income' || kind === 'investment_return'
}

export function isConsumption(transaction: Transaction): boolean {
  return accountingKind(transaction) === 'expense' && transaction.type === 'expense'
}

/** Money put into an investment (buy / top-up). */
export function isInvestmentBuy(transaction: Transaction): boolean {
  return transaction.type === 'expense' && accountingKind(transaction) === 'investment'
}

export function isRefund(transaction: Transaction): boolean {
  const kind = accountingKind(transaction)
  return kind === 'refund' || kind === 'reimbursement'
}

/** Profit (+) / loss (−) of a sale row, falling back to amount − principal. */
export function saleGain(transaction: Transaction): number {
  if (Number.isFinite(transaction.gainAmount)) return Number(transaction.gainAmount)
  const amount = Math.abs(Number(transaction.amount) || 0)
  const principal = Number(transaction.principalAmount)
  return Number.isFinite(principal) ? amount - principal : 0
}

export interface CashFlowEffect { income: number; expenses: number; refund: number; invested: number }

/** Signed impact of one row on income, spending and invested money. */
export function cashFlowEffect(transaction: Transaction): CashFlowEffect {
  const amount = Math.abs(Number(transaction.amount) || 0)
  const none: CashFlowEffect = { income: 0, expenses: 0, refund: 0, invested: 0 }
  if (isEarnedIncome(transaction)) return { ...none, income: amount }
  if (isConsumption(transaction)) return { ...none, expenses: amount }
  const kind = accountingKind(transaction)
  if (kind === 'investment') {
    // Buy = money in; a credit with this kind (bank redemption, split unknown)
    // is treated as principal coming back.
    return { ...none, invested: transaction.type === 'expense' ? amount : -amount }
  }
  if (kind === 'investment_sale' && transaction.type === 'income') {
    // Only profit is income. The rest is your own money coming back. A loss is
    // not spending: less principal simply comes back.
    const profit = Math.max(0, Math.min(amount, saleGain(transaction)))
    return { ...none, income: profit, invested: -(amount - profit) }
  }
  if (isRefund(transaction) && transaction.type === 'income') {
    return { ...none, expenses: -amount, refund: amount }
  }
  const interest = Math.max(0, Math.min(amount, Number(transaction.interestAmount) || 0))
  // Loan/debt repayments (principal + interest) are debt repayment, shown in
  // Money out under "Repaid by you", not spending.
  if ((kind === 'debt_principal' || kind === 'borrowing_principal') && transaction.type === 'expense') {
    return none
  }
  if (kind === 'lending_principal' && transaction.type === 'income') {
    return { ...none, income: interest }
  }
  return none
}

/** Amount of a row that counts as income (full for earnings, profit for sales). */
export const incomeAmount = (transaction: Transaction) => cashFlowEffect(transaction).income

export function summarizeCashFlow(transactions: Transaction[]): CashFlowSummary {
  let income = 0
  let expenses = 0
  let invested = 0
  let incomeCount = 0
  let expenseCount = 0
  let refundTotal = 0
  for (const transaction of transactions) {
    const effect = cashFlowEffect(transaction)
    income += effect.income
    expenses += effect.expenses
    invested += effect.invested
    refundTotal += effect.refund
    if (effect.income > 0) incomeCount += 1
    if (effect.expenses > 0) expenseCount += 1
  }
  // Refunds can reduce tracked spending to zero, never below it.
  expenses = Math.max(0, expenses)
  const net = income - expenses
  return { income, expenses, net, invested, leftover: moneyFlow(transactions).net, incomeCount, expenseCount, refundTotal }
}

// ---------------------------------------------------------------------------
// Money in / Money out
// ---------------------------------------------------------------------------

export interface MoneyFlow {
  in: {
    /** Earned income: salary, payouts, sale profit, interest on money you lent. */
    income: number
    /** Of `income`: interest received on money you lent. */
    lendingInterest: number
    /** Principal friends/family paid back to you. */
    repaidToYou: number
    /** Loans you took (money you must pay back). */
    borrowed: number
    /** Your own money back from investments (sale principal, redemptions). */
    investmentsBack: number
    /** Money taken back out of savings goals. */
    savingsBack: number
    other: number
  }
  out: {
    /** Spending after refunds (same as Total spent). Loan/EMI payments are not included. */
    spent: number
    /** Refunds already taken off `spent`. */
    refunds: number
    invested: number
    lentOut: number
    /** Full loan/EMI and borrowing repayments (principal + interest). */
    repaidByYou: number
    savedToGoals: number
    other: number
  }
  totalIn: number
  totalOut: number
  /** Real change in your money (own transfers and card bill payments excluded). */
  net: number
}

const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * Every rupee that came in or went out, by type. `net` is the real change in
 * your accounts, so lending, borrowing and investing are never "lost".
 */
export function moneyFlow(transactions: Transaction[]): MoneyFlow {
  const i = { income: 0, lendingInterest: 0, repaidToYou: 0, borrowed: 0, investmentsBack: 0, savingsBack: 0, other: 0 }
  const o = { spent: 0, refunds: 0, invested: 0, lentOut: 0, repaidByYou: 0, savedToGoals: 0, other: 0 }
  for (const t of transactions) {
    const kind = accountingKind(t)
    if (kind === 'transfer_own' || kind === 'card_bill_payment') continue
    const amount = Math.abs(Number(t.amount) || 0)
    const effect = cashFlowEffect(t)
    i.income += effect.income
    o.spent += effect.expenses
    o.refunds += effect.refund
    if (effect.invested > 0) o.invested += effect.invested
    else if (effect.invested < 0) i.investmentsBack -= effect.invested
    const principal = amount - effect.income - Math.max(0, effect.expenses)
    switch (kind) {
      case 'lending_principal':
        if (t.type === 'income') { i.repaidToYou += principal; i.lendingInterest += effect.income } else o.lentOut += amount
        break
      case 'borrowing_principal':
        if (t.type === 'income') i.borrowed += amount; else o.repaidByYou += principal
        break
      case 'debt_principal':
        if (t.type === 'expense') o.repaidByYou += principal; else i.borrowed += amount
        break
      case 'savings_transfer':
        if (t.type === 'income') i.savingsBack += amount; else o.savedToGoals += amount
        break
      case 'adjustment':
      case 'unknown':
        if (t.type === 'income') i.other += amount; else o.other += amount
        break
      default:
        break
    }
  }
  // Refunds larger than spending: the extra is still money that came in.
  if (o.spent < 0) { i.other += -o.spent; o.spent = 0 }
  const inn = Object.fromEntries(Object.entries(i).map(([k, v]) => [k, r2(v)])) as MoneyFlow['in']
  const out = Object.fromEntries(Object.entries(o).map(([k, v]) => [k, r2(v)])) as MoneyFlow['out']
  const totalIn = r2(inn.income + inn.repaidToYou + inn.borrowed + inn.investmentsBack + inn.savingsBack + inn.other)
  const totalOut = r2(out.spent + out.invested + out.lentOut + out.repaidByYou + out.savedToGoals + out.other)
  return { in: inn, out, totalIn, totalOut, net: r2(totalIn - totalOut) }
}

export interface CashBasisSummary {
  /** Earned income (same figure as Overview / Analytics). */
  income: number
  /** Cash spending: consumption paid from own money + card bills paid. */
  spent: number
  cardBills: number
  /** Purchases made on credit cards (counted when the bill is paid). */
  skippedCardSpend: number
  /** Net money moved into investments (same rule as Overview). */
  invested: number
  /** Full money in / out for the same rows (lending, borrowing, goals...). */
  flow: MoneyFlow
  /** Real change in your money: total in − total out, card bills as the card spend. */
  net: number
}
/**
 * Cash-basis view used by the Home hero. Same rules as Overview, except card
 * purchases/refunds are skipped and money paid INTO a card (the bill) counts
 * as the spending instead.
 */
export function summarizeCashBasis(transactions: Transaction[], cardAccountIds: ReadonlySet<string>): CashBasisSummary {
  let cardBills = 0
  let skippedCardSpend = 0
  const kept: Transaction[] = []
  for (const transaction of transactions) {
    const kind = accountingKind(transaction)
    const onCard = cardAccountIds.has(transaction.accountId)
    if (onCard) {
      if (transaction.type === 'income' && (kind === 'transfer_own' || kind === 'card_bill_payment')) {
        cardBills += Math.abs(Number(transaction.amount) || 0)
        continue
      }
      const effect = cashFlowEffect(transaction)
      // Card purchases, refunds and investing on a card show up as the bill payment.
      if (effect.expenses !== 0 || effect.invested !== 0) {
        if (effect.expenses > 0) skippedCardSpend += effect.expenses
        continue
      }
    }
    kept.push(transaction)
  }
  const flow = moneyFlow(kept)
  cardBills = r2(cardBills)
  return {
    income: flow.in.income,
    spent: r2(flow.out.spent + cardBills),
    cardBills,
    skippedCardSpend: r2(skippedCardSpend),
    invested: r2(flow.out.invested - flow.in.investmentsBack),
    flow,
    net: r2(flow.net - cardBills),
  }
}

/**
 * Carry forward: the money left over (or overspent) before `startDate`
 * (YYYY-MM-DD). Same Money in − Money out rule as the period totals, so adding
 * it to a period gives the running balance. Pass `cardAccountIds` to use the
 * cash basis (Home), where credit card spending counts when the bill is paid.
 */
export function carryForwardBefore(
  transactions: Transaction[],
  startDate: string,
  cardAccountIds?: ReadonlySet<string>,
): number {
  const earlier = transactions.filter(t => t.date && t.date < startDate)
  if (!earlier.length) return 0
  return cardAccountIds ? summarizeCashBasis(earlier, cardAccountIds).net : moneyFlow(earlier).net
}

/** Rows that add to income (earnings, payouts, profitable sales) or to spending. */
export function cashFlowTransactions(transactions: Transaction[], side: 'income' | 'expense'): Transaction[] {
  return transactions.filter(transaction => side === 'income' ? incomeAmount(transaction) > 0 : isConsumption(transaction))
}

/**
 * "YYYY-MM" for the local calendar month. Transaction dates are stored as
 * local "YYYY-MM-DD" strings, so comparing prefixes avoids the UTC shift that
 * `new Date('YYYY-MM-DD')` introduces.
 */
export function currentMonthPrefix(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

