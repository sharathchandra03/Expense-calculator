import type { Transaction } from '@/db/schema'
import {
  cashFlowEffect,
  cashFlowTransactions,
  incomeAmount,
  isConsumption,
  summarizeCashFlow,
} from '@/services/LedgerAccountingService'

/* ------------------------------------------------------------------ *
 * Statistics engine: pure functions only (no React, no database), so
 * every number on the Statistics screen can be unit-tested.
 * ------------------------------------------------------------------ */

/* ---------- Dates ---------- */

/** Local YYYY-MM-DD (no timezone drift). */
export const toYMD = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Parse YYYY-MM-DD as a local date at midnight. */
export const parseYMD = (s: string): Date => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

export const addDays = (ymd: string, n: number): string => {
  const d = parseYMD(ymd)
  d.setDate(d.getDate() + n)
  return toYMD(d)
}

/** Inclusive day count between two YYYY-MM-DD strings (min 1). */
export const daysBetween = (startYMD: string, endYMD: string): number => {
  const a = parseYMD(startYMD)
  const b = parseYMD(endYMD)
  return Math.max(1, Math.round((b.getTime() - a.getTime()) / 86_400_000) + 1)
}

export type RangeSpec =
  | { kind: 'preset'; days: number }
  | { kind: 'custom'; start: string; end: string }

export interface StatWindow {
  startYMD: string
  endYMD: string
  prevStartYMD: string
  prevEndYMD: string
  /** Inclusive number of days in the window. */
  days: number
}

/**
 * The selected window plus the equally long window right before it
 * (used for "vs previous period"). An inverted custom range is swapped.
 */
export function buildWindow(spec: RangeSpec, now: Date = new Date()): StatWindow {
  let startYMD: string
  let endYMD: string
  if (spec.kind === 'custom') {
    startYMD = spec.start <= spec.end ? spec.start : spec.end
    endYMD = spec.start <= spec.end ? spec.end : spec.start
  } else {
    endYMD = toYMD(now)
    startYMD = addDays(endYMD, -(Math.max(1, spec.days) - 1))
  }
  const days = daysBetween(startYMD, endYMD)
  const prevEndYMD = addDays(startYMD, -1)
  const prevStartYMD = addDays(prevEndYMD, -(days - 1))
  return { startYMD, endYMD, prevStartYMD, prevEndYMD, days }
}

/** Transactions whose date falls inside [startYMD, endYMD] (string compare is safe for ISO dates). */
export const inRange = (txs: Transaction[], startYMD: string, endYMD: string): Transaction[] =>
  txs.filter(t => t.date >= startYMD && t.date <= endYMD)

/* ---------- Comparisons ---------- */

/**
 * % change. `null` means "no baseline" (previous was zero, current is not),
 * so the UI can say "New" instead of showing an infinite percentage.
 */
export const pctChange = (current: number, previous: number): number | null => {
  if (previous === 0) return current === 0 ? 0 : null
  return ((current - previous) / Math.abs(previous)) * 100
}

/* ---------- Totals ---------- */

export interface PeriodTotals {
  income: number
  expense: number
  net: number
  /** Net / income, in %. `null` when there is no income to measure against. */
  savingsRate: number | null
  incomeCount: number
  expenseCount: number
  refunds: number
  avgIncomePerDay: number
  avgExpensePerDay: number
  avgIncomePerEntry: number
  avgExpensePerEntry: number
}

export function periodTotals(txs: Transaction[], days: number): PeriodTotals {
  const f = summarizeCashFlow(txs)
  const d = Math.max(1, days)
  return {
    income: f.income,
    expense: f.expenses,
    net: f.net,
    savingsRate: f.income > 0 ? (f.net / f.income) * 100 : null,
    incomeCount: f.incomeCount,
    expenseCount: f.expenseCount,
    refunds: f.refundTotal,
    avgIncomePerDay: f.income / d,
    avgExpensePerDay: f.expenses / d,
    avgIncomePerEntry: f.incomeCount ? f.income / f.incomeCount : 0,
    avgExpensePerEntry: f.expenseCount ? f.expenses / f.expenseCount : 0,
  }
}

/* ---------- Time buckets ---------- */

export type Granularity = 'day' | 'week' | 'month'

export interface Bucket {
  key: string
  /** Short axis label. */
  label: string
  /** Long label for the readout, e.g. "12 – 18 Dec". */
  fullLabel: string
  startYMD: string
  endYMD: string
  income: number
  expense: number
  net: number
}

/** Day bars up to a month, week bars up to ~5 months, month bars beyond. */
export const granularityFor = (days: number): Granularity =>
  days <= 31 ? 'day' : days <= 150 ? 'week' : 'month'

const shortDate = (d: Date) => d.toLocaleDateString('en-US', { day: 'numeric', month: 'short' })

export function buildBuckets(
  txs: Transaction[],
  startYMD: string,
  endYMD: string,
  g: Granularity = granularityFor(daysBetween(startYMD, endYMD)),
): Bucket[] {
  // 1) Boundaries
  const spans: { start: string; end: string }[] = []
  if (g === 'day') {
    for (let c = startYMD; c <= endYMD; c = addDays(c, 1)) spans.push({ start: c, end: c })
  } else if (g === 'week') {
    for (let c = startYMD; c <= endYMD; c = addDays(c, 7)) {
      const e = addDays(c, 6)
      spans.push({ start: c, end: e > endYMD ? endYMD : e })
    }
  } else {
    let cursor = parseYMD(startYMD)
    while (toYMD(cursor) <= endYMD) {
      const monthEnd = toYMD(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0))
      spans.push({ start: toYMD(cursor), end: monthEnd > endYMD ? endYMD : monthEnd })
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1)
    }
  }

  const crossesYears = parseYMD(startYMD).getFullYear() !== parseYMD(endYMD).getFullYear()
  const buckets: Bucket[] = spans.map(s => {
    const a = parseYMD(s.start)
    const b = parseYMD(s.end)
    let label: string
    let fullLabel: string
    if (g === 'month') {
      label = a.toLocaleDateString('en-US', crossesYears ? { month: 'short', year: '2-digit' } : { month: 'short' })
      fullLabel = a.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    } else if (g === 'week') {
      label = shortDate(a)
      fullLabel = `${shortDate(a)} – ${shortDate(b)}`
    } else {
      label = String(a.getDate())
      fullLabel = a.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' })
    }
    return { key: s.start, label, fullLabel, startYMD: s.start, endYMD: s.end, income: 0, expense: 0, net: 0 }
  })

  // 2) Assign each transaction (dates are strings, so a linear scan of spans via a day map is cheap)
  const dayToBucket = new Map<string, number>()
  buckets.forEach((b, i) => {
    for (let c = b.startYMD; c <= b.endYMD; c = addDays(c, 1)) dayToBucket.set(c, i)
  })
  for (const t of txs) {
    const i = dayToBucket.get(t.date)
    if (i === undefined) continue
    const e = cashFlowEffect(t)
    buckets[i].income += e.income
    buckets[i].expense += e.expenses
  }
  for (const b of buckets) {
    b.expense = Math.max(0, b.expense) // refunds can zero a bucket, never below
    b.net = b.income - b.expense
  }
  return buckets
}

/* ---------- Categories ---------- */

export interface CategoryRow {
  name: string
  value: number
  pct: number
  prevValue: number
  /** % vs the previous period, `null` when the category is new. */
  delta: number | null
}

export function categoryRows(
  cur: Transaction[],
  prev: Transaction[],
  side: 'income' | 'expense',
): CategoryRow[] {
  const sum = (list: Transaction[]) => {
    const map = new Map<string, number>()
    let total = 0
    for (const t of cashFlowTransactions(list, side)) {
      const amt = side === 'income' ? incomeAmount(t) : Math.abs(t.amount)
      map.set(t.category, (map.get(t.category) ?? 0) + amt)
      total += amt
    }
    return { map, total }
  }
  const c = sum(cur)
  const p = sum(prev)
  return [...c.map.entries()]
    .map(([name, value]) => {
      const prevValue = p.map.get(name) ?? 0
      return {
        name,
        value,
        pct: c.total > 0 ? (value / c.total) * 100 : 0,
        prevValue,
        delta: pctChange(value, prevValue),
      }
    })
    .sort((a, b) => b.value - a.value)
}

/* ---------- Patterns ---------- */

/** Spend (consumption) per calendar day. */
export function dailySpend(txs: Transaction[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const t of txs) {
    if (!isConsumption(t)) continue
    map.set(t.date, (map.get(t.date) ?? 0) + Math.abs(t.amount))
  }
  return map
}

export interface WeekdayStat {
  /** 0 = Monday … 6 = Sunday */
  index: number
  label: string
  short: string
  total: number
  occurrences: number
  /** Average spend on that weekday across the days of the window. */
  avg: number
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

/** Average spend per weekday (Mon-first), counting every occurrence of the weekday in the window. */
export function weekdayPattern(txs: Transaction[], startYMD: string, endYMD: string): WeekdayStat[] {
  const stats: WeekdayStat[] = WEEKDAYS.map((label, index) => ({
    index, label, short: label.slice(0, 1), total: 0, occurrences: 0, avg: 0,
  }))
  const spend = dailySpend(txs)
  for (let c = startYMD; c <= endYMD; c = addDays(c, 1)) {
    const idx = (parseYMD(c).getDay() + 6) % 7
    stats[idx].occurrences += 1
    stats[idx].total += spend.get(c) ?? 0
  }
  for (const s of stats) s.avg = s.occurrences ? s.total / s.occurrences : 0
  return stats
}

export function topTransactions(txs: Transaction[], side: 'income' | 'expense', n = 5): Transaction[] {
  return cashFlowTransactions(txs, side)
    .slice()
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
    .slice(0, n)
}

/** Consumption per account id. */
export function spendByAccount(txs: Transaction[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const t of txs) {
    if (!isConsumption(t)) continue
    map.set(t.accountId, (map.get(t.accountId) ?? 0) + Math.abs(t.amount))
  }
  return map
}

/* ---------- Insights ---------- */

export type InsightTone = 'good' | 'warn' | 'bad' | 'info'

export interface Insight {
  id: string
  tone: InsightTone
  title: string
  detail: string
}

interface InsightInput {
  cur: Transaction[]
  prev: Transaction[]
  window: StatWindow
  todayYMD: string
  money: (n: number) => string
}

const TONE_RANK: Record<InsightTone, number> = { bad: 0, warn: 1, good: 2, info: 3 }
const pctText = (n: number) => `${Math.round(Math.abs(n))}%`

/**
 * Plain-language findings computed from the user's own data. Every rule
 * needs enough data to be meaningful and names the figures behind it.
 */
export function buildInsights({ cur, prev, window, todayYMD, money }: InsightInput): Insight[] {
  const c = periodTotals(cur, window.days)
  const p = periodTotals(prev, window.days)
  if (c.income === 0 && c.expense === 0) return []

  const out: Insight[] = []
  const expenseRows = categoryRows(cur, prev, 'expense')

  // 1. Savings
  if (c.income > 0) {
    const rate = c.savingsRate ?? 0
    if (c.net < 0) {
      out.push({
        id: 'overspent', tone: 'bad',
        title: `Spent ${money(Math.abs(c.net))} more than you earned`,
        detail: `Income was ${money(c.income)} and spending ${money(c.expense)}. Check the largest categories below for what to trim.`,
      })
    } else if (rate >= 20) {
      out.push({
        id: 'saving-good', tone: 'good',
        title: `Saving ${Math.round(rate)}% of your income`,
        detail: `You kept ${money(c.net)} out of ${money(c.income)}. 20% or more is a healthy target.`,
      })
    } else {
      const top = expenseRows[0]
      out.push({
        id: 'saving-low', tone: 'info',
        title: `Saving ${Math.max(0, Math.round(rate))}% of your income`,
        detail: top
          ? `Aim for 20%. Cutting ${top.name} by 10% would free about ${money(top.value * 0.1)}.`
          : 'Aim for 20% of income.',
      })
    }
  } else if (c.expense > 0) {
    out.push({
      id: 'no-income', tone: 'info',
      title: 'No income recorded in this period',
      detail: 'Add income entries to see your savings rate and cash flow.',
    })
  }

  // 2. Spending change vs previous period (with the category driving it)
  if (p.expense > 0 && c.expense > 0) {
    const change = pctChange(c.expense, p.expense) ?? 0
    if (change >= 15) {
      const driver = expenseRows
        .map(r => ({ r, diff: r.value - r.prevValue }))
        .sort((a, b) => b.diff - a.diff)[0]
      out.push({
        id: 'spend-up', tone: 'warn',
        title: `Spending is up ${pctText(change)}`,
        detail: `${money(c.expense)} vs ${money(p.expense)} before.` +
          (driver && driver.diff > 0 ? ` Biggest rise: ${driver.r.name} (+${money(driver.diff)}).` : ''),
      })
    } else if (change <= -10) {
      const driver = expenseRows
        .map(r => ({ r, diff: r.prevValue - r.value }))
        .sort((a, b) => b.diff - a.diff)[0]
      out.push({
        id: 'spend-down', tone: 'good',
        title: `Spending is down ${pctText(change)}`,
        detail: `${money(c.expense)} vs ${money(p.expense)} before.` +
          (driver && driver.diff > 0 ? ` Biggest drop: ${driver.r.name} (-${money(driver.diff)}).` : ''),
      })
    }
  }

  // 3. Concentration
  const top = expenseRows[0]
  if (top && expenseRows.length > 1 && top.pct >= 40) {
    out.push({
      id: 'concentration', tone: 'info',
      title: `${top.name} is ${Math.round(top.pct)}% of your spending`,
      detail: `${money(top.value)} of ${money(c.expense)}. One category dominating makes it the best place to save.`,
    })
  }

  // 4. Priciest weekday (needs a few weeks of data to avoid noise)
  if (window.days >= 14 && c.expenseCount >= 6) {
    const wd = weekdayPattern(cur, window.startYMD, window.endYMD)
    const mean = wd.reduce((s, w) => s + w.avg, 0) / 7
    const peak = wd.slice().sort((a, b) => b.avg - a.avg)[0]
    if (mean > 0 && peak.avg >= mean * 1.4) {
      const others = wd.filter(w => w.index !== peak.index)
      const otherAvg = others.reduce((s, w) => s + w.avg, 0) / others.length
      out.push({
        id: 'peak-weekday', tone: 'info',
        title: `${peak.label}s are your priciest day`,
        detail: `You average ${money(peak.avg)} on ${peak.label}s vs ${money(otherAvg)} on other days.`,
      })
    }
  }

  // 5. One big purchase
  const biggest = topTransactions(cur, 'expense', 1)[0]
  if (biggest && c.expenseCount >= 3 && c.expense > 0 && Math.abs(biggest.amount) / c.expense >= 0.25) {
    const share = Math.round((Math.abs(biggest.amount) / c.expense) * 100)
    out.push({
      id: 'big-purchase', tone: 'info',
      title: `One purchase made up ${share}% of spending`,
      detail: `${biggest.description?.trim() || biggest.category} on ${shortDate(parseYMD(biggest.date))}: ${money(Math.abs(biggest.amount))}.`,
    })
  }

  // 6. No-spend days (only days that have already happened)
  if (window.days >= 7) {
    const spend = dailySpend(cur)
    const last = window.endYMD < todayYMD ? window.endYMD : todayYMD
    let elapsed = 0
    let none = 0
    for (let d = window.startYMD; d <= last; d = addDays(d, 1)) {
      elapsed += 1
      if (!spend.has(d)) none += 1
    }
    if (none >= 2 && elapsed > 0) {
      out.push({
        id: 'no-spend', tone: 'good',
        title: `${none} no-spend ${none === 1 ? 'day' : 'days'}`,
        detail: `You spent nothing on ${none} of ${elapsed} days.`,
      })
    }
  }

  // 7. Short windows: show the monthly pace so a 7-day view is still actionable
  if (window.days <= 14 && c.expense > 0) {
    out.push({
      id: 'run-rate', tone: 'info',
      title: `Pace: about ${money(c.avgExpensePerDay * 30)} per 30 days`,
      detail: `Based on ${money(c.avgExpensePerDay)} a day over the last ${window.days} days.`,
    })
  }

  return out
    .map((x, i) => ({ x, i }))
    .sort((a, b) => TONE_RANK[a.x.tone] - TONE_RANK[b.x.tone] || a.i - b.i)
    .map(({ x }) => x)
}

/**
 * The entries behind one category row. Uses the same rule as `categoryRows`
 * (cashFlowTransactions), so the list always adds up to the number shown.
 */
export function categoryEntries(txs: Transaction[], side: 'income' | 'expense', category: string): Transaction[] {
  return cashFlowTransactions(txs, side)
    .filter(t => t.category === category)
    .sort((a, b) => b.date.localeCompare(a.date) || (b.time ?? '').localeCompare(a.time ?? ''))
}

/** Income received per calendar day (earnings, payouts and profitable sales). */
export function dailyIncome(txs: Transaction[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const t of txs) {
    const v = incomeAmount(t)
    if (v > 0) map.set(t.date, (map.get(t.date) ?? 0) + v)
  }
  return map
}

/* ---------- Calendar heat scale ---------- */
/**
 * Colour bands for the day calendars. Bands are spaced on a log scale between
 * the smallest and the largest day, then rounded to friendly amounts (100, 200,
 * 500, 1,000 ...). So ₹100, ₹1,000 and ₹10,000 days land in clearly different
 * bands, and one very large day no longer turns every other day pale.
 *
 * `thresholds[i]` is the lowest amount of band i + 2 (band 1 starts above zero).
 */
export interface HeatScale {
  levels: number
  thresholds: number[]
}

/** Rounds to the nearest 1, 2 or 5 × 10^k. */
export function niceAmount(v: number): number {
  if (!(v > 0)) return 0
  const exp = Math.floor(Math.log10(v))
  const base = 10 ** exp
  const steps = [1, 2, 5, 10]
  let best = steps[0] * base
  for (const s of steps) if (Math.abs(Math.log(s * base) - Math.log(v)) < Math.abs(Math.log(best) - Math.log(v))) best = s * base
  return best
}

export function buildHeatScale(values: Iterable<number>, levels = 5): HeatScale {
  const positive = [...values].filter(v => v > 0)
  if (positive.length === 0) return { levels, thresholds: [] }
  const hi = Math.max(...positive)
  // Ignore crumbs: very small days should not stretch the scale.
  const lo = Math.max(Math.min(...positive), hi / 10000)
  if (hi / lo < 1.5) return { levels, thresholds: [] }
  const a = Math.log(lo)
  const b = Math.log(hi)
  const thresholds: number[] = []
  for (let i = 1; i < levels; i++) {
    const t = niceAmount(Math.exp(a + ((b - a) * i) / levels))
    if (t > (thresholds[thresholds.length - 1] ?? 0) && t <= hi) thresholds.push(t)
  }
  return { levels, thresholds }
}

/** 0 for no activity, otherwise 1..levels. */
export function heatLevel(scale: HeatScale, v: number): number {
  if (!(v > 0)) return 0
  if (scale.thresholds.length === 0) return Math.ceil(scale.levels / 2)
  let level = 1
  for (const t of scale.thresholds) if (v >= t) level++
  return Math.min(scale.levels, level)
}
