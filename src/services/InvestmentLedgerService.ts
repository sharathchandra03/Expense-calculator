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
import { localDateKey } from '@/lib/planned-payment-schedule'

export const INVESTMENT_SALE_CATEGORY = 'Investment sale'

const round2 = (n: number) => Math.round(n * 100) / 100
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

type Target = { investmentId: string } | { newHolding: { name: string; type?: Investment['type'] } }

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

  static stats(investment: Investment, transactions: Transaction[]): HoldingStats {
    const entries = this.entriesFor(investment, transactions)
    let buys = 0
    let principalBack = 0
    let returns = 0
    let realisedGain = 0
    for (const t of entries) {
      const kind = entryKind(t)
      if (kind === 'buy' && isInvestmentBuy(t)) buys += Math.abs(t.amount)
      else if (kind === 'return') returns += Math.abs(t.amount)
      else if (kind === 'sale') {
        principalBack += Number(t.principalAmount) || 0
        realisedGain += saleGain(t)
      }
    }
    const opening = Number(investment.openingCost) || 0
    const invested = round2(opening + buys)
    const costBasis = round2(Math.max(0, invested - principalBack))
    const isClosed = investment.status === 'closed'
    const currentValue = isClosed ? 0 : round2(Number(investment.currentValue) || 0)
    return {
      invested,
      costBasis,
      returns: round2(returns),
      realisedGain: round2(realisedGain),
      currentValue,
      unrealisedGain: isClosed ? 0 : round2(currentValue - costBasis),
      isClosed,
      entries,
    }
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
    const { costBasis } = this.stats(investment, owned)
    const quantity = investment.quantity > 0 ? investment.quantity : 1
    await db.investments.update(investmentId, { quantity, buyPrice: round2(costBasis / quantity) })
  }

  private static async resolveTarget(target: Target, date: string, accountId: string, seedName?: string): Promise<Investment> {
    if ('investmentId' in target) {
      const existing = await db.investments.get(target.investmentId)
      if (!existing) throw new InvestmentError('That investment no longer exists')
      return existing
    }
    const name = target.newHolding.name.trim() || seedName || 'Investment'
    const investment: Investment = {
      id: generateUUID(),
      name,
      type: target.newHolding.type ?? InvestmentTrackingService.inferType(name),
      quantity: 1,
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
    await db.investments.update(investment.id, { currentValue: value, currentPrice: value, status: 'open' })
  }

  /** New purchase or top-up paid from an account. Debits the account once. */
  static async buy(input: {
    target: Target
    amount: number
    accountId: string
    date?: string
    time?: string
    description?: string
  }): Promise<{ investmentId: string; transactionId: string }> {
    const amount = round2(Math.abs(Number(input.amount) || 0))
    if (amount <= 0) throw new InvestmentError('Enter an amount greater than zero')
    if (!input.accountId) throw new InvestmentError('Choose the account you paid from')
    const date = input.date || localDateKey()
    return run(async () => {
      const investment = await this.resolveTarget(input.target, date, input.accountId, input.description)
      const description = input.description?.trim() || investment.name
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
    /** Share of the holding sold, 0 < fraction ≤ 1. */
    fraction: number
    accountId: string
    date?: string
    time?: string
  }): Promise<string> {
    if (!(input.fraction > 0)) throw new InvestmentError('Choose how much you sold')
    if (!(Number(input.amountReceived) > 0)) throw new InvestmentError('Enter the amount you received')
    if (!input.accountId) throw new InvestmentError('Choose the account that received the money')
    return run(async () => {
      const investment = await db.investments.get(input.investmentId)
      if (!investment || investment.status === 'closed') throw new InvestmentError('This investment is already fully sold')
      const owned = await db.transactions.where('sourceEntityId').equals(investment.id).toArray()
      const stats = this.stats(investment, owned)
      const sale = this.previewSale(stats, input.amountReceived, input.fraction)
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
        },
      })
      const remaining = full ? 0 : round2(stats.currentValue * (1 - sale.share))
      await db.investments.update(investment.id, {
        currentValue: remaining,
        currentPrice: remaining,
        status: full ? 'closed' : 'open',
      })
      await this.syncCost(investment.id)
      return transactionId
    })
  }

  /** Market value only. Never creates a transaction. */
  static async updateValue(investmentId: string, value: number): Promise<void> {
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
            ...(Number.isFinite(before) ? { currentValue: before, currentPrice: before } : {}),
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
