/**
 * SharedWalletService
 *
 * A shared wallet is a group ledger kept on THIS device (trip, flatmates,
 * event). Members are names you add; nobody is invited, so it is a planning
 * and settling tool, not a live collaboration product.
 *
 * Connected to your real accounts only for the owner's own side:
 *  - owner pays a shared expense  -> real expense for the full amount
 *  - owner pays another member    -> real expense (their share leaving)
 *  - owner receives a settlement  -> reimbursement income (reduces spending)
 * Every ledger row is linked to its wallet entry so deleting the entry
 * reverses it exactly.
 */
import {
  db,
  generateUUID,
  type SharedWallet,
  type SharedWalletExpense,
  type SharedWalletExpenseShare,
  type SharedWalletMember,
} from '@/db/schema'
import { MoneyMovementService } from '@/services/MoneyMovementService'
import { localDateKey } from '@/lib/planned-payment-schedule'

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const TABLES = () => [db.sharedWallets, db.transactions, db.accounts, db.assets, db.systemLogs]

export class WalletError extends Error {}

export interface MemberStat { paid: number; owed: number; settledOut: number; settledIn: number; net: number }
export interface Transfer { from: string; to: string; amount: number }

/** Build an equal split of `amount` across the given member ids (exact to the cent). */
export function equalShares(amount: number, memberIds: string[]): SharedWalletExpenseShare[] {
  if (memberIds.length === 0) return []
  const totalCents = Math.round(amount * 100)
  const base = Math.floor(totalCents / memberIds.length)
  let remainder = totalCents - base * memberIds.length
  return memberIds.map(memberId => {
    const extra = remainder > 0 ? 1 : 0
    remainder -= extra
    return { memberId, amount: (base + extra) / 100, settled: false }
  })
}

export const isSettlement = (e: SharedWalletExpense) => e.kind === 'settlement'

/**
 * paid    = what the member paid out for shared expenses
 * owed    = their share of those expenses
 * net     = paid - owed + settlements they made - settlements they received
 *           (positive: the group owes them, negative: they owe the group)
 */
export function computeMemberStats(wallet: SharedWallet): Record<string, MemberStat> {
  const stats: Record<string, MemberStat> = {}
  for (const m of wallet.members) stats[m.id] = { paid: 0, owed: 0, settledOut: 0, settledIn: 0, net: 0 }

  for (const entry of wallet.transactions) {
    if (isSettlement(entry)) {
      if (stats[entry.paidBy]) stats[entry.paidBy].settledOut += entry.amount
      if (entry.toMemberId && stats[entry.toMemberId]) stats[entry.toMemberId].settledIn += entry.amount
      continue
    }
    if (entry.type !== 'expense') continue
    if (stats[entry.paidBy]) stats[entry.paidBy].paid += entry.amount
    const shares = entry.shares && entry.shares.length > 0 ? entry.shares : equalShares(entry.amount, wallet.members.map(m => m.id))
    for (const share of shares) if (stats[share.memberId]) stats[share.memberId].owed += share.amount
  }
  for (const id of Object.keys(stats)) {
    const s = stats[id]
    s.net = round2(s.paid - s.owed + s.settledOut - s.settledIn)
  }
  return stats
}

/** Fewest-ish payments that square everyone up (biggest creditor vs biggest debtor). */
export function computeSettlements(wallet: SharedWallet): Transfer[] {
  const stats = computeMemberStats(wallet)
  const cred = wallet.members.map(m => ({ id: m.id, net: stats[m.id]?.net ?? 0 })).filter(m => m.net > 0.01).sort((a, b) => b.net - a.net)
  const debt = wallet.members.map(m => ({ id: m.id, net: stats[m.id]?.net ?? 0 })).filter(m => m.net < -0.01).sort((a, b) => a.net - b.net)
  const out: Transfer[] = []
  let ci = 0
  let di = 0
  while (ci < cred.length && di < debt.length) {
    const give = round2(Math.min(cred[ci].net, -debt[di].net))
    if (give > 0) out.push({ from: debt[di].id, to: cred[ci].id, amount: give })
    cred[ci].net = round2(cred[ci].net - give)
    debt[di].net = round2(debt[di].net + give)
    if (cred[ci].net <= 0.01) ci += 1
    if (debt[di].net >= -0.01) di += 1
  }
  return out
}

export const ownerOf = (wallet: SharedWallet): SharedWalletMember | undefined =>
  wallet.members.find(m => m.role === 'owner') ?? wallet.members[0]

export function walletTotals(wallet: SharedWallet) {
  const stats = computeMemberStats(wallet)
  const owner = ownerOf(wallet)
  return {
    spent: round2(wallet.transactions.filter(e => !isSettlement(e) && e.type === 'expense').reduce((s, e) => s + e.amount, 0)),
    yourNet: owner ? stats[owner.id]?.net ?? 0 : 0,
    openTransfers: computeSettlements(wallet).length,
  }
}

const touch = (id: string, patch: Partial<SharedWallet>) =>
  db.sharedWallets.update(id, { ...patch, updatedAt: new Date().toISOString() })

export interface NewWalletExpense {
  description: string
  amount: number
  date?: string
  paidBy: string
  category?: string
  /** Members sharing it. */
  memberIds: string[]
  /** Exact amounts by member id for a custom split; omit for equal. */
  custom?: Record<string, number>
  /** Account used when the wallet owner paid. */
  accountId?: string
}

export class SharedWalletService {
  static async create(input: { name: string; ownerName: string; description?: string; members: string[] }): Promise<string> {
    const name = input.name.trim()
    if (!name) throw new WalletError('Give the wallet a name.')
    const id = generateUUID()
    const seen = new Set<string>()
    const members: SharedWalletMember[] = [{ id: generateUUID(), name: input.ownerName.trim() || 'You', role: 'owner', balance: 0 }]
    seen.add(members[0].name.toLowerCase())
    for (const raw of input.members) {
      const n = raw.trim()
      if (!n || seen.has(n.toLowerCase())) continue
      seen.add(n.toLowerCase())
      members.push({ id: generateUUID(), name: n, role: 'editor', balance: 0 })
    }
    const now = new Date().toISOString()
    await db.sharedWallets.add({
      id, name, inviteCode: id.slice(0, 6).toUpperCase(), description: input.description?.trim() || undefined,
      members, transactions: [], createdAt: now, updatedAt: now, archived: false,
    })
    return id
  }

  static async addMember(walletId: string, name: string): Promise<void> {
    const wallet = await db.sharedWallets.get(walletId)
    if (!wallet) return
    const trimmed = name.trim()
    if (!trimmed) throw new WalletError('Enter a name.')
    if (wallet.members.some(m => m.name.toLowerCase() === trimmed.toLowerCase())) throw new WalletError(`${trimmed} is already in this wallet.`)
    await touch(walletId, { members: [...wallet.members, { id: generateUUID(), name: trimmed, role: 'editor', balance: 0 }] })
  }

  static async removeMember(walletId: string, memberId: string): Promise<void> {
    const wallet = await db.sharedWallets.get(walletId)
    if (!wallet) return
    const used = wallet.transactions.some(e => e.paidBy === memberId || e.toMemberId === memberId || (e.shares ?? []).some(s => s.memberId === memberId))
    if (used) throw new WalletError('This member is part of recorded expenses. Delete those entries first.')
    await touch(walletId, { members: wallet.members.filter(m => m.id !== memberId) })
  }

  static async addExpense(walletId: string, draft: NewWalletExpense): Promise<void> {
    if (!(draft.amount > 0)) throw new WalletError('Enter an amount greater than zero.')
    if (!draft.description.trim()) throw new WalletError('Say what it was for.')
    if (draft.memberIds.length === 0) throw new WalletError('Choose who shares this expense.')

    let shares: SharedWalletExpenseShare[]
    if (draft.custom) {
      shares = draft.memberIds.map(id => ({ memberId: id, amount: round2(draft.custom?.[id] ?? 0), settled: false })).filter(s => s.amount > 0)
      const sum = round2(shares.reduce((s, x) => s + x.amount, 0))
      if (Math.abs(sum - draft.amount) > 0.01) throw new WalletError(`Shares add up to ${sum}, not ${draft.amount}.`)
    } else {
      shares = equalShares(draft.amount, draft.memberIds)
    }

    await db.transaction('rw', TABLES(), async () => {
      const wallet = await db.sharedWallets.get(walletId)
      if (!wallet) throw new WalletError('This wallet no longer exists.')
      if (!wallet.members.some(m => m.id === draft.paidBy)) throw new WalletError('Choose a valid payer.')
      const owner = ownerOf(wallet)
      const entryId = generateUUID()
      let transactionId: string | undefined
      if (owner && draft.paidBy === owner.id && draft.accountId) {
        const moved = await MoneyMovementService.apply({
          accountId: draft.accountId, type: 'expense', amount: draft.amount,
          category: draft.category || 'Shared bills', accounting: 'expense',
          sourceEntityType: 'shared_wallet', sourceEntityId: wallet.id,
          description: `${wallet.name}: ${draft.description.trim()}`, logType: 'transaction',
          date: draft.date, tags: ['shared-wallet'],
        })
        transactionId = moved.transactionId
      }
      const entry: SharedWalletExpense = {
        id: entryId, kind: 'expense', date: draft.date || localDateKey(), description: draft.description.trim(),
        amount: round2(draft.amount), paidBy: draft.paidBy, type: 'expense', category: draft.category,
        splitType: draft.custom ? 'custom' : 'equal', shares, createdAt: new Date().toISOString(),
        transactionId, accountId: transactionId ? draft.accountId : undefined,
      }
      await touch(walletId, { transactions: [entry, ...wallet.transactions] })
    })
  }

  static async recordSettlement(walletId: string, input: { from: string; to: string; amount: number; accountId?: string; date?: string }): Promise<void> {
    const amount = round2(input.amount)
    if (!(amount > 0)) throw new WalletError('Enter an amount greater than zero.')
    if (input.from === input.to) throw new WalletError('Choose two different members.')

    await db.transaction('rw', TABLES(), async () => {
      const wallet = await db.sharedWallets.get(walletId)
      if (!wallet) throw new WalletError('This wallet no longer exists.')
      const from = wallet.members.find(m => m.id === input.from)
      const to = wallet.members.find(m => m.id === input.to)
      if (!from || !to) throw new WalletError('Choose valid members.')
      const owner = ownerOf(wallet)
      let transactionId: string | undefined
      if (input.accountId && owner) {
        if (from.id === owner.id) {
          const moved = await MoneyMovementService.apply({
            accountId: input.accountId, type: 'expense', amount, category: 'Shared bills', accounting: 'expense',
            sourceEntityType: 'shared_wallet', sourceEntityId: wallet.id,
            description: `${wallet.name}: paid ${to.name}`, logType: 'transaction', date: input.date, tags: ['shared-wallet'],
          })
          transactionId = moved.transactionId
        } else if (to.id === owner.id) {
          const moved = await MoneyMovementService.apply({
            accountId: input.accountId, type: 'income', amount, category: 'Reimbursement', accounting: 'reimbursement',
            sourceEntityType: 'shared_wallet', sourceEntityId: wallet.id,
            description: `${wallet.name}: ${from.name} paid you back`, logType: 'transaction', date: input.date, tags: ['shared-wallet'],
          })
          transactionId = moved.transactionId
        }
      }
      const entry: SharedWalletExpense = {
        id: generateUUID(), kind: 'settlement', date: input.date || localDateKey(),
        description: `${from.name} paid ${to.name}`, amount, paidBy: from.id, toMemberId: to.id, type: 'expense',
        createdAt: new Date().toISOString(), transactionId, accountId: transactionId ? input.accountId : undefined,
      }
      await touch(walletId, { transactions: [entry, ...wallet.transactions] })
    })
  }

  /** Delete an entry and reverse any real money it moved. */
  static async removeEntry(walletId: string, entryId: string): Promise<void> {
    await db.transaction('rw', TABLES(), async () => {
      const wallet = await db.sharedWallets.get(walletId)
      const entry = wallet?.transactions.find(e => e.id === entryId)
      if (!wallet || !entry) return
      if (entry.transactionId) await MoneyMovementService.reverse(entry.transactionId)
      await touch(walletId, { transactions: wallet.transactions.filter(e => e.id !== entryId) })
    })
  }

  static async setArchived(walletId: string, archived: boolean): Promise<void> {
    await touch(walletId, { archived })
  }

  /** Delete a whole wallet, reversing every ledger row it created. */
  static async remove(walletId: string): Promise<void> {
    await db.transaction('rw', TABLES(), async () => {
      const wallet = await db.sharedWallets.get(walletId)
      if (!wallet) return
      for (const entry of wallet.transactions) if (entry.transactionId) await MoneyMovementService.reverse(entry.transactionId)
      await db.sharedWallets.delete(walletId)
    })
  }
}
