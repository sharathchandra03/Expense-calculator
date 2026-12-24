/**
 * InvestmentLedgerService
 *
 * Owns every money event of an investment holding so the portfolio and the
 * ledger (Transactions, Overview, Home, Statistics) can never drift apart.
 *
 *   buy / top-up   expense  'Investments'        accounting 'investment'
 *   return         income   'Investment returns' accounting 'investment_return'
 *   sale           income   'Investment sale'    accounting 'investment_sale'
 *                  (principalAmount = cost released, gainAmount = profit/loss)
 *
 * Each row carries sourceEntityType 'investment' + sourceEntityId = holding id,
 * so generic ledger edits/deletes are blocked and changes go through here.
 * Holding cost is DERIVED from those rows (plus `openingCost` for holdings that
 * pre-date linking), so it always matches what Transactions shows.
 */
import Dexie from 'dexie'
import { db, generateUUID, type Investment, type Transaction } from '@/db/schema'
import { MoneyMovementService } from '@/services/MoneyMovementService'
import { InvestmentTrackingService } from '@/services/InvestmentTrackingService'
import {
  INVESTMENT_EXPENSE_CATEGORY,
  INVESTMENT_RETURN_CATEGORY,
  accountingKind,
  isConsumption,
  isInvestmentBuy,
  saleGain,
} from '@/services/LedgerAccountingService'
import { formatCurrency } from '@/lib/utils'
import { type CashFlow, type Compounding, defaultCompounding, fixedIncomeValue, isFixedIncome, xirr, yearsBetween } from '@/lib/investment-math'
import { localDateKey } from '@/lib/planned-payment-schedule'

export const INVESTMENT_SALE_CATEGORY = 'Investment sale'

const round2 = (n: number) => Math.round(n * 100) / 100
const round4 = (n: number) => Math.round(n * 10000) / 10000
const TABLES = [db.accounts, db.assets, db.transactions, db.systemLogs, db.investments]

export class InvestmentError extends Error {}

export interface HoldingStats {
  /** Everything ever put in (opening cost + buys). */
  invested: number
  /** Cost of what is still held (invested − principal returned by sales). */
  costBasis: number
  /** Dividends / interest / payouts received. */
  returns: number
  /** Profit (+) or loss (−) already locked in by sales. */
  realisedGain: number
  currentValue: number
  /** currentValue − costBasis for the part still held. */
  unrealisedGain: number
  isClosed: boolean
  /** Ledger rows owned by this holding, newest first. */
  entries: Transaction[]
  /** Units held (0 when units are not tracked). Average-cost method. */
  units: number
  avgCost: number
  /** Latest price per unit (currentValue / units). */
  unitPrice: number
  /** Total gain incl. payouts and sales: (value + money back − put in) / put in. */
  absoluteReturn: number
  /** Annualised return (XIRR), e.g. 0.12 = 12%/yr. null if not computable. */
  xirr: number | null
  /** Days since the first money went in (returns < 365 days are shown as absolute). */
  daysHeld: number
  fixedIncome: boolean
  /** Fixed income only: projected value on the maturity date. */
  maturityValue: number | null
  matured: boolean
}

export type HoldingEntryKind = 'buy' | 'return' | 'sale'

export function entryKind(transaction: Transaction): HoldingEntryKind {
  const kind = accountingKind(transaction)
  if (kind === 'investment_sale') return 'sale'
  if (kind === 'investment_return') return 'return'
  return 'buy'
}

export interface DeleteSnapshot {
  investment: Investment
  entries: Transaction[]
}

export type HoldingDetails = Partial<Pick<Investment, 'type' | 'symbol' | 'notes' | 'tracksUnits' | 'interestRate' | 'compounding' | 'maturityDate' | 'sip'>>
type Target = { investmentId: string } | { newHolding: { name: string } & HoldingDetails }

const isOwnedBy = (t: Transaction, id: string) => t.sourceEntityType === 'investment' && t.sourceEntityId === id

function run<T>(fn: () => Promise<T>): Promise<T> {
  return Dexie.currentTransaction ? fn() : db.transaction('rw', TABLES, fn)
}

export class InvestmentLedgerService {
  // ---------------------------------------------------------------------------
  // Reading
  // ---------------------------------------------------------------------------

  static entriesFor(investment: Investment, transactions: Transaction[]): Transaction[] {
    return transactions
      .filter(t => isOwnedBy(t, investment.id))
      .sort((a, b) => `${b.date} ${b.time ?? ''}`.localeCompare(`${a.date} ${a.time ?? ''}`))
  }

  static stats(investment: Investment, transactions: Transaction[], today: string = localDateKey()): HoldingStats {
    const entries = this.entriesFor(investment, transactions)
    let buys = 0
    let principalBack = 0
    let returns = 0
    let realisedGain = 0
    let unitsIn = 0
    let unitsOut = 0
    let sold = 0
    const opening = Number(investment.openingCost) || 0
    const flows: CashFlow[] = opening > 0 ? [{ date: investment.purchaseDate, amount: -opening }] : []
    const deposits: CashFlow[] = opening > 0 ? [{ date: investment.purchaseDate, amount: opening }] : []
    for (const t of entries) {
      const kind = entryKind(t)
      const amount = Math.abs(t.amount)
      if (kind === 'buy' && isInvestmentBuy(t)) {
        buys += amount
        unitsIn += Number(t.units) || 0
        flows.push({ date: t.date, amount: -amount })
        deposits.push({ date: t.date, amount })
      } else if (kind === 'return') {
        returns += amount
        flows.push({ date: t.date, amount })
      } else if (kind === 'sale') {
        principalBack += Number(t.principalAmount) || 0
        realisedGain += saleGain(t)
        unitsOut += Number(t.units) || 0
        sold += amount
        flows.push({ date: t.date, amount })
      }
    }
    const invested = round2(opening + buys)
    const costBasis = round2(Math.max(0, invested - principalBack))
    const isClosed = investment.status === 'closed'
    const fixed = isFixedIncome(investment.type) && (Number(investment.interestRate) || 0) > 0
    const comp: Compounding = investment.compounding ?? defaultCompounding(investment.type)
    // Fixed income grows by formula; scale deposits to the part still held.
    const heldShare = invested > 0 ? costBasis / invested : 0
    const scaled = deposits.map(d => ({ ...d, amount: d.amount * heldShare }))
    const currentValue = isClosed ? 0
      : fixed ? fixedIncomeValue(scaled, Number(investment.interestRate), comp, today, investment.maturityDate)
      : round2(Number(investment.currentValue) || 0)
    const maturityValue = fixed && investment.maturityDate
      ? fixedIncomeValue(scaled, Number(investment.interestRate), comp, investment.maturityDate, investment.maturityDate)
      : null
    const units = investment.tracksUnits
      ? round4(unitsIn - unitsOut || (unitsIn === 0 ? Number(investment.quantity) || 0 : 0))
      : 0
    if (!isClosed && currentValue > 0) flows.push({ date: today, amount: currentValue })
    const first = flows.reduce((m, f) => (f.date < m ? f.date : m), today)
    const absoluteReturn = invested > 0 ? (currentValue + sold + returns - invested) / invested : 0
    return {
      invested,
      costBasis,
      returns: round2(returns),
      realisedGain: round2(realisedGain),
      currentValue,
      unrealisedGain: isClosed ? 0 : round2(currentValue - costBasis),
      isClosed,
      entries,
      units,
      avgCost: units > 0 ? round2(costBasis / units) : 0,
      unitPrice: units > 0 ? round2(currentValue / units) : 0,
      absoluteReturn,
      xirr: xirr(flows),
      daysHeld: Math.round(yearsBetween(first, today) * 365),
      fixedIncome: fixed,
      maturityValue,
      matured: fixed && !!investment.maturityDate && investment.maturityDate <= today && !isClosed,
    }
  }

  /** Portfolio-wide annualised return (XIRR) over every holding's cash flows. */
  static portfolioXirr(investments: Investment[], transactions: Transaction[], today: string = localDateKey()): { xirr: number | null; daysHeld: number } {
    const flows: CashFlow[] = []
    for (const inv of investments) {
      const s = this.stats(inv, transactions, today)
      const opening = Number(inv.openingCost) || 0
      if (opening > 0) flows.push({ date: inv.purchaseDate, amount: -opening })
      for (const t of s.entries) {
        const k = entryKind(t)
        if (k === 'buy' && isInvestmentBuy(t)) flows.push({ date: t.date, amount: -Math.abs(t.amount) })
        else if (k !== 'buy') flows.push({ date: t.date, amount: Math.abs(t.amount) })
      }
      if (!s.isClosed && s.currentValue > 0) flows.push({ date: today, amount: s.currentValue })
    }
    const first = flows.reduce((m, f) => (f.date < m ? f.date : m), today)
    return { xirr: xirr(flows), daysHeld: Math.round(yearsBetween(first, today) * 365) }
  }

  /** SIP / RD instalment due this month and not recorded yet. */
  static sipDue(investment: Investment, transactions: Transaction[], today: string = localDateKey()): boolean {
    const sip = investment.sip
    if (!sip?.active || investment.status === 'closed' || !(sip.amount > 0)) return false
    if (Number(today.slice(8, 10)) < Math.min(28, Math.max(1, sip.day))) return false
    const month = today.slice(0, 7)
    return !this.entriesFor(investment, transactions).some(t => isInvestmentBuy(t) && t.date.startsWith(month))
  }

  /** Expenses that can be turned into an investment: plain spending, not owned by any feature. */
  static linkableExpenses(transactions: Transaction[], sinceDays = 120): Transaction[] {
    const since = new Date()
    since.setDate(since.getDate() - sinceDays)
    const sinceKey = localDateKey(since)
    return transactions
      .filter(t =>
        t.type === 'expense' &&
        !t.sourceEntityType &&
        !t.plannedPaymentId &&
        (isConsumption(t) || isInvestmentBuy(t)) &&
        (isInvestmentBuy(t) || t.date >= sinceKey))
      .sort((a, b) => `${b.date} ${b.time ?? ''}`.localeCompare(`${a.date} ${a.time ?? ''}`))
  }

  /** "Investments" expenses that are not attached to any holding yet. */
  static unlinkedInvestmentExpenses(transactions: Transaction[]): Transaction[] {
    return transactions.filter(t => isInvestmentBuy(t) && !t.sourceEntityType)
  }

  // ---------------------------------------------------------------------------
  // Writing
  // ---------------------------------------------------------------------------

  /** Keep the legacy quantity/buyPrice fields consistent with the derived cost. */
  private static async syncCost(investmentId: string): Promise<void> {
    const investment = await db.investments.get(investmentId)
    if (!investment) return
    const owned = await db.transactions.where('sourceEntityId').equals(investmentId).toArray()
    const s = this.stats(investment, owned)
    if (investment.tracksUnits) {
      const units = s.units
      await db.investments.update(investmentId, {
        quantity: units,
        buyPrice: units > 0 ? round2(s.costBasis / units) : 0,
        ...(s.fixedIncome ? { currentValue: s.currentValue } : {}),
      })
      return
    }
    const quantity = investment.quantity > 0 ? investment.quantity : 1
    await db.investments.update(investmentId, {
      quantity,
      buyPrice: round2(s.costBasis / quantity),
      // Fixed income value comes from the rate formula, never typed.
      ...(s.fixedIncome && !s.isClosed ? { currentValue: s.currentValue, currentPrice: s.currentValue } : {}),
    })
  }

  /** Recompute FD/RD/bond/PPF values for today (stored so net worth uses them). */
  static async refreshFixedIncome(): Promise<void> {
    const list = await db.investments.filter(i => i.status !== 'closed' && isFixedIncome(i.type) && (Number(i.interestRate) || 0) > 0).toArray()
    for (const inv of list) {
      const owned = await db.transactions.where('sourceEntityId').equals(inv.id).toArray()
      const v = this.stats(inv, owned).currentValue
      if (Math.abs(v - (Number(inv.currentValue) || 0)) >= 0.01) await db.investments.update(inv.id, { currentValue: v, currentPrice: v })
    }
  }

  /** Edit name / type / symbol / notes / fixed-income terms / SIP. No money moves. */
  static async updateDetails(investmentId: string, patch: { name?: string } & HoldingDetails): Promise<void> {
    await run(async () => {
      const inv = await db.investments.get(investmentId)
      if (!inv) throw new InvestmentError('That investment no longer exists')
      const clean: Partial<Investment> = { ...patch }
      if (patch.name !== undefined) clean.name = patch.name.trim() || inv.name
      await db.investments.update(investmentId, clean)
      await this.syncCost(investmentId)
    })
  }

  private static async resolveTarget(target: Target, date: string, accountId: string, seedName?: string): Promise<Investment> {
    if ('investmentId' in target) {
      const existing = await db.investments.get(target.investmentId)
      if (!existing) throw new InvestmentError('That investment no longer exists')
      return existing
    }
    const { name: rawName, ...details } = target.newHolding
    const name = rawName.trim() || seedName || 'Investment'
    const type = details.type ?? InvestmentTrackingService.inferType(name)
    const investment: Investment = {
      id: generateUUID(),
      name,
      ...details,
      type,
      ...(isFixedIncome(type) ? { compounding: details.compounding ?? defaultCompounding(type) } : {}),
      quantity: details.tracksUnits ? 0 : 1,
      buyPrice: 0,
      currentPrice: 0,
      currentValue: 0,
      purchaseDate: date,
      accountId,
      status: 'open',
      openingCost: 0,
    }
    await db.investments.add(investment)
    return investment
  }

  private static async addValue(investment: Investment, delta: number): Promise<void> {
    const current = (await db.investments.get(investment.id)) ?? investment
    const value = round2(Math.max(0, (current.status === 'closed' ? 0 : current.currentValue) + delta))
    // Unit-tracked holdings keep their price per unit; others store value as "price".
    await db.investments.update(investment.id, { currentValue: value, currentPrice: current.tracksUnits ? current.currentPrice : value, status: 'open' })
  }

  /** New purchase or top-up paid from an account. Debits the account once. */
  static async buy(input: {
    target: Target
    amount: number
    accountId: string
    date?: string
    time?: string
    description?: string
    /** Optional: units bought and price per unit (amount = units x price if amount is 0). */
    units?: number
    unitPrice?: number
  }): Promise<{ investmentId: string; transactionId: string }> {
    const units = round4(Math.max(0, Number(input.units) || 0))
    let unitPrice = round4(Math.max(0, Number(input.unitPrice) || 0))
    let amount = round2(Math.abs(Number(input.amount) || 0))
    if (!(amount > 0) && units > 0 && unitPrice > 0) amount = round2(units * unitPrice)
    if (units > 0 && !(unitPrice > 0) && amount > 0) unitPrice = round4(amount / units)
    if (amount <= 0) throw new InvestmentError('Enter an amount greater than zero')
    if (!input.accountId) throw new InvestmentError('Choose the account you paid from')
    const date = input.date || localDateKey()
    return run(async () => {
      const target: Target = 'newHolding' in input.target && units > 0
        ? { newHolding: { ...input.target.newHolding, tracksUnits: true } }
        : input.target
      const investment = await this.resolveTarget(target, date, input.accountId, input.description)
      if (units > 0 && !investment.tracksUnits) throw new InvestmentError('This holding is tracked by amount, not units. Leave units empty.')
      if (!(units > 0) && investment.tracksUnits) throw new InvestmentError('Enter the units bought for this holding')
      const description = input.description?.trim() || (units > 0 ? `${investment.name} · ${units} @ ${formatCurrency(unitPrice)}` : investment.name)
      const { transactionId } = await MoneyMovementService.apply({
        accountId: input.accountId,
        type: 'expense',
        amount,
        category: INVESTMENT_EXPENSE_CATEGORY,
        accounting: 'investment',
        description,
        logType: 'transaction',
        date,
        time: input.time,
        sourceEntityType: 'investment',
        sourceEntityId: investment.id,
        ...(units > 0 ? { extra: { units, unitPrice } } : {}),
      })
      if (!investment.transactionId) await db.investments.update(investment.id, { transactionId })
      await this.addValue(investment, amount)
      await this.syncCost(investment.id)
      return { investmentId: investment.id, transactionId }
    })
  }

  /** Attach an expense that is already in Transactions. No money moves again. */
  static async linkExpense(transactionId: string, target: Target): Promise<string> {
    return run(async () => {
      const tx = await db.transactions.get(transactionId)
      if (!tx || tx.type !== 'expense') throw new InvestmentError('That expense no longer exists')
      if (tx.sourceEntityType) throw new InvestmentError('This expense already belongs to another feature')
      if (!isConsumption(tx) && !isInvestmentBuy(tx)) throw new InvestmentError('Only regular expenses can become an investment')
      const investment = await this.resolveTarget(target, tx.date, tx.accountId, tx.description)
      await db.transactions.update(tx.id, {
        // Remember the old category so unlinking puts it back exactly.
        originalCategory: tx.category,
        category: INVESTMENT_EXPENSE_CATEGORY,
        accounting: 'investment',
        sourceEntityType: 'investment',
        sourceEntityId: investment.id,
      })
      if (!investment.transactionId) await db.investments.update(investment.id, { transactionId: tx.id })
      await this.addValue(investment, Math.abs(tx.amount))
      await this.syncCost(investment.id)
      return investment.id
    })
  }

  /** Dividend, interest or payout received from a holding. Counts as income. */
  static async recordReturn(input: {
    investmentId: string
    amount: number
    accountId: string
    date?: string
    time?: string
    note?: string
  }): Promise<string> {
    const amount = round2(Math.abs(Number(input.amount) || 0))
    if (amount <= 0) throw new InvestmentError('Enter an amount greater than zero')
    if (!input.accountId) throw new InvestmentError('Choose the account that received it')
    return run(async () => {
      const investment = await db.investments.get(input.investmentId)
      if (!investment) throw new InvestmentError('That investment no longer exists')
      const { transactionId } = await MoneyMovementService.apply({
        accountId: input.accountId,
        type: 'income',
        amount,
        category: INVESTMENT_RETURN_CATEGORY,
        accounting: 'investment_return',
        description: input.note?.trim() || `Return from ${investment.name}`,
        logType: 'transaction',
        date: input.date,
        time: input.time,
        sourceEntityType: 'investment',
        sourceEntityId: investment.id,
      })
      return transactionId
    })
  }

  /**
   * Work out a sale before saving: the cost released is the same share of the
   * cost basis as the share of the holding sold. Only the profit is income.
   */
  static previewSale(stats: HoldingStats, amountReceived: number, fraction: number) {
    const share = Math.min(1, Math.max(0, fraction))
    const received = round2(Math.max(0, amountReceived))
    const principal = round2(stats.costBasis * share)
    const gain = round2(received - principal)
    return { share, received, principal, gain, countedAsIncome: Math.max(0, gain), returnedPrincipal: round2(received - Math.max(0, gain)) }
  }

  static async sell(input: {
    investmentId: string
    amountReceived: number
    /** Share of the holding sold, 0 < fraction ≤ 1 (ignored when `units` is given). */
    fraction: number
    /** Units sold (unit-tracked holdings). Cost released uses the average cost. */
    units?: number
    accountId: string
    date?: string
    time?: string
  }): Promise<string> {
    if (!(input.fraction > 0) && !(Number(input.units) > 0)) throw new InvestmentError('Choose how much you sold')
    if (!(Number(input.amountReceived) > 0)) throw new InvestmentError('Enter the amount you received')
    if (!input.accountId) throw new InvestmentError('Choose the account that received the money')
    return run(async () => {
      const investment = await db.investments.get(input.investmentId)
      if (!investment || investment.status === 'closed') throw new InvestmentError('This investment is already fully sold')
      const owned = await db.transactions.where('sourceEntityId').equals(investment.id).toArray()
      const stats = this.stats(investment, owned)
      const unitsSold = investment.tracksUnits ? round4(Number(input.units) || 0) : 0
      if (investment.tracksUnits && !(unitsSold > 0)) throw new InvestmentError('Enter the units you sold')
      if (unitsSold > stats.units + 1e-6) throw new InvestmentError(`You only hold ${stats.units} units`)
      const fraction = unitsSold > 0 && stats.units > 0 ? unitsSold / stats.units : input.fraction
      const sale = this.previewSale(stats, input.amountReceived, fraction)
      const full = sale.share >= 0.999
      const { transactionId } = await MoneyMovementService.apply({
        accountId: input.accountId,
        type: 'income',
        amount: sale.received,
        category: INVESTMENT_SALE_CATEGORY,
        accounting: 'investment_sale',
        description: `${full ? 'Sold' : 'Partly sold'} ${investment.name}`,
        logType: 'transaction',
        date: input.date,
        time: input.time,
        sourceEntityType: 'investment',
        sourceEntityId: investment.id,
        principalAmount: full ? stats.costBasis : sale.principal,
        extra: {
          gainAmount: full ? round2(sale.received - stats.costBasis) : sale.gain,
          investmentValueBefore: stats.currentValue,
          ...(unitsSold > 0 ? { units: unitsSold, unitPrice: round4(sale.received / unitsSold) } : {}),
        },
      })
      const remaining = full ? 0 : round2(stats.currentValue * (1 - sale.share))
      await db.investments.update(investment.id, {
        currentValue: remaining,
        currentPrice: investment.tracksUnits ? investment.currentPrice : remaining,
        status: full ? 'closed' : 'open',
      })
      await this.syncCost(investment.id)
      return transactionId
    })
  }

  /**
   * Market value only. Never creates a transaction. For unit-tracked holdings
   * pass the price per unit (NAV / share price); value = units x price.
   */
  static async updateValue(investmentId: string, value: number, opts: { unitPrice?: number } = {}): Promise<void> {
    const inv = await db.investments.get(investmentId)
    if (!inv) return
    if (inv.tracksUnits && Number(opts.unitPrice) > 0) {
      const owned = await db.transactions.where('sourceEntityId').equals(investmentId).toArray()
      const units = this.stats(inv, owned).units
      const price = round4(Number(opts.unitPrice))
      await db.investments.update(investmentId, { currentValue: round2(units * price), currentPrice: price })
      return
    }
    const v = round2(Math.max(0, Number(value) || 0))
    await db.investments.update(investmentId, { currentValue: v, currentPrice: v })
  }

  /**
   * Remove one entry from a holding. A linked pre-existing expense is unlinked
   * (back to its old category, counted as spending again); entries created
   * here are deleted and the account is restored.
   */
  static async removeEntry(transactionId: string): Promise<DeleteSnapshot | null> {
    return run(async () => {
      const tx = await db.transactions.get(transactionId)
      if (!tx || tx.sourceEntityType !== 'investment' || !tx.sourceEntityId) return null
      const investment = await db.investments.get(tx.sourceEntityId)
      const snapshot = investment ? { investment: { ...investment }, entries: [{ ...tx }] } : null
      const kind = entryKind(tx)
      if (tx.originalCategory !== undefined) {
        await this.unlinkRow(tx)
      } else {
        await MoneyMovementService.reverse(tx.id)
      }
      if (investment) {
        if (kind === 'buy') await this.addValue(investment, -Math.abs(tx.amount))
        if (kind === 'sale') {
          const before = Number(tx.investmentValueBefore)
          await db.investments.update(investment.id, {
            status: 'open',
            ...(Number.isFinite(before) ? { currentValue: before, ...(investment.tracksUnits ? {} : { currentPrice: before }) } : {}),
          })
        }
        if (investment.transactionId === tx.id) await db.investments.update(investment.id, { transactionId: undefined })
        await this.syncCost(investment.id)
      }
      return snapshot
    })
  }

  private static async unlinkRow(tx: Transaction): Promise<void> {
    const category = tx.originalCategory || tx.category
    await db.transactions.update(tx.id, {
      category,
      accounting: accountingKind({ type: tx.type, category, accounting: undefined }),
      sourceEntityType: undefined,
      sourceEntityId: undefined,
      originalCategory: undefined,
    })
  }

  /**
   * Delete a holding.
   *  - 'keep':  the holding goes; its entries stay in Transactions. Expenses you
   *             linked go back to their old category; entries made here keep
   *             theirs (and show up as "not linked" so they can be re-attached).
   *  - 'all':   the holding AND its entries go; linked expenses are deleted too
   *             and every account balance is restored.
   */
  static async deleteHolding(investmentId: string, mode: 'keep' | 'all'): Promise<DeleteSnapshot | null> {
    return run(async () => {
      const investment = await db.investments.get(investmentId)
      if (!investment) return null
      const entries = await db.transactions.where('sourceEntityId').equals(investmentId).toArray()
      const owned = entries.filter(t => t.sourceEntityType === 'investment')
      const snapshot: DeleteSnapshot = { investment: { ...investment }, entries: owned.map(t => ({ ...t })) }
      for (const tx of owned) {
        if (mode === 'all') await MoneyMovementService.reverse(tx.id)
        else if (tx.originalCategory !== undefined) await this.unlinkRow(tx)
        else await db.transactions.update(tx.id, { sourceEntityType: undefined, sourceEntityId: undefined })
      }
      await db.investments.delete(investmentId)
      await db.systemLogs.add({
        id: generateUUID(),
        timestamp: new Date().toISOString(),
        type: 'system',
        description: mode === 'all'
          ? `Deleted investment ${investment.name} and ${owned.length} linked ${owned.length === 1 ? 'entry' : 'entries'}`
          : `Deleted investment ${investment.name}; ${owned.length} ${owned.length === 1 ? 'entry stays' : 'entries stay'} in Transactions`,
        amount: 0,
      })
      return snapshot
    })
  }

  /** Undo for removeEntry / deleteHolding. Balances follow via AccountBalanceService. */
  static async restore(snapshot: DeleteSnapshot): Promise<void> {
    await run(async () => {
      await db.investments.put(snapshot.investment)
      await db.transactions.bulkPut(snapshot.entries)
      await this.syncCost(snapshot.investment.id)
    })
  }

  // ---------------------------------------------------------------------------
  // One-time / idempotent data repair (runs on every start; cheap and safe)
  // ---------------------------------------------------------------------------

  static async normalize(): Promise<{ changed: number }> {
    let changed = 0
    await db.transaction('rw', [db.transactions, db.investments, db.customCategories, db.plannedPayments, db.templates], async () => {
      // 1) Old income category "Investment" -> "Investment returns".
      const oldIncome = await db.transactions
        .filter(t => t.type === 'income' && (t.category ?? '').trim().toLowerCase() === 'investment' && !t.sourceEntityType)
        .toArray()
      for (const t of oldIncome) {
        await db.transactions.update(t.id, { category: INVESTMENT_RETURN_CATEGORY, accounting: 'investment_return' })
        changed++
      }
      await db.plannedPayments
        .filter(p => p.type === 'income' && (p.category ?? '').trim().toLowerCase() === 'investment')
        .modify({ category: INVESTMENT_RETURN_CATEGORY })
      await db.templates
        .filter(t => t.type === 'income' && (t.category ?? '').trim().toLowerCase() === 'investment')
        .modify({ category: INVESTMENT_RETURN_CATEGORY })
      const customs = await db.customCategories.toArray()
      const hasNew = customs.some(c => c.type === 'income' && c.name.trim().toLowerCase() === 'investment returns')
      for (const c of customs) {
        if (c.type === 'income' && c.name.trim().toLowerCase() === 'investment' && !hasNew) {
          await db.customCategories.update(c.id, { name: INVESTMENT_RETURN_CATEGORY })
        }
      }

      // 2) Attach each holding's funding expense and fix its derived cost.
      const investments = await db.investments.toArray()
      for (const inv of investments) {
        if (inv.transactionId) {
          const tx = await db.transactions.get(inv.transactionId)
          if (tx && tx.type === 'expense' && !tx.sourceEntityType) {
            await db.transactions.update(tx.id, {
              originalCategory: tx.category === INVESTMENT_EXPENSE_CATEGORY ? undefined : tx.category,
              category: INVESTMENT_EXPENSE_CATEGORY,
              accounting: 'investment',
              sourceEntityType: 'investment',
              sourceEntityId: inv.id,
            })
            changed++
          }
        }
        if (inv.openingCost === undefined) {
          const owned = await db.transactions.where('sourceEntityId').equals(inv.id).toArray()
          const linkedBuys = owned.filter(t => isOwnedBy(t, inv.id) && isInvestmentBuy(t)).reduce((s, t) => s + Math.abs(t.amount), 0)
          const legacyCost = (Number(inv.buyPrice) || 0) * (Number(inv.quantity) || 0)
          await db.investments.update(inv.id, { openingCost: round2(Math.max(0, legacyCost - linkedBuys)) })
          changed++
        }
      }
    })
    if (typeof window !== 'undefined') migrateCategoryPrefs()
    await this.refreshFixedIncome()
    return { changed }
  }
}

/** Rename "Investment" in the locally stored category preferences. */
function migrateCategoryPrefs() {
  try {
    const hiddenKey = 'pennyflow-hidden-categories'
    const hidden = JSON.parse(localStorage.getItem(hiddenKey) || 'null')
    if (Array.isArray(hidden) && hidden.includes('Investment')) {
      localStorage.setItem(hiddenKey, JSON.stringify(hidden.map((h: string) => (h === 'Investment' ? INVESTMENT_RETURN_CATEGORY : h))))
    }
    const defKey = 'pennyflow-default-category'
    const defs = JSON.parse(localStorage.getItem(defKey) || 'null')
    if (defs && typeof defs === 'object' && defs.income === 'Investment') {
      localStorage.setItem(defKey, JSON.stringify({ ...defs, income: INVESTMENT_RETURN_CATEGORY }))
    }
  } catch {
    /* preferences are cosmetic; ignore malformed storage */
  }
}

/** Short human line for a sale preview. */
export function describeSale(gain: number): string {
  if (gain > 0) return `${formatCurrency(gain)} profit counts as income. The rest is your own money coming back.`
  if (gain < 0) return `${formatCurrency(-gain)} loss. It is not counted as spending; less of your money simply came back.`
  return 'No profit or loss. The whole amount is your own money coming back.'
}
