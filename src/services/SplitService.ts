/**
 * SplitService
 *
 * Shared bills between you and other people, connected to the real ledger.
 *
 *  - You paid the bill  -> one real expense for the FULL amount leaves your
 *    account. Each friend's share becomes money owed to you. When a friend
 *    pays you back it is booked as a reimbursement, which cancels part of that
 *    expense instead of looking like new income.
 *  - A friend paid      -> your own share is owed to them. Nothing is booked
 *    until you pay them; then the payment is your expense.
 *
 * All writes happen in one Dexie transaction and every ledger row is linked to
 * the split so it can be reversed exactly.
 */
import { db, generateUUID, type SplitExpense, type SplitParticipant } from '@/db/schema'
import { MoneyMovementService } from '@/services/MoneyMovementService'
import { localDateKey } from '@/lib/planned-payment-schedule'

export type SplitMode = 'equal' | 'custom' | 'percentage' | 'shares'

export const SELF_NAME = 'You'
const SELF_NAMES = new Set(['you', 'me', 'self', 'myself'])

export const isSelf = (name: string) => SELF_NAMES.has(name.trim().toLowerCase())
export const personKey = (name: string) => name.trim().toLowerCase()

export interface SplitPersonInput {
  name: string
  /** Exact amount (custom), percent (percentage) or weight (shares). Ignored for equal. */
  input?: number
}

export interface ShareResult {
  /** Amount per person, in the same order as the input. */
  amounts: number[]
  error?: string
}

const cents = (value: number) => Math.round(value * 100)

/** Spread leftover cents one by one so shares always add up to the exact total. */
function distribute(totalCents: number, weights: number[]): number[] {
  const weightSum = weights.reduce((sum, w) => sum + w, 0)
  if (weightSum <= 0) return weights.map(() => 0)
  const raw = weights.map(w => (totalCents * w) / weightSum)
  const floors = raw.map(Math.floor)
  let remainder = totalCents - floors.reduce((sum, v) => sum + v, 0)
  const order = raw
    .map((value, index) => ({ index, frac: value - Math.floor(value) }))
    .sort((a, b) => b.frac - a.frac || a.index - b.index)
  for (const { index } of order) {
    if (remainder <= 0) break
    floors[index] += 1
    remainder -= 1
  }
  return floors
}

export function computeShares(mode: SplitMode, total: number, people: SplitPersonInput[]): ShareResult {
  const totalCents = cents(total)
  if (!(total > 0)) return { amounts: people.map(() => 0), error: 'Enter the bill amount.' }
  if (people.length === 0) return { amounts: [], error: 'Add at least one person.' }

  if (mode === 'equal') {
    return { amounts: distribute(totalCents, people.map(() => 1)).map(v => v / 100) }
  }
  if (mode === 'shares') {
    const weights = people.map(p => p.input ?? 0)
    if (weights.some(w => w < 0) || weights.every(w => w === 0)) {
      return { amounts: people.map(() => 0), error: 'Give each person at least one share.' }
    }
    return { amounts: distribute(totalCents, weights).map(v => v / 100) }
  }
  if (mode === 'percentage') {
    const percents = people.map(p => p.input ?? 0)
    const sum = percents.reduce((a, b) => a + b, 0)
    if (percents.some(p => p < 0)) return { amounts: people.map(() => 0), error: 'Percentages cannot be negative.' }
    if (Math.abs(sum - 100) > 0.01) {
      return { amounts: people.map(() => 0), error: `Percentages add up to ${Math.round(sum * 100) / 100}%. They must total 100%.` }
    }
    return { amounts: distribute(totalCents, percents).map(v => v / 100) }
  }
  // custom: exact amounts
  const exact = people.map(p => cents(p.input ?? 0))
  const sum = exact.reduce((a, b) => a + b, 0)
  if (exact.some(v => v < 0)) return { amounts: people.map(() => 0), error: 'Amounts cannot be negative.' }
  if (sum !== totalCents) {
    const diff = (totalCents - sum) / 100
    return {
      amounts: exact.map(v => v / 100),
      error: diff > 0 ? `${diff.toFixed(2)} still to assign.` : `${(-diff).toFixed(2)} over the bill amount.`,
    }
  }
  return { amounts: exact.map(v => v / 100) }
}

/* ───────────────────────────── Balances ───────────────────────────── */

export interface PersonBalance {
  name: string
  /** Positive: they owe you. Negative: you owe them. */
  net: number
  openSplits: number
}

export interface SplitTotals {
  owedToYou: number
  youOwe: number
  net: number
  people: PersonBalance[]
}

const round2 = (value: number) => Math.round(value * 100) / 100

export function computeBalances(splits: SplitExpense[]): SplitTotals {
  const map = new Map<string, PersonBalance>()
  const add = (name: string, delta: number) => {
    const key = personKey(name)
    const entry = map.get(key) ?? { name: name.trim(), net: 0, openSplits: 0 }
    entry.net = round2(entry.net + delta)
    entry.openSplits += 1
    map.set(key, entry)
  }
  for (const split of splits) {
    const youPaid = isSelf(split.paidBy)
    for (const p of split.participants) {
      if (p.settled || personKey(p.name) === personKey(split.paidBy)) continue
      if (youPaid && !isSelf(p.name)) add(p.name, p.amount)
      else if (!youPaid && isSelf(p.name)) add(split.paidBy, -p.amount)
      // Two other people squaring up between themselves does not involve you.
    }
  }
  const people = [...map.values()].filter(p => Math.abs(p.net) > 0.004 || p.openSplits > 0)
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net))
  const owedToYou = round2(people.filter(p => p.net > 0).reduce((s, p) => s + p.net, 0))
  const youOwe = round2(-people.filter(p => p.net < 0).reduce((s, p) => s + p.net, 0))
  return { owedToYou, youOwe, net: round2(owedToYou - youOwe), people }
}

export interface PersonHistoryItem {
  splitId: string
  description: string
  date: string
  amount: number
  /** 'owes-you' = they owe you this share, 'you-owe' = you owe them. */
  direction: 'owes-you' | 'you-owe'
  settled: boolean
  settledAt?: string
  participantName: string
}

export function historyFor(name: string, splits: SplitExpense[]): PersonHistoryItem[] {
  const key = personKey(name)
  const out: PersonHistoryItem[] = []
  for (const split of splits) {
    const youPaid = isSelf(split.paidBy)
    for (const p of split.participants) {
      if (personKey(p.name) === personKey(split.paidBy)) continue
      const involvesThem = youPaid ? personKey(p.name) === key : (isSelf(p.name) && personKey(split.paidBy) === key)
      if (!involvesThem) continue
      out.push({
        splitId: split.id,
        description: split.description || split.notes || 'Shared bill',
        date: split.date || split.createdAt.slice(0, 10),
        amount: p.amount,
        direction: youPaid ? 'owes-you' : 'you-owe',
        settled: p.settled,
        settledAt: p.settledAt,
        participantName: p.name,
      })
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date))
}

/** Names already used, for quick-pick chips (people from earlier splits). */
export function knownPeople(splits: SplitExpense[], extra: string[] = []): string[] {
  const seen = new Map<string, string>()
  for (const name of [...splits.flatMap(s => [s.paidBy, ...s.participants.map(p => p.name)]), ...extra]) {
    const trimmed = name.trim()
    if (trimmed && !isSelf(trimmed) && !seen.has(personKey(trimmed))) seen.set(personKey(trimmed), trimmed)
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b))
}

/* ───────────────────────────── Writes ───────────────────────────── */

const TABLES = () => [db.splits, db.transactions, db.accounts, db.assets, db.systemLogs]

export interface NewSplitDraft {
  description: string
  total: number
  date?: string
  category?: string
  paidBy: string
  /** Account the bill was paid from, when you paid. Omit to not touch any account. */
  accountId?: string
  mode: SplitMode
  /** Everyone sharing the bill (include "You" if you took part). */
  people: SplitPersonInput[]
  notes?: string
}

export class SplitError extends Error {}

export class SplitService {
  static async create(draft: NewSplitDraft): Promise<string> {
    const description = draft.description.trim()
    if (!description) throw new SplitError('Say what the bill was for.')
    const paidBy = draft.paidBy.trim() || SELF_NAME
    const names = draft.people.map(p => p.name.trim()).filter(Boolean)
    if (new Set(names.map(personKey)).size !== names.length) throw new SplitError('Each person can only be added once.')

    const result = computeShares(draft.mode, draft.total, draft.people.map(p => ({ ...p, name: p.name.trim() })))
    if (result.error) throw new SplitError(result.error)
    if (!draft.people.some(p => personKey(p.name) !== personKey(paidBy))) {
      throw new SplitError('Add at least one person other than the payer.')
    }

    const splitId = generateUUID()
    const date = draft.date || localDateKey()
    const youPaid = isSelf(paidBy)

    await db.transaction('rw', TABLES(), async () => {
      let transactionId = ''
      if (youPaid && draft.accountId) {
        const moved = await MoneyMovementService.apply({
          accountId: draft.accountId,
          type: 'expense',
          amount: draft.total,
          category: draft.category || 'Shared bills',
          accounting: 'expense',
          sourceEntityType: 'split',
          sourceEntityId: splitId,
          description: description,
          logType: 'transaction',
          date,
          tags: ['split'],
        })
        transactionId = moved.transactionId
      }

      const participants: SplitParticipant[] = draft.people.map((p, index) => ({
        name: p.name.trim(),
        amount: result.amounts[index],
        // The payer has already paid their own share.
        settled: personKey(p.name) === personKey(paidBy),
        input: draft.mode === 'equal' ? undefined : p.input,
      }))

      await db.splits.add({
        id: splitId,
        transactionId,
        totalAmount: draft.total,
        paidBy,
        splitType: draft.mode,
        participants,
        createdAt: new Date().toISOString(),
        notes: draft.notes?.trim() || undefined,
        description,
        category: draft.category,
        date,
        accountId: youPaid ? draft.accountId : undefined,
      })
    })
    return splitId
  }

  /**
   * Mark one person's share as paid. With an account, the money movement is
   * booked: received from them (reimbursement) or paid by you (your expense).
   */
  static async settle(splitId: string, name: string, accountId?: string): Promise<void> {
    await db.transaction('rw', TABLES(), async () => {
      const split = await db.splits.get(splitId)
      if (!split) throw new SplitError('This split no longer exists.')
      const person = split.participants.find(p => personKey(p.name) === personKey(name))
      if (!person || person.settled) return

      const youPaid = isSelf(split.paidBy)
      let settlementTransactionId: string | undefined

      if (accountId && person.amount > 0) {
        if (youPaid && !isSelf(person.name)) {
          const moved = await MoneyMovementService.apply({
            accountId,
            type: 'income',
            amount: person.amount,
            category: 'Reimbursement',
            accounting: 'reimbursement',
            sourceEntityType: 'split',
            sourceEntityId: split.id,
            description: `${person.name} paid back: ${split.description || 'shared bill'}`,
            logType: 'transaction',
            tags: ['split'],
          })
          settlementTransactionId = moved.transactionId
        } else if (!youPaid && isSelf(person.name)) {
          const moved = await MoneyMovementService.apply({
            accountId,
            type: 'expense',
            amount: person.amount,
            category: split.category || 'Shared bills',
            accounting: 'expense',
            sourceEntityType: 'split',
            sourceEntityId: split.id,
            description: `Paid ${split.paidBy} your share: ${split.description || 'shared bill'}`,
            logType: 'transaction',
            tags: ['split'],
          })
          settlementTransactionId = moved.transactionId
        }
      }

      await db.splits.update(split.id, {
        participants: split.participants.map(p => personKey(p.name) === personKey(name)
          ? {
              ...p,
              settled: true,
              settledAt: new Date().toISOString(),
              settlementTransactionId,
              settlementAccountId: settlementTransactionId ? accountId : undefined,
            }
          : p),
      })
    })
  }

  /** Reopen a settled share and reverse the money it moved. */
  static async unsettle(splitId: string, name: string): Promise<void> {
    await db.transaction('rw', TABLES(), async () => {
      const split = await db.splits.get(splitId)
      if (!split) return
      const person = split.participants.find(p => personKey(p.name) === personKey(name))
      if (!person?.settled || personKey(person.name) === personKey(split.paidBy)) return
      if (person.settlementTransactionId) await MoneyMovementService.reverse(person.settlementTransactionId)
      await db.splits.update(split.id, {
        participants: split.participants.map(p => personKey(p.name) === personKey(name)
          ? { ...p, settled: false, settledAt: undefined, settlementTransactionId: undefined, settlementAccountId: undefined }
          : p),
      })
    })
  }

  /** Delete a split and reverse every ledger row it created. */
  static async remove(splitId: string): Promise<void> {
    await db.transaction('rw', TABLES(), async () => {
      const split = await db.splits.get(splitId)
      if (!split) return
      for (const p of split.participants) {
        if (p.settlementTransactionId) await MoneyMovementService.reverse(p.settlementTransactionId)
      }
      if (split.transactionId) await MoneyMovementService.reverse(split.transactionId)
      await db.splits.delete(splitId)
    })
  }
}
