import type { Account, Asset, DebtRecord, Goal, Investment, Lending, Transaction } from '@/db/schema'

const transactionEffect = (transaction: Pick<Transaction, 'type' | 'amount'>) =>
  transaction.type === 'expense' ? -Math.abs(transaction.amount) : Math.abs(transaction.amount)

export interface WealthHistoryInput {
  accounts: Account[]
  transactions: Transaction[]
  assets: Asset[]
  investments: Investment[]
  lending: Lending[]
  goals?: Goal[]
  debts?: DebtRecord[]
}

export interface WealthHistoryPoint {
  date: string
  value: number
}

const DAY_MS = 86_400_000

const toYMD = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

const fromYMD = (date: string) => new Date(`${date}T00:00:00`)

const validDateKey = (date?: string): date is string =>
  Boolean(date && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(fromYMD(date).getTime()))

const round2 = (value: number) => Math.round(value * 100) / 100

/**
 * Builds the net-worth timeline used by the Accounts screen.
 *
 * Account and asset snapshots are preferred because they preserve manual balance
 * corrections. Legacy accounts without snapshots are reconstructed from their
 * opening balance and ledger entries. Holdings without valuation history use the
 * best historical information available in their existing records.
 */
export class WealthHistoryService {
  static earliestKnownDate(input: WealthHistoryInput, fallback = toYMD(new Date())): string {
    const dates: string[] = []

    input.transactions.forEach(tx => {
      if (validDateKey(tx.date)) dates.push(tx.date)
    })
    input.accounts.forEach(account => {
      account.balanceHistory?.forEach(entry => {
        if (validDateKey(entry.date)) dates.push(entry.date)
      })
    })
    input.assets.forEach(asset => {
      asset.valuationHistory?.forEach(entry => {
        if (validDateKey(entry.date)) dates.push(entry.date)
      })
    })
    input.investments.forEach(investment => {
      if (validDateKey(investment.purchaseDate)) dates.push(investment.purchaseDate)
    })
    input.lending.forEach(record => {
      if (validDateKey(record.createdAt)) dates.push(record.createdAt)
      record.history?.forEach(entry => {
        if (validDateKey(entry.date)) dates.push(entry.date)
      })
    })
    input.goals?.forEach(goal => {
      goal.contributions?.forEach(entry => { if (validDateKey(entry.date)) dates.push(entry.date) })
    })
    input.debts?.forEach(debt => {
      if (validDateKey(debt.createdAt.slice(0, 10))) dates.push(debt.createdAt.slice(0, 10))
      debt.payments?.forEach(payment => { if (validDateKey(payment.date)) dates.push(payment.date) })
    })

    return dates.sort()[0] ?? fallback
  }

  static buildSeries(
    input: WealthHistoryInput,
    startDate: string,
    endDate: string,
    maxPoints = 100,
  ): WealthHistoryPoint[] {
    let start = fromYMD(startDate)
    let end = fromYMD(endDate)
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return []
    if (start > end) [start, end] = [end, start]

    const transactionsByAccount = new Map<string, Transaction[]>()
    input.transactions.forEach(tx => {
      const list = transactionsByAccount.get(tx.accountId) ?? []
      list.push(tx)
      transactionsByAccount.set(tx.accountId, list)
    })
    transactionsByAccount.forEach(list => list.sort((a, b) => a.date.localeCompare(b.date)))

    const accountNames = new Set(input.accounts.map(account => account.name.trim().toLowerCase()))
    const spanDays = Math.max(0, Math.round((end.getTime() - start.getTime()) / DAY_MS))
    const stepDays = Math.max(1, Math.ceil(spanDays / Math.max(1, maxPoints - 1)))
    const points: WealthHistoryPoint[] = []

    const wealthAt = (date: string) => {
      let accountsValue = 0
      let cardDues = 0

      input.accounts.forEach(account => {
        const balance = this.accountBalanceAt(account, transactionsByAccount.get(account.id) ?? [], date)
        if (account.type === 'card') {
          cardDues += Math.max(0, (Number(account.creditLimit) || 0) - balance)
        } else {
          accountsValue += balance
        }
      })

      const otherAssets = input.assets
        .filter(asset => !accountNames.has(asset.name.trim().toLowerCase()))
        .reduce((sum, asset) => sum + this.assetValueAt(asset, date), 0)

      const investments = input.investments.reduce((sum, investment) => {
        if (validDateKey(investment.purchaseDate) && investment.purchaseDate > date) return sum
        return sum + (Number(investment.currentValue) || 0)
      }, 0)

      let lent = 0
      let borrowed = 0
      input.lending.forEach(record => {
        const balance = this.lendingBalanceAt(record, date)
        if (record.type === 'lent') lent += balance
        else borrowed += balance
      })

      const goalSavings = (input.goals ?? [])
        .filter(goal => Boolean(goal.fundingAccountId))
        .reduce((sum, goal) => sum + (goal.contributions ?? [])
          .filter(entry => entry.date <= date)
          .reduce((total, entry) => total + entry.amount, 0), 0)
      const lendingIds = new Set(input.lending.filter(record => record.type === 'borrowed').map(record => record.id))
      const standaloneDebts = (input.debts ?? []).reduce((sum, debt) => {
        if (debt.lendingId && lendingIds.has(debt.lendingId)) return sum
        const created = debt.createdAt.slice(0, 10)
        if (validDateKey(created) && date < created) return sum
        const paidAfterDate = (debt.payments ?? [])
          .filter(payment => payment.date > date)
          .reduce((total, payment) => total + payment.principal, 0)
        return sum + Math.max(0, debt.balance + paidAfterDate)
      }, 0)
      const cardCredits = input.accounts.reduce((sum, account) => {
        if (account.type !== 'card') return sum
        const balance = this.accountBalanceAt(account, transactionsByAccount.get(account.id) ?? [], date)
        return sum + Math.max(0, balance - (Number(account.creditLimit) || 0))
      }, 0)

      return round2(accountsValue + otherAssets + investments + lent + goalSavings + cardCredits - borrowed - standaloneDebts - cardDues)
    }

    for (let cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + stepDays)) {
      const date = toYMD(cursor)
      points.push({ date, value: wealthAt(date) })
    }

    const finalDate = toYMD(end)
    if (points.at(-1)?.date !== finalDate) points.push({ date: finalDate, value: wealthAt(finalDate) })

    return points
  }

  private static accountBalanceAt(account: Account, transactions: Transaction[], date: string): number {
    const history = [...(account.balanceHistory ?? [])]
      .filter(entry => validDateKey(entry.date) && Number.isFinite(Number(entry.balance)))
      .sort((a, b) => a.date.localeCompare(b.date))

    if (history.length > 0) {
      // A first snapshot is also the best available account-creation boundary.
      // Do not project a newly added account backwards into older wealth totals.
      if (date < history[0].date) return 0
      const latest = history.reduce<typeof history[number] | undefined>(
        (match, entry) => (entry.date <= date ? entry : match),
        undefined,
      )
      return Number(latest?.balance) || 0
    }

    // Legacy records may not have snapshots. Reconstruct their opening balance
    // and apply only entries that had happened by this date.
    const allEffects = transactions.reduce((sum, tx) => sum + transactionEffect(tx), 0)
    const opening = Number.isFinite(Number(account.openingBalance))
      ? Number(account.openingBalance)
      : (Number(account.balance) || 0) - allEffects
    const effectsAtDate = transactions.reduce(
      (sum, tx) => (tx.date <= date ? sum + transactionEffect(tx) : sum),
      0,
    )
    return round2(opening + effectsAtDate)
  }

  private static assetValueAt(asset: Asset, date: string): number {
    const history = [...(asset.valuationHistory ?? [])]
      .filter(entry => validDateKey(entry.date) && Number.isFinite(Number(entry.value)))
      .sort((a, b) => a.date.localeCompare(b.date))

    if (history.length === 0) return Number(asset.balance) || 0
    if (date < history[0].date) return 0

    const latest = history.reduce<typeof history[number] | undefined>(
      (match, entry) => (entry.date <= date ? entry : match),
      undefined,
    )
    return Number(latest?.value) || 0
  }

  private static lendingBalanceAt(record: Lending, date: string): number {
    if (validDateKey(record.createdAt) && date < record.createdAt) return 0

    const history = [...(record.history ?? [])]
      .filter(entry => validDateKey(entry.date) && Number.isFinite(Number(entry.balanceAfter)))
      .sort((a, b) => {
        const byDate = a.date.localeCompare(b.date)
        return byDate || a.createdAt.localeCompare(b.createdAt)
      })

    const latest = history.reduce<typeof history[number] | undefined>(
      (match, entry) => (entry.date <= date ? entry : match),
      undefined,
    )
    if (latest) return Math.max(0, Number(latest.balanceAfter) || 0)

    // A paid legacy record without a timeline has no recoverable settlement date.
    // Keeping it at zero avoids contradicting the app-wide current net-worth total.
    if (record.status === 'paid' && history.length === 0) return 0
    return Math.max(0, Number(record.amount) || 0)
  }
}
