/**
 * NotificationGenerator
 *
 * Scans the local database for conditions that warrant a notification
 * (bills due/overdue, budgets in warning/exceeded, goal milestones) and
 * persists them into `db.notifications`.
 *
 * The NotificationService builds notification objects but nothing previously
 * wrote them to the DB — this generator is the missing bridge. It is designed
 * to be safe to call repeatedly (e.g. on every app load): each notification
 * gets a DETERMINISTIC id derived from what it's about plus a time bucket, so
 * re-running the same day updates the same row via `put` rather than creating
 * duplicates.
 *
 * DISMISSED NOTIFICATIONS
 * When the user deletes a notification we record its id in localStorage under
 * `pennyflow-dismissed-notifications`. The generator skips any id that's in
 * that list, so deleted alerts never come back. The list is bounded to the last
 * 500 ids to stop it growing unbounded.
 */

import { db, generateUUID } from '@/db/schema'
import type { Notification } from '@/db/schema'
import { BudgetManagementService } from '@/services/BudgetManagementService'
import { LendingService } from '@/services/LendingService'
import { formatCurrency } from '@/lib/utils'
import { InvestmentLedgerService } from '@/services/InvestmentLedgerService'
import { localDateKey } from '@/lib/planned-payment-schedule'
import { getAppConfig } from '@/lib/app-config'
import { daysUntilRenewal, renewalReminderText } from '@/lib/subscription-renewal'
import { addDays, buildForecast, collectForecastEvents } from '@/lib/cash-flow-forecast'
import { ownMoney } from '@/services/AccountBalanceService'

const DISMISSED_KEY = 'pennyflow-dismissed-notifications'
const DISMISSED_MAX = 500

function getDismissed(): Set<string> {
  if (typeof window === 'undefined') return new Set()
  try {
    const raw = localStorage.getItem(DISMISSED_KEY)
    return new Set(raw ? JSON.parse(raw) : [])
  } catch { return new Set() }
}

const MASTER_KEY = 'finance-os-notifications'

/** Master switch for every generated alert (bills, budgets, goals, lending, SIP, reminder). */
export function areAlertsEnabled(): boolean {
  if (typeof window === 'undefined') return true
  try { return localStorage.getItem(MASTER_KEY) !== 'false' } catch { return true }
}

export function setAlertsEnabled(enabled: boolean): void {
  try { localStorage.setItem(MASTER_KEY, enabled ? 'true' : 'false') } catch {}
}

/** How many alerts the user deleted (those are never re-created). */
export function getDismissedCount(): number {
  return getDismissed().size
}

/** Let previously deleted alerts be generated again. */
export function clearDismissed(): void {
  try { localStorage.removeItem(DISMISSED_KEY) } catch {}
}

export function dismissNotification(id: string): void {
  if (typeof window === 'undefined') return
  try {
    const set = getDismissed()
    set.add(id)
    const trimmed = [...set].slice(-DISMISSED_MAX)
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(trimmed))
  } catch {}
}


// How many days ahead of a bill's due date we start reminding.
const BILL_REMINDER_WINDOW_DAYS = 3

function todayBucket(): string {
  return new Date().toISOString().split('T')[0] // YYYY-MM-DD
}

/**
 * Stable id so the same logical alert reuses one row instead of piling up.
 * e.g. "bill_due:<billId>:2026-09-21"
 */
function stableId(kind: string, entityId: string, bucket: string): string {
  return `${kind}:${entityId}:${bucket}`
}

async function upsertNotification(n: Notification): Promise<boolean> {
  // Never re-create a notification the user dismissed.
  if (getDismissed().has(n.id)) return false
  // Preserve the read flag if this exact notification already exists,
  // so we don't mark something unread again on re-scan.
  const existing = await db.notifications.get(n.id)
  if (existing) {
    // Nothing meaningful changed — keep the user's read state, don't churn.
    return false
  }
  await db.notifications.put(n)
  return true
}

export class NotificationGenerator {
  /**
   * Run all generators. Returns the number of NEW notifications created.
   * Never throws — notification generation must never break app startup.
   */
  static async generateAll(): Promise<number> {
    try {
      if (!areAlertsEnabled()) return 0

      const cfg = getAppConfig()
      const results = await Promise.all([
        this.generateBillReminders(),
        cfg.budgetAlertsEnabled ? this.generateBudgetAlerts() : Promise.resolve(0),
        cfg.dailyReminderEnabled ? this.generateDailyReminder() : Promise.resolve(0),
        this.generateGoalMilestones(),
        this.generateLendingReminders(),
        this.generateSipReminders(),
        this.generateSubscriptionRenewals(),
        this.generateCashFlowAlert(),
      ])
      return results.reduce((a, b) => a + b, 0)
    } catch {
      return 0
    }
  }

  /**
   * Settings > Daily Reminder: once the chosen time has passed, nudge the user
   * if nothing has been logged today. One reminder per day (stable id).
   */
  static async generateDailyReminder(): Promise<number> {
    const { dailyReminderTime } = getAppConfig()
    const [h, m] = dailyReminderTime.split(':').map(Number)
    if (Number.isNaN(h) || Number.isNaN(m)) return 0
    const now = new Date()
    if (now.getHours() * 60 + now.getMinutes() < h * 60 + m) return 0
    const today = localDateKey()
    const logged = await db.transactions.where('date').equals(today).count()
    if (logged > 0) return 0
    const notification: Notification = {
      id: stableId('daily_reminder', 'log', today),
      type: 'system',
      title: '📝 Log today\'s spending',
      message: 'You have not added any transaction today. It takes a few seconds.',
      read: false,
      timestamp: new Date().toISOString(),
      actionUrl: '/ledger',
    }
    return (await upsertNotification(notification)) ? 1 : 0
  }

  /**
   * Bills that are unpaid and either overdue or due within the reminder window.
   */
  static async generateBillReminders(): Promise<number> {
    const bucket = todayBucket()
    const now = new Date()
    now.setHours(0, 0, 0, 0)

    const bills = await db.bills.filter(b => !b.isPaid).toArray()
    let created = 0

    for (const bill of bills) {
      const due = new Date(bill.dueDate + 'T00:00:00')
      if (isNaN(due.getTime())) continue

      const daysUntilDue = Math.ceil((due.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
      if (daysUntilDue > BILL_REMINDER_WINDOW_DAYS) continue // not due soon yet

      let title = '📋 Bill Due Soon'
      let message = `${bill.title} is due in ${daysUntilDue} days`
      if (daysUntilDue <= 0) {
        title = '🚨 Bill Overdue'
        message =
          daysUntilDue === 0
            ? `${bill.title} is due today`
            : `${bill.title} is overdue by ${Math.abs(daysUntilDue)} day${Math.abs(daysUntilDue) === 1 ? '' : 's'}`
      } else if (daysUntilDue === 1) {
        title = '⚠️ Bill Due Tomorrow'
        message = `${bill.title} is due tomorrow`
      }

      const notification: Notification = {
        id: stableId('bill_due', bill.id, bucket),
        type: 'bill_due',
        title,
        message,
        read: false,
        timestamp: new Date().toISOString(),
        actionUrl: '/bills',
      }
      if (await upsertNotification(notification)) created++
    }

    return created
  }

  /**
   * Lent and borrowed money that is due within the reminder window or overdue.
   * Mentions interest due so the person knows the full amount.
   */
  static async generateLendingReminders(): Promise<number> {
    const bucket = todayBucket()
    const now = new Date()
    now.setHours(0, 0, 0, 0)
    const records = await db.lending.filter(l => l.status === 'active' && !!l.expectedRepaymentDate).toArray()
    let created = 0
    for (const rec of records) {
      const due = new Date(`${rec.expectedRepaymentDate!.slice(0, 10)}T00:00:00`)
      if (isNaN(due.getTime())) continue
      const days = Math.round((due.getTime() - now.getTime()) / 86_400_000)
      if (days > BILL_REMINDER_WINDOW_DAYS) continue
      const interest = LendingService.accruedInterest(rec)
      const total = (Number(rec.amount) || 0) + interest
      const what = rec.type === 'lent'
        ? `${rec.contactName} owes you ${formatCurrency(total)}`
        : `You owe ${rec.contactName} ${formatCurrency(total)}`
      const extra = interest > 0 ? ` (incl. ${formatCurrency(interest)} interest)` : ''
      const when = days < 0 ? `overdue by ${-days} day${days === -1 ? '' : 's'}` : days === 0 ? 'due today' : days === 1 ? 'due tomorrow' : `due in ${days} days`
      const notification: Notification = {
        id: stableId('lending_due', rec.id, bucket),
        type: 'lending_due',
        title: days < 0 ? '🚨 Repayment overdue' : '🤝 Repayment due soon',
        message: `${what}${extra}, ${when}.`,
        read: false,
        timestamp: new Date().toISOString(),
        actionUrl: '/lending',
      }
      if (await upsertNotification(notification)) created++
    }
    return created
  }

  /** Active personal subscriptions renewing today or within the reminder window. */
  static async generateSubscriptionRenewals(): Promise<number> {
    const today = localDateKey()
    const subs = await db.subscriptions.filter(s => s.isActive && !!s.nextBilling).toArray()
    let created = 0
    for (const sub of subs) {
      const text = renewalReminderText(sub.name, formatCurrency(sub.amount), daysUntilRenewal(sub.nextBilling, today))
      if (!text) continue
      const notification: Notification = {
        id: stableId('sub_renewal', sub.id, sub.nextBilling.slice(0, 10)),
        type: 'bill_due',
        ...text,
        read: false,
        timestamp: new Date().toISOString(),
        actionUrl: '/subscriptions',
      }
      if (await upsertNotification(notification)) created++
    }
    return created
  }
  /** Warns once per shortfall date when cash, bank and wallet money would run out within two weeks. */
  static async generateCashFlowAlert(): Promise<number> {
    const from = localDateKey()
    const [plannedPayments, bills, subscriptions, accounts] = await Promise.all([
      db.plannedPayments.toArray(), db.bills.toArray(), db.subscriptions.toArray(), db.accounts.toArray(),
    ])
    const events = collectForecastEvents({ plannedPayments, bills, subscriptions }, from, addDays(from, 13))
    if (events.length === 0) return 0
    const short = buildForecast(ownMoney(accounts), events, from, 14).firstShortfall
    if (!short) return 0
    const when = new Date(`${short.date}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
    const notification: Notification = {
      id: stableId('cashflow_short', short.date, 'v1'),
      type: 'system',
      title: '⚠ Money may run short',
      message: `Planned payments, bills and renewals could take your cash, bank and wallet money below zero on ${when}. Review what is coming up.`,
      read: false,
      timestamp: new Date().toISOString(),
      actionUrl: '/plannedpayments',
    }
    return (await upsertNotification(notification)) ? 1 : 0
  }
  /** Monthly SIP / RD instalments that are due and not recorded yet. */
  static async generateSipReminders(): Promise<number> {
    const today = localDateKey()
    const list = await db.investments.filter(i => !!i.sip?.active && i.status !== 'closed').toArray()
    let created = 0
    for (const inv of list) {
      const owned = await db.transactions.where('sourceEntityId').equals(inv.id).toArray()
      if (!InvestmentLedgerService.sipDue(inv, owned, today)) continue
      const notification: Notification = {
        id: stableId('sip_due', inv.id, today.slice(0, 7)),
        type: 'transaction',
        title: inv.type === 'rd' ? '🏦 RD instalment due' : '📈 SIP due',
        message: `${inv.name}: ${formatCurrency(inv.sip!.amount)} for this month. Open Investments to record it.`,
        read: false,
        timestamp: new Date().toISOString(),
        actionUrl: '/investments',
      }
      if (await upsertNotification(notification)) created++
    }
    return created
  }

  /**
   * Budgets currently in warning or exceeded state (uses the rolled-forward
   * current-period spend from BudgetManagementService).
   */
  static async generateBudgetAlerts(): Promise<number> {
    const bucket = todayBucket()
    const [budgets, transactions] = await Promise.all([
      db.budgets.toArray(),
      db.transactions.toArray(),
    ])

    const alerts = BudgetManagementService.getBudgetAlerts(budgets, transactions)
    let created = 0

    for (const alert of alerts) {
      const isExceeded = alert.status === 'exceeded'
      const notification: Notification = {
        // Bucket by period-status so a budget flipping warning→exceeded creates
        // a distinct (new) alert rather than being silently swallowed.
        id: stableId(`budget_${alert.status}`, alert.budgetId, bucket),
        type: 'budget_warning',
        title: isExceeded
          ? `🚨 Budget Exceeded: ${alert.category}`
          : `⚠️ Budget Alert: ${alert.category}`,
        message: isExceeded
          ? `You've exceeded your ${alert.category} budget (spent ${alert.percentUsed}% of the limit)`
          : `You've used ${alert.percentUsed}% of your ${alert.category} budget`,
        read: false,
        timestamp: new Date().toISOString(),
        actionUrl: '/budgets',
      }
      if (await upsertNotification(notification)) created++
    }

    return created
  }

  /**
   * Goals crossing a 25/50/75/100% progress threshold.
   */
  static async generateGoalMilestones(): Promise<number> {
    const goals = await db.goals.toArray()
    let created = 0

    for (const goal of goals) {
      if (!goal.targetAmount || goal.targetAmount <= 0) continue
      const percent = Math.min(100, Math.round((goal.currentAmount / goal.targetAmount) * 100))

      // Find the highest milestone threshold the goal has crossed.
      const thresholds = [100, 75, 50, 25]
      const crossed = thresholds.find(t => percent >= t)
      if (!crossed) continue

      // Bucket by the milestone itself so each threshold notifies once
      // (persists across days until the user hits the next threshold).
      const notification: Notification = {
        id: stableId(`goal_${crossed}`, goal.id, 'milestone'),
        type: 'goal_progress',
        title:
          crossed === 100
            ? `🎉 Goal Reached: ${goal.title}`
            : `🎯 Goal Progress: ${goal.title}`,
        message:
          crossed === 100
            ? `You've fully funded "${goal.title}"! 🎉`
            : `You're ${percent}% of the way to "${goal.title}"`,
        read: false,
        timestamp: new Date().toISOString(),
        actionUrl: '/goals',
      }
      if (await upsertNotification(notification)) created++
    }

    return created
  }

  /**
   * Log an arbitrary system notification (kept generic for callers).
   */
  static async pushSystem(title: string, message: string): Promise<void> {
    await db.notifications.put({
      id: generateUUID(),
      type: 'system',
      title,
      message,
      read: false,
      timestamp: new Date().toISOString(),
    })
  }
}
