/** Days ahead of a renewal that PennyFlow starts reminding about it. */
export const SUBSCRIPTION_REMINDER_DAYS = 3

/**
 * Whole days from `today` (YYYY-MM-DD) to `nextBilling` (YYYY-MM-DD).
 * Negative when the date has passed, NaN when either value is not a valid date.
 */
export function daysUntilRenewal(nextBilling: string, today: string): number {
  const to = Date.parse(`${nextBilling.slice(0, 10)}T00:00:00Z`)
  const from = Date.parse(`${today.slice(0, 10)}T00:00:00Z`)
  return Math.round((to - from) / 86_400_000)
}

/** Reminder wording for an active subscription, or null when no reminder is due. */
export function renewalReminderText(name: string, amountLabel: string, days: number): { title: string; message: string } | null {
  if (!Number.isFinite(days) || days < 0 || days > SUBSCRIPTION_REMINDER_DAYS) return null
  const when = days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`
  return {
    title: days === 0 ? '🔁 Subscription renews today' : '🔁 Subscription renewing soon',
    message: `${name} renews ${when} for ${amountLabel}. Cancel it from the provider if you no longer use it.`,
  }
}
