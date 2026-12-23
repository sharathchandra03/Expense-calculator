export type PlannedRecurrenceRule = 'weekly' | 'monthly' | 'yearly'

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_KEY = /^([01]\d|2[0-3]):([0-5]\d)$/

interface DateParts {
  year: number
  month: number
  day: number
}

const pad2 = (value: number) => String(value).padStart(2, '0')

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

export function parseDateKey(value: string): DateParts | null {
  const match = DATE_KEY.exec(value)
  if (!match) return null

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null

  return { year, month, day }
}

export function isValidDateKey(value: string): boolean {
  return parseDateKey(value) !== null
}

export function isValidTimeKey(value: string): boolean {
  return TIME_KEY.test(value)
}

/** Format a Date as a calendar date in the device's local timezone. */
export function localDateKey(value = new Date()): string {
  return `${value.getFullYear()}-${pad2(value.getMonth() + 1)}-${pad2(value.getDate())}`
}

/** Format a Date as HH:mm in the device's local timezone. */
export function localTimeKey(value = new Date()): string {
  return `${pad2(value.getHours())}:${pad2(value.getMinutes())}`
}

/**
 * Whether an occurrence is due at `now`. Missing legacy times are treated as
 * 00:00, while a valid time on today is honoured to the minute.
 */
export function isPlannedOccurrenceDue(date: string, time: string | undefined, now = new Date()): boolean {
  if (!isValidDateKey(date)) return false
  const today = localDateKey(now)
  if (date < today) return true
  if (date > today) return false
  return !time || !isValidTimeKey(time) || time <= localTimeKey(now)
}

/**
 * Advance one recurrence while preserving the original schedule anchor.
 * Examples: Jan 31 -> Feb 28 -> Mar 31, and Feb 29 -> Feb 28 -> Feb 29 in
 * the next leap year. Date-only arithmetic uses UTC internally so timezone or
 * daylight-saving changes cannot shift the stored calendar date.
 */
export function advancePlannedDate(
  date: string,
  rule: PlannedRecurrenceRule,
  anchorDate = date,
): string {
  const current = parseDateKey(date)
  const anchor = parseDateKey(anchorDate)
  if (!current || !anchor) throw new Error('Invalid planned payment date')

  if (rule === 'weekly') {
    const next = new Date(Date.UTC(current.year, current.month - 1, current.day + 7))
    return `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`
  }

  if (rule === 'monthly') {
    const monthIndex = current.month // current month is 1-based, so this points at the following 0-based month
    const year = current.year + Math.floor(monthIndex / 12)
    const month = (monthIndex % 12) + 1
    const day = Math.min(anchor.day, daysInMonth(year, month))
    return `${year}-${pad2(month)}-${pad2(day)}`
  }

  const year = current.year + 1
  const month = anchor.month
  const day = Math.min(anchor.day, daysInMonth(year, month))
  return `${year}-${pad2(month)}-${pad2(day)}`
}

/** Roll a manually completed recurring plan to its first date after today. */
export function nextFuturePlannedDate(
  date: string,
  rule: PlannedRecurrenceRule,
  anchorDate: string,
  now = new Date(),
): string {
  const today = localDateKey(now)
  let next = advancePlannedDate(date, rule, anchorDate)
  let guard = 0

  while (next <= today && guard < 10_000) {
    next = advancePlannedDate(next, rule, anchorDate)
    guard++
  }

  if (next <= today) throw new Error('Could not calculate the next planned payment date')
  return next
}
