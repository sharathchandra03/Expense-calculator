import { describe, expect, it } from 'vitest'
import {
  advancePlannedDate,
  isPlannedOccurrenceDue,
  isValidDateKey,
  isValidTimeKey,
  localDateKey,
  localTimeKey,
  nextFuturePlannedDate,
} from './planned-payment-schedule'

describe('planned payment schedule', () => {
  it('formats dates and times in the device timezone instead of UTC', () => {
    const value = new Date(2026, 6, 4, 9, 5)
    expect(localDateKey(value)).toBe('2026-07-04')
    expect(localTimeKey(value)).toBe('09:05')
  })

  it('rejects impossible calendar dates and malformed times', () => {
    expect(isValidDateKey('2026-02-28')).toBe(true)
    expect(isValidDateKey('2026-02-30')).toBe(false)
    expect(isValidDateKey('26-2-3')).toBe(false)
    expect(isValidTimeKey('23:59')).toBe(true)
    expect(isValidTimeKey('24:00')).toBe(false)
  })

  it('does not execute today before the selected time', () => {
    const now = new Date(2026, 0, 10, 14, 30)
    expect(isPlannedOccurrenceDue('2026-01-10', '14:31', now)).toBe(false)
    expect(isPlannedOccurrenceDue('2026-01-10', '14:30', now)).toBe(true)
    expect(isPlannedOccurrenceDue('2026-01-09', '23:59', now)).toBe(true)
    expect(isPlannedOccurrenceDue('2026-01-11', '00:00', now)).toBe(false)
  })

  it('keeps a month-end anchor across short months', () => {
    const anchor = '2026-01-31'
    const february = advancePlannedDate(anchor, 'monthly', anchor)
    const march = advancePlannedDate(february, 'monthly', anchor)
    expect(february).toBe('2026-02-28')
    expect(march).toBe('2026-03-31')
  })

  it('restores a leap-day yearly anchor in the next leap year', () => {
    const anchor = '2024-02-29'
    let next = advancePlannedDate(anchor, 'yearly', anchor)
    expect(next).toBe('2025-02-28')
    next = advancePlannedDate(next, 'yearly', anchor)
    next = advancePlannedDate(next, 'yearly', anchor)
    next = advancePlannedDate(next, 'yearly', anchor)
    expect(next).toBe('2028-02-29')
  })

  it('rolls a manually completed overdue plan to the first future date', () => {
    const now = new Date(2026, 4, 20, 12, 0)
    expect(nextFuturePlannedDate('2026-01-31', 'monthly', '2026-01-31', now)).toBe('2026-05-31')
  })
})
