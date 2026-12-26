/**
 * BillService: every change to a bill goes through here, so the ledger,
 * account balances and the bill itself always stay in step.
 *
 *  - pay():        one real expense in Transactions, account balance moves,
 *                  payment saved in the bill's history. Recurring bills roll
 *                  to the next due date; one-time bills become paid.
 *  - undoPayment(): reverses that exact transaction and puts the bill back.
 *  - remove():     deletes the bill but keeps its past payments as normal
 *                  expenses (they stay editable in Transactions).
 */
import { db, generateUUID, type Bill, type BillPayment } from '@/db/schema'
import { MoneyMovementService } from '@/services/MoneyMovementService'
import { isValidDateKey, localDateKey } from '@/lib/planned-payment-schedule'
import { billPayments, nextDueDate, type BillRepeat } from '@/lib/bill-schedule'

export interface BillDraft {
  title: string
  amount: number
  dueDate: string
  category: string
  repeat: BillRepeat
  /** Account normally used to pay this bill (optional). */
  accountId?: string
}

export class BillError extends Error {}

const TABLES = () => [db.bills, db.accounts, db.assets, db.transactions, db.systemLogs]
const MAX_AMOUNT = 1e10

export function validateBillDraft(draft: BillDraft): string | null {
  if (!draft.title.trim()) return 'Give the bill a name.'
  if (draft.title.trim().length > 80) return 'Keep the name under 80 characters.'
  if (!Number.isFinite(draft.amount) || draft.amount <= 0) return 'Enter an amount above zero.'
  if (draft.amount > MAX_AMOUNT) return 'That amount is too large.'
  if (!isValidDateKey(draft.dueDate)) return 'Choose a valid due date.'
  if (!['none', 'monthly', 'yearly'].includes(draft.repeat)) return 'Choose how often it repeats.'
  return null
}

const round2 = (n: number) => Math.round(n * 100) / 100

export class BillService {
  static async create(draft: BillDraft): Promise<string> {
    const problem = validateBillDraft(draft)
    if (problem) throw new BillError(problem)
    const id = generateUUID()
    await db.bills.add({
      id,
      title: draft.title.trim(),
      amount: round2(draft.amount),
      dueDate: draft.dueDate,
      category: draft.category || 'Other',
      isPaid: false,
      isRecurring: draft.repeat !== 'none',
      recurrenceRule: draft.repeat === 'none' ? undefined : draft.repeat,
      anchorDate: draft.repeat === 'none' ? undefined : draft.dueDate,
      accountId: draft.accountId || undefined,
      payments: [],
    })
    return id
  }

  /** Edits details. Past payments keep the amount they were paid at. */
  static async update(id: string, draft: BillDraft): Promise<void> {
    const problem = validateBillDraft(draft)
    if (problem) throw new BillError(problem)
    await db.transaction('rw', [db.bills], async () => {
      const bill = await db.bills.get(id)
      if (!bill) throw new BillError('This bill no longer exists.')
      const recurring = draft.repeat !== 'none'
      const scheduleChanged = bill.dueDate !== draft.dueDate || (bill.recurrenceRule ?? 'none') !== draft.repeat
      await db.bills.update(id, {
        title: draft.title.trim(),
        amount: round2(draft.amount),
        dueDate: draft.dueDate,
        category: draft.category || 'Other',
        isRecurring: recurring,
        recurrenceRule: recurring ? draft.repeat as 'monthly' | 'yearly' : undefined,
        anchorDate: recurring ? (scheduleChanged ? draft.dueDate : (bill.anchorDate ?? draft.dueDate)) : undefined,
        accountId: draft.accountId || undefined,
      })
    })
  }

  static async pay(id: string, accountId: string, paidOn = localDateKey()): Promise<{ transactionId: string; nextDue: string | null }> {
    if (!accountId) throw new BillError('Choose the account that paid this bill.')
    if (!isValidDateKey(paidOn)) throw new BillError('Choose a valid payment date.')
    let result = { transactionId: '', nextDue: null as string | null }
    await db.transaction('rw', TABLES(), async () => {
      const bill = await db.bills.get(id)
      if (!bill) throw new BillError('This bill no longer exists.')
      if (bill.isPaid) throw new BillError('This bill is already paid.')
      if (!(bill.amount > 0)) throw new BillError('This bill has no amount.')
      const moved = await MoneyMovementService.apply({
        accountId,
        type: 'expense',
        amount: bill.amount,
        category: bill.category,
        accounting: 'expense',
        sourceEntityType: 'bill',
        sourceEntityId: bill.id,
        description: `Bill payment: ${bill.title}`,
        logType: 'bill',
        date: paidOn,
        tags: ['bill'],
      })
      const payment: BillPayment = {
        transactionId: moved.transactionId,
        dueDate: bill.dueDate,
        amount: bill.amount,
        accountId,
        paidOn,
        paidAt: new Date().toISOString(),
      }
      const payments = [...billPayments(bill), payment]
      const next = nextDueDate(bill)
      if (next) {
        await db.bills.update(bill.id, {
          dueDate: next,
          anchorDate: bill.anchorDate ?? bill.dueDate,
          isPaid: false,
          accountId,
          payments,
          paymentTransactionId: undefined,
          paidAt: undefined,
        })
      } else {
        await db.bills.update(bill.id, {
          isPaid: true,
          accountId,
          payments,
          paymentTransactionId: moved.transactionId,
          paidAt: payment.paidAt,
        })
      }
      result = { transactionId: moved.transactionId, nextDue: next }
    })
    return result
  }

  /**
   * Reverses one payment (the latest by default): removes its transaction,
   * restores the account and, for the latest payment, puts the bill back to
   * the due date it settled.
   */
  static async undoPayment(id: string, transactionId?: string): Promise<void> {
    await db.transaction('rw', TABLES(), async () => {
      const bill = await db.bills.get(id)
      if (!bill) throw new BillError('This bill no longer exists.')
      const payments = billPayments(bill)
      if (!payments.length) throw new BillError('There is no payment to undo.')
      const target = transactionId ? payments.find(p => p.transactionId === transactionId) : payments[payments.length - 1]
      if (!target) throw new BillError('That payment was not found.')
      const isLatest = target === payments[payments.length - 1]
      await MoneyMovementService.reverse(target.transactionId)
      const rest = payments.filter(p => p !== target)
      const patch: Partial<Bill> = { payments: rest }
      if (isLatest) {
        if (bill.isRecurring) patch.dueDate = target.dueDate
        patch.isPaid = false
        patch.paymentTransactionId = undefined
        patch.paidAt = undefined
      }
      await db.bills.update(bill.id, patch)
    })
  }

  /** Deletes the bill. Its past payments stay in Transactions as normal expenses. Returns a snapshot for undo. */
  static async remove(id: string): Promise<Bill | null> {
    let snapshot: Bill | null = null
    await db.transaction('rw', [db.bills, db.transactions], async () => {
      const bill = await db.bills.get(id)
      if (!bill) return
      snapshot = bill
      for (const p of billPayments(bill)) {
        const tx = await db.transactions.get(p.transactionId)
        if (tx && tx.sourceEntityType === 'bill' && tx.sourceEntityId === bill.id) {
          await db.transactions.update(tx.id, { sourceEntityType: undefined, sourceEntityId: undefined })
        }
      }
      await db.bills.delete(id)
    })
    return snapshot
  }

  /** Brings a deleted bill back and re-links the payments that still exist. */
  static async restore(bill: Bill): Promise<void> {
    await db.transaction('rw', [db.bills, db.transactions], async () => {
      const kept: BillPayment[] = []
      for (const p of billPayments(bill)) {
        const tx = await db.transactions.get(p.transactionId)
        if (!tx) continue
        await db.transactions.update(tx.id, { sourceEntityType: 'bill', sourceEntityId: bill.id })
        kept.push(p)
      }
      const legacyGone = bill.paymentTransactionId && !kept.some(p => p.transactionId === bill.paymentTransactionId)
      await db.bills.put({
        ...bill,
        payments: kept,
        ...(legacyGone ? { isPaid: false, paymentTransactionId: undefined, paidAt: undefined } : {}),
      })
    })
  }
}
