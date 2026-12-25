import Dexie from 'dexie'
import {
  db,
  generateUUID,
  syncAccountToAsset,
  type Account,
  type Transaction,
} from '@/db/schema'
import { cardOutstanding } from '@/services/AccountBalanceService'
import { localDateKey, localTimeKey } from '@/lib/planned-payment-schedule'

export interface CreateTransferInput {
  fromAccountId: string
  toAccountId: string
  amount: number
  date?: string
  time?: string
  description?: string
  tags?: string[]
  /** Attachment photo, stored on the outgoing leg only so it shows once. */
  receiptImage?: string
}

const TABLES = [db.transactions, db.accounts, db.assets, db.systemLogs]

/** Always re-reads the account so sequential adjustments never use a stale balance. */
async function adjustManaged(snapshot: Account | undefined, delta: number) {
  if (!snapshot) return
  const account = await db.accounts.get(snapshot.id)
  if (!account || account.linkedAccountId) return
  const balance = Math.round((account.balance + delta) * 100) / 100
  await db.accounts.update(account.id, { balance })
  await syncAccountToAsset(account.name, balance)
}

function validate(from: Account | undefined, to: Account | undefined, amount: number) {
  if (!from || !to) throw new Error('Choose two valid accounts.')
  if (from.id === to.id) throw new Error('Choose two different accounts.')
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter an amount greater than zero.')
  if (from.type !== 'card' && !from.linkedAccountId && from.balance < amount) {
    throw new Error(`${from.name} does not have enough available money.`)
  }
  if (to.type === 'card') {
    const due = cardOutstanding(to)
    if (due <= 0) throw new Error(`${to.name} has no amount due.`)
    if (amount > due + 0.004) throw new Error(`Payment cannot exceed the card due.`)
  }
}

export class TransferService {
  static readonly TABLES = TABLES

  static async create(input: CreateTransferInput): Promise<{ movementId: string; expenseId: string; incomeId: string }> {
    const run = async () => {
      const [from, to] = await Promise.all([
        db.accounts.get(input.fromAccountId),
        db.accounts.get(input.toAccountId),
      ])
      const amount = Math.round(Math.abs(input.amount) * 100) / 100
      validate(from, to, amount)

      const movementId = generateUUID()
      const expenseId = generateUUID()
      const incomeId = generateUUID()
      const date = input.date || localDateKey()
      const time = input.time || localTimeKey()
      const cardPayment = to!.type === 'card'
      const description = input.description?.trim()
        || (cardPayment ? `${to!.name} bill payment` : `Transfer ${from!.name} → ${to!.name}`)
      const accounting = cardPayment ? 'card_bill_payment' as const : 'transfer_own' as const

      const outgoing: Transaction = {
        id: expenseId,
        movementId,
        contraTransactionId: incomeId,
        date,
        time,
        type: 'expense',
        category: 'Transfer',
        accounting,
        amount,
        accountId: from!.id,
        description,
        isRecurring: false,
        source: 'manual',
        tags: input.tags?.length ? input.tags : undefined,
        receiptImage: input.receiptImage || undefined,
      }
      const incoming: Transaction = {
        id: incomeId,
        movementId,
        contraTransactionId: expenseId,
        date,
        time,
        type: 'income',
        category: 'Transfer',
        accounting,
        amount,
        accountId: to!.id,
        description,
        isRecurring: false,
        source: 'manual',
        tags: input.tags?.length ? input.tags : undefined,
      }

      await db.transactions.bulkAdd([outgoing, incoming])
      await adjustManaged(from, -amount)
      await adjustManaged(to, amount)
      await db.systemLogs.add({
        id: generateUUID(),
        timestamp: new Date().toISOString(),
        type: 'transaction',
        description,
        amount: 0,
      })
      return { movementId, expenseId, incomeId }
    }

    if (Dexie.currentTransaction) return run()
    return db.transaction('rw', TABLES, run)
  }

  /**
   * Turn an expense you already recorded (money left a bank/cash account) into
   * a payment of a card bill. The paying account is not changed again; only
   * the card's due goes down. The pair then behaves like any bill payment.
   */
  static async linkExpenseAsCardPayment(transactionId: string, cardAccountId: string): Promise<void> {
    await db.transaction('rw', TABLES, async () => {
      const [tx, card] = await Promise.all([db.transactions.get(transactionId), db.accounts.get(cardAccountId)])
      if (!tx || tx.type !== 'expense') throw new Error('That expense no longer exists.')
      if (tx.sourceEntityType || tx.plannedPaymentId || tx.movementId) throw new Error('This expense already belongs to another feature.')
      if (!card || card.type !== 'card') throw new Error('Choose a valid card.')
      if (tx.accountId === card.id) throw new Error('This expense is already on the card.')
      const amount = Math.round(Math.abs(tx.amount) * 100) / 100
      const due = cardOutstanding(card)
      if (due <= 0) throw new Error(`${card.name} has no amount due.`)
      if (amount > due + 0.004) throw new Error(`This expense is more than the ${card.name} due.`)
      const movementId = generateUUID()
      const incomeId = generateUUID()
      await db.transactions.update(tx.id, {
        movementId, contraTransactionId: incomeId, accounting: 'card_bill_payment',
        originalCategory: tx.category, category: 'Transfer',
      })
      await db.transactions.add({
        id: incomeId, movementId, contraTransactionId: tx.id, date: tx.date, time: tx.time, type: 'income',
        category: 'Transfer', accounting: 'card_bill_payment', amount, accountId: card.id,
        description: tx.description, isRecurring: false, source: 'manual',
      })
      await adjustManaged(card, amount)
    })
  }

  static async pairFor(transaction: Transaction): Promise<[Transaction, Transaction] | null> {
    let counterpart: Transaction | undefined
    if (transaction.contraTransactionId) counterpart = await db.transactions.get(transaction.contraTransactionId)
    if (!counterpart && transaction.movementId) {
      counterpart = await db.transactions
        .where('movementId')
        .equals(transaction.movementId)
        .filter(row => row.id !== transaction.id)
        .first()
    }
    if (!counterpart && transaction.category === 'Transfer') {
      counterpart = await db.transactions.filter(row =>
        row.id !== transaction.id
        && row.category === 'Transfer'
        && row.type !== transaction.type
        && row.date === transaction.date
        && (row.time ?? '') === (transaction.time ?? '')
        && row.amount === transaction.amount
        && row.description === transaction.description
        && row.accountId !== transaction.accountId,
      ).first()
    }
    if (!counterpart) return null
    return transaction.type === 'expense' ? [transaction, counterpart] : [counterpart, transaction]
  }

  /** Update both legs atomically when either transfer leg is edited. */
  static async updateFromLeg(
    transactionId: string,
    patch: { amount: number; accountId: string; date: string; time?: string; description: string },
  ): Promise<void> {
    await db.transaction('rw', TABLES, async () => {
      const selected = await db.transactions.get(transactionId)
      if (!selected || selected.category !== 'Transfer') throw new Error('Transfer could not be found.')
      const pair = await this.pairFor(selected)
      if (!pair) throw new Error('This legacy transfer is missing its other leg and cannot be edited safely.')
      const [outgoing, incoming] = pair

      const fromId = selected.type === 'expense' ? patch.accountId : outgoing.accountId
      const toId = selected.type === 'income' ? patch.accountId : incoming.accountId
      const [oldFrom, oldTo] = await Promise.all([
        db.accounts.get(outgoing.accountId),
        db.accounts.get(incoming.accountId),
      ])
      const amount = Math.round(Math.abs(patch.amount) * 100) / 100

      // Undo the old pair first, then validate and apply the edited pair against
      // the restored balances. Connected balances remain provider-authoritative.
      await adjustManaged(oldFrom, outgoing.amount)
      await adjustManaged(oldTo, -incoming.amount)
      const [nextFrom, nextTo] = await Promise.all([db.accounts.get(fromId), db.accounts.get(toId)])
      validate(nextFrom, nextTo, amount)
      const movementId = outgoing.movementId || incoming.movementId || generateUUID()
      const accounting = nextTo!.type === 'card' ? 'card_bill_payment' as const : 'transfer_own' as const
      const description = patch.description.trim() || `Transfer ${nextFrom!.name} → ${nextTo!.name}`

      await db.transactions.update(outgoing.id, {
        movementId,
        contraTransactionId: incoming.id,
        amount,
        accountId: fromId,
        date: patch.date,
        time: patch.time,
        description,
        accounting,
      })
      await db.transactions.update(incoming.id, {
        movementId,
        contraTransactionId: outgoing.id,
        amount,
        accountId: toId,
        date: patch.date,
        time: patch.time,
        description,
        accounting,
      })
      await adjustManaged(nextFrom, -amount)
      await adjustManaged(nextTo, amount)
    })
  }
}
