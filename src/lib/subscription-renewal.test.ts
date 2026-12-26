import { describe, expect, it } from 'vitest'
import { daysUntilRenewal, renewalReminderText } from './subscription-renewal'

describe('subscription renewal reminders', () => {
  it('counts whole days across month ends', () => {
    expect(daysUntilRenewal('2026-03-01', '2026-02-27')).toBe(2)
    expect(daysUntilRenewal('2026-02-27', '2026-02-27')).toBe(0)
    expect(daysUntilRenewal('2026-02-26', '2026-02-27')).toBe(-1)
  })
  it('returns NaN for invalid dates', () => {
    expect(Number.isNaN(daysUntilRenewal('', '2026-02-27'))).toBe(true)
  })
  it('reminds only inside the window', () => {
    expect(renewalReminderText('Netflix', '₹499', 4)).toBeNull()
    expect(renewalReminderText('Netflix', '₹499', -1)).toBeNull()
    expect(renewalReminderText('Netflix', '₹499', NaN)).toBeNull()
    expect(renewalReminderText('Netflix', '₹499', 0)?.message).toContain('renews today')
    expect(renewalReminderText('Netflix', '₹499', 1)?.message).toContain('tomorrow')
    expect(renewalReminderText('Netflix', '₹499', 3)?.message).toContain('in 3 days')
  })
})
