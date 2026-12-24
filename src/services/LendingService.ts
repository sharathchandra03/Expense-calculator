/**
 * LendingService
 *
 * Turns lending/borrowing events into real money movements (ledger transaction
 * + account balance via MoneyMovementService) AND keeps a per-record history so
 * every borrower has a proper timeline of what was lent, repaid and changed.
 *
 *   Lent    : giving money out is an EXPENSE, getting it back is INCOME.
 *   Borrowed: receiving money is INCOME, paying it back is an EXPENSE.
 *
 * Always call these inside a Dexie transaction that includes
 * LendingService.TABLES so the record, history, transaction and balance all
 * succeed or fail together.
 */

import { db, generateUUID, type Lending, type LendingEntry, type LendingEntryKind } from '@/db/schema'
import { MoneyMovementService } from '@/services/MoneyMovementService'
import { formatCurrency } from '@/lib/utils'

export type LendingKind = 'lent' | 'borrowed'

export const LENDING_CATEGORY: Record<LendingKind, string> = {
  lent: 'Lending',
  borrowed: 'Borrowing',
}

type Direction = 'principal' | 'repayment'

/** Which way the money flows for each history entry kind. */
const DIRECTION: Record<LendingEntryKind, Direction> = {
  initial: 'principal',
  increase: 'principal',
  repayment: 'repayment',
  settlement: 'repayment',
  decrease: 'repayment',
  rate_change: 'repayment', // never moves money
}

const localYMD = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const localHM = (d: Date) =>
  `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
const round2 = (n: number) => Math.round(n * 100) / 100

export interface LendingSummary {
  /** Everything lent/borrowed: original amount plus increases, minus reductions. */
  total: number
  /** PRINCIPAL paid back so far (repayments and the settlement). */
  repaid: number
  /** Interest paid so far (income if you lent, a cost if you borrowed). */
  interestPaid: number
  /** Principal forgiven when settling for less. */
  writtenOff: number
  outstanding: number
  /** 0-100, on principal */
  progress: number
  lastRepayment: LendingEntry | null
}

export interface InterestSummary {
  /** Interest earned/charged since the start, up to the date asked. */
  accrued: number
  /** Interest already paid. */
  paid: number
  /** Unpaid interest right now. */
  due: number
}

/** How a payment is split. Both parts are positive amounts that add up to the payment. */
export interface PaymentSplit {
  principal: number
  interest: number
}

/** An entry with its money parts resolved (old entries have no stored split). */
type Resolved = LendingEntry & { principal: number; interest: number; forgiven: number; before: number }

const DAY_MS = 86_400_000
const dayOf = (value: string | undefined): Date | null => {
  if (!value) return null
  const d = new Date(`${value.slice(0, 10)}T00:00:00`)
  return Number.isNaN(d.getTime()) ? null : d
}

export class LendingService {
  /** Tables a surrounding db.transaction must include. */
  static get TABLES() {
    return [db.lending, db.accounts, db.assets, db.transactions, db.systemLogs, db.debts]
  }

  /** Whether money leaves (expense) or arrives (income) for a given entry kind. */
  static entryTxnType(kind: LendingKind, entry: LendingEntryKind): 'income' | 'expense' {
    return this.txnType(kind, DIRECTION[entry])
  }

  static txnType(kind: LendingKind, direction: Direction): 'income' | 'expense' {
    const principalIsExpense = kind === 'lent'
    if (direction === 'principal') return principalIsExpense ? 'expense' : 'income'
    return principalIsExpense ? 'income' : 'expense'
  }

  /** Short sentence describing what will be recorded, for UI hints. */
  static describeImpact(kind: LendingKind, direction: Direction, amount: number): string {
    const type = this.txnType(kind, direction)
    return `Records ${formatCurrency(Math.abs(amount))} as ${type === 'expense' ? 'an expense' : 'income'} in "${LENDING_CATEGORY[kind]}".`
  }

  private static describe(kind: LendingKind, entry: LendingEntryKind, contact: string, note?: string, split?: PaymentSplit): string {
    const base = {
      initial: kind === 'lent' ? `Lent to ${contact}` : `Borrowed from ${contact}`,
      increase: kind === 'lent' ? `Lent more to ${contact}` : `Borrowed more from ${contact}`,
      decrease: kind === 'lent' ? `Lending reduced for ${contact}` : `Borrowing reduced for ${contact}`,
      repayment: kind === 'lent' ? `Repayment received from ${contact}` : `Repaid to ${contact}`,
      settlement: kind === 'lent' ? `Settled with ${contact}` : `Settled with ${contact}`,
      rate_change: `Interest rate changed for ${contact}`,
    }[entry]
    const parts = split && split.interest > 0
      ? split.principal > 0 ? ` (${formatCurrency(split.interest)} interest)` : ' (interest only)'
      : ''
    return note ? `${base}${parts} - ${note}` : `${base}${parts}`
  }

  /** Annual % for a record (rates entered per month are x12). */
  static annualRate(rec: Pick<Lending, 'interestRate' | 'ratePeriod'>): number {
    const r = Number(rec.interestRate) || 0
    return rec.ratePeriod === 'month' ? r * 12 : r
  }

  /** "2% a month (24% a year)" / "12% a year". */
  static rateLabel(rec: Pick<Lending, 'interestRate' | 'ratePeriod' | 'interestType'>): string {
    if (rec.interestType === 'none' || !(rec.interestRate > 0)) return 'No interest'
    const kind = rec.interestType === 'compound' ? 'compound' : 'simple'
    const r = +Number(rec.interestRate).toFixed(2)
    return rec.ratePeriod === 'month'
      ? `${r}% a month (${+(r * 12).toFixed(2)}% a year), ${kind}`
      : `${r}% a year, ${kind}`
  }

  /** Interest for one month on `principal` at the record's terms (preview text). */
  static monthlyInterest(principal: number, annualPct: number, type: Lending['interestType']): number {
    if (type === 'none' || !(annualPct > 0) || !(principal > 0)) return 0
    const r = annualPct / 100
    return round2(type === 'compound' ? principal * (Math.pow(1 + r / 12, 1) - 1) : principal * r / 12)
  }

  static startDate(rec: Pick<Lending, 'startDate' | 'createdAt'>): string {
    return (rec.startDate || rec.createdAt || '').slice(0, 10)
  }

  /**
   * Replays the history in date order and resolves each entry's principal /
   * interest parts (old entries without a stored split count as principal,
   * except a settlement paying more than the principal left: the extra was
   * interest).
   */
  private static resolve(rec: Lending): Resolved[] {
    const out: Resolved[] = []
    let balance = 0
    for (const e of this.timeline(rec)) {
      const before = balance
      let principal = 0, interest = 0, forgiven = 0
      if (e.kind === 'initial') balance = e.amount
      else if (e.kind === 'increase') balance = round2(balance + e.amount)
      else if (e.kind === 'decrease') balance = Math.max(0, round2(balance - e.amount))
      else if (e.kind === 'repayment') {
        principal = e.principalPart ?? e.amount
        interest = e.interestPart ?? 0
        balance = Math.max(0, round2(balance - principal))
      } else if (e.kind === 'settlement') {
        principal = e.principalPart ?? Math.min(e.amount, before)
        interest = e.interestPart ?? Math.max(0, round2(e.amount - before))
        forgiven = e.writtenOff ?? (e.principalPart === undefined ? Math.max(0, round2(before - e.amount)) : 0)
        balance = 0
      }
      out.push({ ...e, balanceAfter: e.kind === 'rate_change' ? balance : balance, principal: round2(principal), interest: round2(interest), forgiven: round2(forgiven), before })
    }
    return out
  }

  /**
   * THE interest calculation for every screen.
   * Interest accrues day by day on the principal outstanding, at the rate in
   * force on each day (rate changes apply from their date, never backwards):
   *   simple   : principal x annual rate x days / 365
   *   compound : principal x ((1 + rate/12)^(days/30.4375) - 1)  (monthly)
   * Payments reduce the principal from their own date.
   */
  static interestSummary(rec: Lending, asOf: Date = new Date()): InterestSummary {
    const entries = this.resolve(rec)
    const paid = round2(entries.reduce((s, e) => s + e.interest, 0))
    const firstChange = entries.find(e => e.kind === 'rate_change')
    let annual = firstChange?.fromAnnualRate ?? this.annualRate(rec)
    let type: Lending['interestType'] = firstChange?.fromType ?? rec.interestType
    const end = new Date(asOf.getFullYear(), asOf.getMonth(), asOf.getDate())
    let cursor = dayOf(this.startDate(rec))
    let principal = 0
    let accrued = 0
    const accrue = (to: Date) => {
      if (!cursor || principal <= 0 || type === 'none' || !(annual > 0)) return
      const stop = to.getTime() < end.getTime() ? to : end
      const days = Math.max(0, Math.round((stop.getTime() - cursor.getTime()) / DAY_MS))
      if (days === 0) return
      const r = annual / 100
      accrued += type === 'compound'
        ? principal * (Math.pow(1 + r / 12, days / 30.4375) - 1)
        : principal * r * (days / 365)
    }
    for (const e of entries) {
      const at = e.kind === 'initial' ? (dayOf(this.startDate(rec)) ?? dayOf(e.date)) : dayOf(e.date)
      if (at && cursor && at.getTime() > cursor.getTime()) {
        accrue(at)
        cursor = at.getTime() < end.getTime() ? at : end
      }
      if (e.kind === 'rate_change') {
        annual = e.toAnnualRate ?? annual
        type = e.toType ?? type
      } else {
        principal = e.balanceAfter
      }
      if (e.kind === 'settlement') break
    }
    if (rec.status !== 'paid') accrue(end)
    accrued = round2(accrued)
    const due = rec.status === 'paid' ? 0 : round2(Math.max(0, accrued - paid))
    return { accrued, paid, due }
  }

  /** Unpaid interest right now (0 when settled or no interest). */
  static accruedInterest(rec: Lending, asOf: Date = new Date()): number {
    if (rec.interestType === 'none' && !(rec.history ?? []).some(e => e.kind === 'rate_change')) return 0
    return this.interestSummary(rec, asOf).due
  }

  /**
   * Default split for a payment: interest due first, then principal (standard
   * loan rule). Anything above principal + interest due is treated as interest.
   */
  static defaultSplit(rec: Lending, amount: number, asOf: Date = new Date()): PaymentSplit {
    const value = round2(Math.max(0, amount))
    const outstanding = Number(rec.amount) || 0
    const due = this.accruedInterest(rec, asOf)
    if (outstanding <= 0 && due <= 0) return { principal: value, interest: 0 }
    const interest = Math.min(value, due)
    const principal = Math.min(round2(value - interest), outstanding)
    return { principal: round2(principal), interest: round2(value - principal) }
  }

  /**
   * Record one event on a lending record: moves the money (when an account is
   * given), updates the outstanding principal / status, and appends a history
   * entry. Returns the new entry.
   *
   * Repayments/settlements are split into principal + interest: by `split`
   * when given (the user chose), otherwise interest due first.
   */
  static async record(params: {
    recordId: string
    kind: LendingKind
    contact: string
    event: LendingEntryKind
    amount: number
    /** When set, a ledger transaction is created and this account's balance moves. */
    accountId?: string
    note?: string
    /** YYYY-MM-DD the money actually moved. Defaults to today. */
    date?: string
    /** repayment / settlement only: how much is principal vs interest. */
    split?: PaymentSplit
    /** Extra fields to save on the record at the same time (name, rate, dates...). */
    patch?: Partial<Lending>
  }): Promise<LendingEntry> {
    const { recordId, kind, contact, event, accountId, note, patch } = params
    const amount = round2(Math.abs(params.amount))
    if (event === 'rate_change') throw new Error('Use changeTerms() for rate changes')

    const rec = await db.lending.get(recordId)
    if (!rec) throw new Error('Lending record not found')

    const now = new Date()
    const date = params.date && dayOf(params.date) ? params.date.slice(0, 10) : localYMD(now)
    const asOf = dayOf(date) ?? now
    const current = Number(rec.amount) || 0
    const paysBack = event === 'repayment' || event === 'settlement'

    let split: PaymentSplit = { principal: amount, interest: 0 }
    if (paysBack) {
      if (params.split) {
        split = { principal: round2(Math.max(0, params.split.principal)), interest: round2(Math.max(0, params.split.interest)) }
        if (Math.abs(split.principal + split.interest - amount) > 0.01) throw new Error('Principal and interest must add up to the payment')
        if (split.principal > current + 0.004 && current > 0) throw new Error('Principal part is more than what is outstanding')
      } else {
        split = this.defaultSplit(rec, amount, asOf)
      }
    }

    let balanceAfter = current
    if (event === 'initial') balanceAfter = amount
    else if (event === 'increase') balanceAfter = round2(current + amount)
    else if (event === 'decrease') balanceAfter = Math.max(0, round2(current - amount))
    else if (event === 'repayment') balanceAfter = Math.max(0, round2(current - split.principal))
    else if (event === 'settlement') balanceAfter = 0
    const writtenOff = event === 'settlement' ? Math.max(0, round2(current - split.principal)) : 0

    let transactionId: string | undefined
    if (accountId && amount > 0) {
      const res = await MoneyMovementService.apply({
        ...(paysBack && split.interest > 0 ? { principalAmount: split.principal, interestAmount: split.interest } : {}),
        accountId,
        type: this.entryTxnType(kind, event),
        amount,
        category: LENDING_CATEGORY[kind],
        accounting: kind === 'lent' ? 'lending_principal' : 'borrowing_principal',
        sourceEntityType: 'lending',
        sourceEntityId: recordId,
        description: this.describe(kind, event, contact, note, split),
        logType: 'lending',
        tags: ['lending'],
        date,
      })
      transactionId = res.transactionId
    }

    const entry: LendingEntry = {
      id: generateUUID(),
      kind: event,
      date,
      time: date === localYMD(now) ? localHM(now) : undefined,
      amount,
      balanceAfter,
      accountId,
      transactionId,
      note: note || undefined,
      createdAt: now.toISOString(),
      ...(paysBack ? { principalPart: split.principal, interestPart: split.interest } : {}),
      ...(writtenOff > 0 ? { writtenOff } : {}),
    }

    const update: Partial<Lending> = { ...(patch ?? {}), history: [...(rec.history ?? []), entry] }
    if (event === 'initial' && !rec.startDate) update.startDate = date
    if (event === 'settlement') {
      update.status = 'paid'
      update.amount = 0
    } else if (event !== 'initial') {
      update.amount = balanceAfter
      // An interest-only payment keeps the loan open even when principal is 0.
      update.status = balanceAfter <= 0 && event !== 'increase' ? 'paid' : 'active'
    }
    await db.lending.update(recordId, update)
    await this.syncDebt(recordId, event === 'settlement' ? 0 : balanceAfter, event)
    return entry
  }

  /** Keep a Debt Planner debt that mirrors this record in step with it. */
  private static async syncDebt(recordId: string, remaining: number, event: LendingEntryKind) {
    if (event === 'initial' || event === 'rate_change') return
    const debt = await db.debts.filter(d => d.lendingId === recordId).first()
    if (debt) await db.debts.update(debt.id, { balance: remaining, status: remaining <= 0 ? 'paid' : 'active' })
  }

  /**
   * Change rate / period / type FROM a date (default today). Past interest is
   * kept: a rate_change entry marks when the new terms start.
   */
  static async changeTerms(recordId: string, terms: { interestRate: number; ratePeriod: 'month' | 'year'; interestType: Lending['interestType'] }, date?: string): Promise<boolean> {
    const rec = await db.lending.get(recordId)
    if (!rec) throw new Error('Lending record not found')
    const fromAnnualRate = this.annualRate(rec)
    const toAnnualRate = this.annualRate(terms)
    const fromType = rec.interestType
    const toType = terms.interestType
    const sameRate = Math.abs(fromAnnualRate - toAnnualRate) < 1e-9 || (fromType === 'none' && toType === 'none')
    if (sameRate && fromType === toType) {
      if (rec.ratePeriod !== terms.ratePeriod) await db.lending.update(recordId, { ratePeriod: terms.ratePeriod, interestRate: terms.interestRate })
      return false
    }
    const now = new Date()
    const when = date && dayOf(date) ? date.slice(0, 10) : localYMD(now)
    const entry: LendingEntry = {
      id: generateUUID(), kind: 'rate_change', date: when, amount: 0, balanceAfter: Number(rec.amount) || 0,
      createdAt: now.toISOString(), fromAnnualRate, toAnnualRate, fromType, toType,
    }
    await db.lending.update(recordId, {
      interestRate: toType === 'none' ? 0 : terms.interestRate,
      ratePeriod: terms.ratePeriod,
      interestType: toType,
      history: [...(rec.history ?? []), entry],
    })
    return true
  }

  /**
   * Remove a history entry: reverses its ledger transaction (restoring the
   * account balance) and rebuilds principal / status from what is left. The
   * starting entry cannot be removed; delete the whole record instead.
   */
  static async removeEntry(recordId: string, entryId: string): Promise<void> {
    const rec = await db.lending.get(recordId)
    if (!rec) return
    const entry = (rec.history ?? []).find(e => e.id === entryId)
    if (!entry || entry.kind === 'initial') return

    if (entry.transactionId) await MoneyMovementService.reverse(entry.transactionId)

    // Use the full timeline (so legacy records gain a real starting entry), minus the removed one.
    const remaining = this.timeline(rec)
      .filter(e => e.id !== entryId)
      .map(e => (e.id === 'derived-initial' ? { ...e, id: generateUUID() } : e))
    const rebuilt = this.recomputeBalances(remaining)
    const last = rebuilt[rebuilt.length - 1]
    const settled = rebuilt.some(e => e.kind === 'settlement')
    const amount = last ? last.balanceAfter : 0
    const update: Partial<Lending> = {
      amount,
      status: settled || (amount <= 0 && rebuilt.some(e => e.kind === 'repayment')) ? 'paid' : 'active',
      history: rebuilt,
    }
    // Undo a rate change: go back to the terms before it (only if it was the latest).
    if (entry.kind === 'rate_change') {
      const later = rebuilt.some(e => e.kind === 'rate_change' && e.createdAt > entry.createdAt)
      if (!later && entry.fromType) {
        const back = entry.fromAnnualRate ?? 0
        update.interestType = entry.fromType
        update.interestRate = rec.ratePeriod === 'month' ? round2(back / 12) : back
      }
    }
    await db.lending.update(recordId, update)
    const debt = await db.debts.filter(d => d.lendingId === recordId).first()
    if (debt) await db.debts.update(debt.id, { balance: update.status === 'paid' ? 0 : amount, status: update.status === 'paid' ? 'paid' : 'active' })
  }

  /**
   * Delete a whole record AND reverse every ledger transaction its history
   * created, so account balances and reports go back to how they were.
   */
  static async removeRecord(recordId: string): Promise<number> {
    let reversed = 0
    await db.transaction('rw', this.TABLES, async () => {
      const rec = await db.lending.get(recordId)
      if (!rec) return
      for (const entry of rec.history ?? []) {
        if (!entry.transactionId) continue
        await MoneyMovementService.reverse(entry.transactionId)
        reversed += 1
      }
      await db.lending.delete(recordId)
    })
    return reversed
  }

  /** Re-derive each entry's running balance after a removal. */
  private static recomputeBalances(entries: LendingEntry[]): LendingEntry[] {
    let balance = 0
    return this.sortEntries(entries).map(e => {
      if (e.kind === 'initial') balance = e.amount
      else if (e.kind === 'increase') balance = round2(balance + e.amount)
      else if (e.kind === 'decrease') balance = Math.max(0, round2(balance - e.amount))
      else if (e.kind === 'repayment') balance = Math.max(0, round2(balance - (e.principalPart ?? e.amount)))
      else if (e.kind === 'settlement') balance = 0
      return { ...e, balanceAfter: balance }
    })
  }

  private static sortEntries(entries: LendingEntry[]): LendingEntry[] {
    return [...entries].sort((a, b) => {
      if (a.kind === 'initial' && b.kind !== 'initial') return -1
      if (b.kind === 'initial' && a.kind !== 'initial') return 1
      return (a.date || '').localeCompare(b.date || '') || a.createdAt.localeCompare(b.createdAt)
    })
  }

  /**
   * Chronological history including a derived starting entry for records that
   * were created before history tracking existed.
   */
  static timeline(rec: Lending): LendingEntry[] {
    const entries = [...(rec.history ?? [])]
    if (!entries.some(e => e.kind === 'initial')) {
      const reduced = entries.filter(e => e.kind === 'repayment' || e.kind === 'decrease').reduce((s, e) => s + (e.principalPart ?? e.amount), 0)
      const increased = entries.filter(e => e.kind === 'increase').reduce((s, e) => s + e.amount, 0)
      const start = round2((Number(rec.amount) || 0) + reduced - increased)
      entries.push({
        id: 'derived-initial',
        kind: 'initial',
        date: this.startDate(rec),
        amount: Math.max(0, start),
        balanceAfter: Math.max(0, start),
        createdAt: rec.createdAt || '',
      })
    }
    return this.sortEntries(entries)
  }

  /** Principal / interest / write-off of each entry (old entries resolved). */
  static entryParts(rec: Lending): Map<string, { principal: number; interest: number; forgiven: number }> {
    return new Map(this.resolve(rec).map(e => [e.id, { principal: e.principal, interest: e.interest, forgiven: e.forgiven }]))
  }

  static summarize(rec: Lending): LendingSummary {
    const entries = this.resolve(rec)
    const sum = (kinds: LendingEntryKind[], pick: (e: Resolved) => number) =>
      entries.filter(e => kinds.includes(e.kind)).reduce((s, e) => s + pick(e), 0)
    const total = Math.max(0, round2(sum(['initial', 'increase'], e => e.amount) - sum(['decrease'], e => e.amount)))
    const repaid = round2(sum(['repayment', 'settlement'], e => e.principal))
    const interestPaid = round2(sum(['repayment', 'settlement'], e => e.interest))
    const writtenOff = round2(sum(['settlement'], e => e.forgiven))
    const outstanding = rec.status === 'paid' ? 0 : Number(rec.amount) || 0
    const progress = rec.status === 'paid' ? 100 : total > 0 ? Math.min(100, (repaid / total) * 100) : 0
    const lastRepayment = [...entries].reverse().find(e => e.kind === 'repayment' || e.kind === 'settlement') ?? null
    return { total, repaid, interestPaid, writtenOff, outstanding, progress, lastRepayment }
  }
}
