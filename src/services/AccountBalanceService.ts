/**
 * AccountBalanceService: the single source of truth for account balances.
 *
 *   balance = openingBalance + Σ(effect of every transaction on that account)
 *
 * where an expense lowers the balance and income raises it (a transfer is an
 * expense leg on the "from" account and an income leg on the "to" account).
 *
 * Because balances are DERIVED, they can never drift: no matter which screen
 * adds, edits, moves or deletes a transaction, `recompute()` brings every
 * account back to the correct figure. Editing an account's balance by hand
 * moves its opening balance instead, so later transactions keep adding up.
 *
 * Credit cards use the same formula on "available credit":
 *   openingBalance = available credit when you started tracking
 *   card spend (expense) lowers available credit = you owe more
 *   paying the bill (a transfer bank → card) raises it again = you owe less
 *   outstanding (what you owe) = creditLimit − available
 *
 * Bank-connected accounts (Account Aggregator imports) keep the balance the
 * bank reports, so they are never recomputed here.
 */
import { db, syncAccountToAsset, type Account, type Transaction } from '@/db/schema'

export const balanceEffect = (t: Pick<Transaction, 'type' | 'amount'>) =>
  t.type === 'expense' ? -Math.abs(t.amount) : Math.abs(t.amount)

export const isCard = (a: Pick<Account, 'type'>) => a.type === 'card'

/** What you owe on a card right now (0 for other accounts). */
export const cardOutstanding = (a: Account) =>
  isCard(a) ? Math.max(0, (a.creditLimit ?? 0) - (a.balance || 0)) : 0

/** Money you actually have: cash, bank and wallets (not cards, not investments). */
export const ownMoney = (accounts: Account[]) =>
  accounts.filter(a => a.type === 'cash' || a.type === 'bank' || a.type === 'wallet').reduce((s, a) => s + (a.balance || 0), 0)

export const totalCardDues = (accounts: Account[]) => accounts.reduce((s, a) => s + cardOutstanding(a), 0)

/**
 * The value an account adds to net worth: money held counts in full, a card
 * counts as minus what you owe on it (its unused limit is not your money).
 */
export const netWorthValue = (a: Account) => (isCard(a) ? -cardOutstanding(a) : Number(a.balance) || 0)

const isManaged = (a: Account) => !a.linkedAccountId
const round2 = (n: number) => Math.round(n * 100) / 100
const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function withHistory(acc: Account, balance: number) {
  const history = Array.isArray(acc.balanceHistory) ? [...acc.balanceHistory] : []
  const t = today()
  const i = history.findIndex(h => h.date === t)
  if (i >= 0) history[i] = { date: t, balance }
  else history.push({ date: t, balance })
  return history.slice(-400)
}

let running: Promise<void> | null = null
let rerun = false

export class AccountBalanceService {
  static readonly TABLES = [db.accounts, db.transactions, db.assets]

  /** Sum of transaction effects per account id. */
  private static async effects(): Promise<Map<string, number>> {
    const m = new Map<string, number>()
    await db.transactions.each(t => {
      if (!t.accountId) return
      m.set(t.accountId, (m.get(t.accountId) ?? 0) + balanceEffect(t))
    })
    return m
  }

  /**
   * Bring every managed account to openingBalance + Σ effects. Accounts that
   * predate this logic get an opening balance that preserves what they show
   * today, so nothing jumps on upgrade. Safe to call any time; concurrent
   * calls are coalesced.
   */
  static recompute(): Promise<void> {
    if (running) { rerun = true; return running }
    running = (async () => {
      try {
        do {
          rerun = false
          await db.transaction('rw', AccountBalanceService.TABLES, async () => {
            const fx = await AccountBalanceService.effects()
            const accounts = await db.accounts.toArray()
            for (const acc of accounts) {
              if (!isManaged(acc)) continue
              const sum = fx.get(acc.id) ?? 0
              if (typeof acc.openingBalance !== 'number' || Number.isNaN(acc.openingBalance)) {
                await db.accounts.update(acc.id, { openingBalance: round2((acc.balance || 0) - sum) })
                continue
              }
              const target = round2(acc.openingBalance + sum)
              if (Math.abs(target - (acc.balance || 0)) > 0.004) {
                await db.accounts.update(acc.id, { balance: target, balanceHistory: withHistory(acc, target) })
                await syncAccountToAsset(acc.name, target)
              }
            }
          })
        } while (rerun)
      } finally {
        running = null
      }
    })()
    return running
  }

  /**
   * Set what an account (or a card's available credit) is worth right now,
   * e.g. after the user corrects it to match their bank app. Moves the
   * opening balance so existing and future transactions still add up.
   */
  static async setBalance(accountId: string, target: number): Promise<void> {
    await db.transaction('rw', AccountBalanceService.TABLES, async () => {
      const acc = await db.accounts.get(accountId)
      if (!acc) return
      let sum = 0
      await db.transactions.each(t => { if (t.accountId === accountId) sum += balanceEffect(t) })
      const value = round2(target)
      await db.accounts.update(accountId, {
        balance: value,
        openingBalance: isManaged(acc) ? round2(value - sum) : acc.openingBalance,
        balanceHistory: withHistory(acc, value),
      })
      await syncAccountToAsset(acc.name, value)
    })
  }

  /** Keep balances correct whenever transactions change (call once at app start). */
  static watch(): () => void {
    let timer: ReturnType<typeof setTimeout> | null = null
    const schedule = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => { void AccountBalanceService.recompute().catch(err => console.error('[balances]', err)) }, 250)
    }
    // Dexie table hooks fire for every add/update/delete, from any screen.
    const t = db.transactions
    const onCreate = () => { schedule() }
    const onUpdate = () => { schedule() }
    const onDelete = () => { schedule() }
    t.hook('creating', onCreate)
    t.hook('updating', onUpdate)
    t.hook('deleting', onDelete)
    schedule()
    return () => {
      t.hook('creating').unsubscribe(onCreate)
      t.hook('updating').unsubscribe(onUpdate)
      t.hook('deleting').unsubscribe(onDelete)
      if (timer) clearTimeout(timer)
    }
  }
}
