import { DebtService } from '@/services/DebtService'
import { db, generateUUID, syncAccountToAsset, type PlannedPayment, type Transaction } from '@/db/schema'
import { formatCurrency } from '@/lib/utils'
import {
  advancePlannedDate,
  isPlannedOccurrenceDue,
  isValidDateKey,
  isValidTimeKey,
  localDateKey,
  localTimeKey,
  nextFuturePlannedDate,
  type PlannedRecurrenceRule,
} from '@/lib/planned-payment-schedule'
import { accountingKind } from '@/services/LedgerAccountingService'

// Safety cap so one long-dormant recurring plan cannot flood the ledger in a
// single IndexedDB transaction. A later processor pass continues where it left off.
const MAX_BACKFILL = 366

export interface PlannedPaymentDraft {
  id?: string
  type: 'expense' | 'income'
  amount: number
  category: string
  accountId: string
  date: string
  time?: string
  description: string
  frequency: 'one-time' | 'recurring'
  recurrenceRule?: PlannedRecurrenceRule
  tags?: string[]
  autoExecute: boolean
  /** Loans & Dues auto-pay: each occurrence also pays down this debt. */
  debtId?: string
}

export class PlannedPaymentError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PlannedPaymentError'
  }
}

interface NormalizedDraft extends PlannedPaymentDraft {
  category: string
  accountId: string
  description: string
  tags?: string[]
}

interface OccurrenceResult {
  transactionId: string
  newBalance: number
}

/**
 * CRUD and execution for future cash flow. A plan changes no money until an
 * occurrence is completed. Completion atomically creates a ledger transaction,
 * updates the linked account and asset mirror, writes a timeline event, and
 * advances or completes the plan.
 */
export class PlannedPaymentService {
  private static processing: Promise<number> | null = null

  private static normalizeDraft(draft: PlannedPaymentDraft): NormalizedDraft {
    const amount = Number(draft.amount)
    const category = String(draft.category ?? '').trim()
    const accountId = String(draft.accountId ?? '').trim()
    const description = String(draft.description ?? '').trim()
    const time = draft.time?.trim() || undefined

    if (draft.type !== 'expense' && draft.type !== 'income') {
      throw new PlannedPaymentError('Choose income or expense.')
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new PlannedPaymentError('Enter a valid amount greater than zero.')
    }
    if (!category) throw new PlannedPaymentError('Choose a category.')
    if (!accountId) throw new PlannedPaymentError('Choose an account.')
    if (!isValidDateKey(draft.date)) throw new PlannedPaymentError('Choose a valid payment date.')
    if (time && !isValidTimeKey(time)) throw new PlannedPaymentError('Choose a valid payment time.')
    if (draft.frequency !== 'one-time' && draft.frequency !== 'recurring') {
      throw new PlannedPaymentError('Choose a payment frequency.')
    }
    if (draft.frequency === 'recurring' && !draft.recurrenceRule) {
      throw new PlannedPaymentError('Choose how often this payment repeats.')
    }

    const tags = Array.from(new Set((draft.tags ?? []).map(tag => tag.trim()).filter(Boolean)))
    return {
      ...draft,
      amount,
      category,
      accountId,
      description,
      time,
      recurrenceRule: draft.frequency === 'recurring' ? draft.recurrenceRule : undefined,
      tags: tags.length ? tags : undefined,
      autoExecute: draft.autoExecute ?? true,
    }
  }

  private static executionMessage(error: unknown): string {
    if (error instanceof PlannedPaymentError) return error.message
    return 'Open the plan and check its amount, date, and account.'
  }

  private static assertExecutable(plan: PlannedPayment): void {
    if (!Number.isFinite(plan.amount) || plan.amount <= 0) {
      throw new PlannedPaymentError('Enter a valid amount greater than zero.')
    }
    if (!plan.accountId) throw new PlannedPaymentError('Select an available account before logging this payment.')
    if (!plan.category) throw new PlannedPaymentError('Choose a category before logging this payment.')
    if (!isValidDateKey(plan.date)) throw new PlannedPaymentError('Choose a valid payment date.')
    if (plan.time && !isValidTimeKey(plan.time)) throw new PlannedPaymentError('Choose a valid payment time.')
    if (plan.frequency === 'recurring' && !plan.recurrenceRule) {
      throw new PlannedPaymentError('Choose a recurrence before logging this payment.')
    }
  }

  /** Create a projection. No transaction or balance change happens here. */
  static async create(draft: PlannedPaymentDraft): Promise<string> {
    const value = this.normalizeDraft(draft)
    const id = generateUUID()
    const record: PlannedPayment = {
      id,
      type: value.type,
      category: value.category,
      amount: value.amount,
      accountId: value.accountId,
      date: value.date,
      time: value.time,
      description: value.description,
      frequency: value.frequency,
      recurrenceRule: value.recurrenceRule,
      recurrenceAnchorDate: value.frequency === 'recurring' ? value.date : undefined,
      tags: value.tags,
      autoExecute: value.autoExecute,
      debtId: value.debtId,
      status: 'planned',
      createdAt: new Date().toISOString(),
    }

    await db.transaction('rw', [db.plannedPayments, db.accounts, db.systemLogs], async () => {
      const account = await db.accounts.get(value.accountId)
      if (!account) throw new PlannedPaymentError('That account no longer exists. Choose another account.')

      await db.plannedPayments.add(record)
      await db.systemLogs.add({
        id: generateUUID(),
        timestamp: new Date().toISOString(),
        type: 'system',
        description: `Planned ${value.type}: ${value.description || value.category} (${formatCurrency(value.amount)})`,
      })
    })

    return id
  }

  /** Update the projection only. Existing ledger entries are never rewritten. */
  static async update(id: string, draft: PlannedPaymentDraft): Promise<void> {
    const value = this.normalizeDraft(draft)

    await db.transaction('rw', [db.plannedPayments, db.accounts], async () => {
      const [current, account] = await Promise.all([
        db.plannedPayments.get(id),
        db.accounts.get(value.accountId),
      ])
      if (!current) throw new PlannedPaymentError('This planned payment no longer exists.')
      if (current.status !== 'planned') throw new PlannedPaymentError('A completed payment cannot be edited.')
      if (!account) throw new PlannedPaymentError('That account no longer exists. Choose another account.')

      const keepsAnchor =
        current.frequency === 'recurring' &&
        value.frequency === 'recurring' &&
        current.date === value.date &&
        current.recurrenceRule === value.recurrenceRule

      await db.plannedPayments.update(id, {
        type: value.type,
        category: value.category,
        amount: value.amount,
        accountId: value.accountId,
        date: value.date,
        time: value.time,
        description: value.description,
        frequency: value.frequency,
        recurrenceRule: value.recurrenceRule,
        recurrenceAnchorDate: value.frequency === 'recurring'
          ? (keepsAnchor ? current.recurrenceAnchorDate ?? current.date : value.date)
          : undefined,
        tags: value.tags,
        autoExecute: value.autoExecute,
        lastExecutionError: undefined,
        lastExecutionErrorAt: undefined,
        lastExecutionErrorOccurrence: undefined,
        lastReminderOccurrence: undefined,
      })
    })
  }

  static async remove(id: string): Promise<void> {
    await db.plannedPayments.delete(id)
  }

  /** Cancel a plan without deleting its history. */
  static async cancel(id: string): Promise<void> {
    await db.plannedPayments.update(id, { status: 'cancelled' })
  }

  /**
   * Create one real occurrence. The caller owns the surrounding Dexie
   * transaction, so every side effect rolls back if any one write fails.
   */
  private static async executeOccurrence(
    plan: PlannedPayment,
    transactionDate: string,
    scheduledDate: string,
    transactionTime: string | undefined,
    notify: boolean,
  ): Promise<OccurrenceResult> {
    this.assertExecutable(plan)

    const account = await db.accounts.get(plan.accountId)
    if (!account) throw new PlannedPaymentError('The linked account was deleted. Edit this plan and choose another account.')
    if (!Number.isFinite(account.balance)) {
      throw new PlannedPaymentError('The linked account balance is invalid. Correct the account before logging this payment.')
    }

    // Loans & Dues auto-pay: interest is taken first, the rest reduces the debt,
    // and never more than what is still owed.
    const debt = plan.debtId ? await db.debts.get(plan.debtId) : undefined
    if (plan.debtId && (!debt || debt.balance <= 0)) {
      throw new PlannedPaymentError('This debt is already paid off or was deleted. Turn off auto-pay for it.')
    }
    const split = debt ? DebtService.paymentSplit(debt, plan.amount, transactionDate) : undefined
    const amount = split ? split.pay : plan.amount
    if (!(amount > 0)) throw new PlannedPaymentError('Nothing is left to pay on this debt.')
    const transactionId = generateUUID()
    const transaction: Transaction = {
      id: transactionId,
      date: transactionDate,
      time: transactionTime,
      type: plan.type,
      category: debt ? 'Debt Payment' : plan.category,
      accounting: debt ? 'debt_principal' : accountingKind({ type: plan.type, category: plan.category }),
      source: 'manual',
      sourceEntityType: debt ? 'debt' : 'planned_payment',
      sourceEntityId: debt ? debt.id : plan.id,
      ...(split ? { principalAmount: split.principalPortion, interestAmount: split.interestPortion } : {}),
      amount,
      accountId: plan.accountId,
      description: plan.description,
      tags: plan.tags,
      isRecurring: false,
      isAutoGenerated: true,
      plannedPaymentId: plan.id,
      plannedOccurrenceDate: scheduledDate,
    }
    await db.transactions.add(transaction)

    const delta = plan.type === 'expense' ? -amount : amount
    const newBalance = account.linkedAccountId ? account.balance : account.balance + delta
    if (!account.linkedAccountId) {
      await db.accounts.update(plan.accountId, { balance: newBalance })
      await syncAccountToAsset(account.name, newBalance)
    }

    if (debt && split) {
      await DebtService.recordPayment(debt, split, { date: transactionDate, accountId: plan.accountId, transactionId, note: 'Auto-pay' })
    }
    await db.systemLogs.add({
      id: generateUUID(),
      timestamp: new Date().toISOString(),
      type: 'transaction',
      description: `Planned ${plan.type} executed: ${plan.description || plan.category} (${formatCurrency(amount)})`,
      amount: delta,
    })

    if (notify) {
      await db.notifications.add({
        id: generateUUID(),
        type: 'transaction',
        title: `Planned ${plan.type} logged`,
        message: `${plan.description || plan.category} (${plan.type === 'expense' ? '-' : '+'}${formatCurrency(amount)}) was added to Transactions${account.linkedAccountId ? '; the connected balance stays bank-reported.' : ` and ${account.name} was updated.`}`,
        read: false,
        timestamp: new Date().toISOString(),
      })
    }

    return { transactionId, newBalance }
  }

  /**
   * Log the occurrence represented by `expectedDate`. Matching that date inside
   * the write transaction makes stale UI and rapid double taps no-ops instead
   * of creating duplicate recurring entries.
   */
  static async markDone(id: string, expectedDate: string, now = new Date()): Promise<boolean> {
    return db.transaction(
      'rw',
      [db.plannedPayments, db.transactions, db.accounts, db.assets, db.systemLogs, db.notifications, db.debts, db.lending],
      async () => {
        const plan = await db.plannedPayments.get(id)
        if (!plan || plan.status !== 'planned' || plan.date !== expectedDate) return false

        const scheduledDate = plan.date
        const result = await this.executeOccurrence(
          plan,
          localDateKey(now),
          scheduledDate,
          localTimeKey(now),
          false,
        )

        if (plan.frequency === 'recurring') {
          if (!plan.recurrenceRule) throw new PlannedPaymentError('Choose a recurrence before logging this payment.')
          const anchor = plan.recurrenceAnchorDate ?? plan.date
          const nextDate = nextFuturePlannedDate(plan.date, plan.recurrenceRule, anchor, now)
          await db.plannedPayments.update(id, {
            date: nextDate,
            recurrenceAnchorDate: anchor,
            lastTransactionId: result.transactionId,
            lastExecutionError: undefined,
            lastExecutionErrorAt: undefined,
            lastExecutionErrorOccurrence: undefined,
            lastReminderOccurrence: undefined,
          })
        } else {
          await db.plannedPayments.update(id, {
            status: 'completed',
            completedAt: new Date().toISOString(),
            lastTransactionId: result.transactionId,
            lastExecutionError: undefined,
            lastExecutionErrorAt: undefined,
            lastExecutionErrorOccurrence: undefined,
            lastReminderOccurrence: undefined,
          })
        }

        return true
      },
    )
  }

  private static async recordExecutionFailure(plan: PlannedPayment, error: unknown): Promise<void> {
    const message = this.executionMessage(error)

    try {
      await db.transaction('rw', [db.plannedPayments, db.notifications], async () => {
        const fresh = await db.plannedPayments.get(plan.id)
        if (!fresh || fresh.status !== 'planned' || fresh.date !== plan.date) return

        const alreadyReported =
          fresh.lastExecutionErrorOccurrence === fresh.date &&
          fresh.lastExecutionError === message
        if (alreadyReported) return

        await db.plannedPayments.update(fresh.id, {
          lastExecutionError: message,
          lastExecutionErrorAt: new Date().toISOString(),
          lastExecutionErrorOccurrence: fresh.date,
        })

        await db.notifications.add({
          id: generateUUID(),
          type: 'transaction',
          title: 'Planned payment needs attention',
          message: `${fresh.description || fresh.category} could not be auto-logged. ${message}`,
          read: false,
          timestamp: new Date().toISOString(),
        })
      })
    } catch (recordError) {
      console.error('[planned payments] Could not record execution failure:', recordError)
    }
  }

  /**
   * Process every occurrence due at `now`. Auto-log plans move money; reminder-
   * only plans create one notification for the current scheduled occurrence.
   * Plan state is the idempotency marker, and every occurrence plus the plan
   * advance commits atomically. Calls in the same tab are coalesced; cross-tab
   * calls re-read the plan inside their write transaction before doing any work.
   */
  static processDue(now = new Date()): Promise<number> {
    if (this.processing) return this.processing
    this.processing = this.processDueRun(now).finally(() => { this.processing = null })
    return this.processing
  }

  private static async processDueRun(now: Date): Promise<number> {
    const today = localDateKey(now)
    const all = await db.plannedPayments.toArray()
    const due = all.filter(plan =>
      plan.status === 'planned' &&
      isPlannedOccurrenceDue(plan.date, plan.time, now) &&
      ((plan.autoExecute ?? true) || plan.lastReminderOccurrence !== plan.date),
    )

    let created = 0

    for (const snapshot of due) {
      try {
        const result = await db.transaction(
          'rw',
          [db.plannedPayments, db.transactions, db.accounts, db.assets, db.systemLogs, db.notifications, db.debts, db.lending],
          async () => {
            const plan = await db.plannedPayments.get(snapshot.id)
            if (
              !plan ||
              plan.status !== 'planned' ||
              !isPlannedOccurrenceDue(plan.date, plan.time, now)
            ) return 0

            if (!(plan.autoExecute ?? true)) {
              if (plan.lastReminderOccurrence === plan.date) return 0
              await db.notifications.add({
                id: generateUUID(),
                type: 'transaction',
                title: 'Planned payment due',
                message: `${plan.description || plan.category} (${plan.type === 'expense' ? '-' : '+'}${formatCurrency(plan.amount)}) is due. Open Planned Payments to log it when it happens.`,
                read: false,
                timestamp: new Date().toISOString(),
              })
              await db.plannedPayments.update(plan.id, { lastReminderOccurrence: plan.date })
              return 0
            }

            this.assertExecutable(plan)

            if (plan.frequency === 'recurring') {
              if (!plan.recurrenceRule) throw new PlannedPaymentError('Choose a recurrence before logging this payment.')

              const anchor = plan.recurrenceAnchorDate ?? plan.date
              let cursor = plan.date
              let lastTransactionId: string | undefined
              let count = 0
              let historical = 0

              while (isPlannedOccurrenceDue(cursor, plan.time, now) && count < MAX_BACKFILL) {
                // A debt that got paid off mid-catch-up has nothing more to collect.
                if (plan.debtId && count > 0 && !(await DebtService.isOpen(plan.debtId))) break
                const occurrence = await this.executeOccurrence(
                  plan,
                  cursor,
                  cursor,
                  plan.time,
                  cursor === today,
                )
                lastTransactionId = occurrence.transactionId
                if (cursor < today) historical++
                count++
                cursor = advancePlannedDate(cursor, plan.recurrenceRule, anchor)
              }

              if (historical > 0) {
                await db.notifications.add({
                  id: generateUUID(),
                  type: 'transaction',
                  title: 'Planned payments caught up',
                  message: `${historical} missed ${historical === 1 ? 'occurrence was' : 'occurrences were'} added to Transactions for ${plan.description || plan.category}.`,
                  read: false,
                  timestamp: new Date().toISOString(),
                })
              }

              await db.plannedPayments.update(plan.id, {
                date: cursor,
                recurrenceAnchorDate: anchor,
                lastTransactionId,
                lastExecutionError: undefined,
                lastExecutionErrorAt: undefined,
                lastExecutionErrorOccurrence: undefined,
                lastReminderOccurrence: undefined,
              })
              return count
            }

            const occurrence = await this.executeOccurrence(
              plan,
              plan.date,
              plan.date,
              plan.time,
              true,
            )
            await db.plannedPayments.update(plan.id, {
              status: 'completed',
              completedAt: new Date().toISOString(),
              lastTransactionId: occurrence.transactionId,
              lastExecutionError: undefined,
              lastExecutionErrorAt: undefined,
              lastExecutionErrorOccurrence: undefined,
              lastReminderOccurrence: undefined,
            })
            return 1
          },
        )
        created += result
      } catch (error) {
        console.error(`[planned payments] Could not execute ${snapshot.id}:`, error)
        await this.recordExecutionFailure(snapshot, error)
      }
    }

    return created
  }
}
