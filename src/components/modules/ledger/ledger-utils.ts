import type { Transaction, Account } from '@/db/schema'
import { haptic } from '@/lib/haptics'
import type { AppConfig } from '@/lib/app-config'
import { getAppConfig } from '@/lib/app-config'
import { formatCurrency, getActiveCurrencyCode } from '@/lib/utils'
import { cashFlowEffect, moneyFlow } from '@/services/LedgerAccountingService'

/* ------------------------------------------------------------------ *
 * Shared helpers for the Transactions (ledger) screen.
 * All dates are plain YYYY-MM-DD strings compared lexicographically, so
 * there is no timezone drift.
 * ------------------------------------------------------------------ */

export const pad = (n: number) => String(n).padStart(2, '0')

export function isoFromDate(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
export function parseISO(s: string) {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}
export function addDays(s: string, n: number) {
  const d = parseISO(s)
  d.setDate(d.getDate() + n)
  return isoFromDate(d)
}
export const todayISO = () => isoFromDate(new Date())
export function nowHHmm() {
  const d = new Date()
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}
export function daysBetween(a: string, b: string) {
  return Math.round((parseISO(b).getTime() - parseISO(a).getTime()) / 86_400_000)
}

/* ---------- periods (a "month" can start on any day 1-28) ---------- */

export interface Period {
  year: number
  month: number // 0-11, the month the period STARTS in
  start: string
  end: string // inclusive
}

export function makePeriod(year: number, month: number, startDay: number): Period {
  const base = new Date(year, month, 1)
  const y = base.getFullYear()
  const m = base.getMonth()
  const start = isoFromDate(new Date(y, m, startDay))
  const end = startDay === 1 ? isoFromDate(new Date(y, m + 1, 0)) : isoFromDate(new Date(y, m + 1, startDay - 1))
  return { year: y, month: m, start, end }
}
export function periodContaining(date: string, startDay: number): Period {
  const d = parseISO(date)
  let m = d.getMonth()
  if (d.getDate() < startDay) m -= 1
  return makePeriod(d.getFullYear(), m, startDay)
}
export const shiftPeriod = (p: Period, delta: number, startDay: number) => makePeriod(p.year, p.month + delta, startDay)
export const inRange = (date: string, start: string, end: string) => date >= start && date <= end

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const shortMonth = (m: number) => SHORT_MONTHS[((m % 12) + 12) % 12]
export const longMonth = (m: number) => LONG_MONTHS[((m % 12) + 12) % 12]
export const periodLabel = (p: Period) => `${shortMonth(p.month)} ${p.year}`

/** "01 Dec – 31 Dec" */
export function rangeLabel(start: string, end: string) {
  const a = parseISO(start)
  const b = parseISO(end)
  return `${pad(a.getDate())} ${shortMonth(a.getMonth())} – ${pad(b.getDate())} ${shortMonth(b.getMonth())}`
}

/* ---------- weeks ---------- */

const WEEK_START_INDEX: Record<AppConfig['weekStartDay'], number> = { sunday: 0, monday: 1, saturday: 6 }
export const weekStartIndex = (w: AppConfig['weekStartDay']) => WEEK_START_INDEX[w] ?? 1
const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const weekdayShort = (dow: number) => WEEKDAYS_SHORT[dow]
export const weekdayOrder = (ws: number) => Array.from({ length: 7 }, (_, i) => (ws + i) % 7)

/** Splits [start,end] into week chunks, clipped to the range, honouring the week start day. */
export function weeksIn(start: string, end: string, ws: number) {
  const out: { start: string; end: string }[] = []
  let cur = start
  while (cur <= end) {
    const dow = parseISO(cur).getDay()
    const toEnd = (ws + 6 - dow + 7) % 7
    const wEnd = addDays(cur, toEnd)
    const clipped = wEnd > end ? end : wEnd
    out.push({ start: cur, end: clipped })
    cur = addDays(clipped, 1)
  }
  return out
}

/* ---------- rows (paired transfers) ---------- */

export interface LedgerRow {
  id: string
  kind: 'tx' | 'transfer'
  /** The transaction itself, or the outgoing leg of a transfer. */
  tx: Transaction
  /** Incoming leg of a paired transfer. */
  to?: Transaction
  date: string
  time?: string
  amount: number
}

export const TRANSFER = 'Transfer'
export const isTransferRow = (r: LedgerRow) => r.kind === 'transfer' || r.tx.category === TRANSFER
export const rowLegs = (r: LedgerRow): Transaction[] => (r.to ? [r.tx, r.to] : [r.tx])

/**
 * Transfers are stored as an expense + income pair. Merge each pair into one
 * row so it shows (and deletes) as a single movement of money.
 */
export function buildRows(txs: Transaction[]): LedgerRow[] {
  const rows: LedgerRow[] = []
  const pending = new Map<string, { out: Transaction[]; inn: Transaction[] }>()
  for (const tx of txs) {
    if (tx.category === TRANSFER) {
      const key = tx.movementId
        ? `movement:${tx.movementId}`
        : `legacy:${tx.date}|${tx.time ?? ''}|${tx.amount}|${tx.description}`
      const b = pending.get(key) ?? { out: [], inn: [] }
      ;(tx.type === 'expense' ? b.out : b.inn).push(tx)
      pending.set(key, b)
    } else {
      rows.push({ id: tx.id, kind: 'tx', tx, date: tx.date, time: tx.time, amount: tx.amount })
    }
  }
  pending.forEach(b => {
    while (b.out.length && b.inn.length) {
      const idx = b.inn.findIndex(i => i.accountId !== b.out[0].accountId)
      if (idx === -1) break
      const out = b.out.shift()!
      const inn = b.inn.splice(idx, 1)[0]
      rows.push({ id: `${out.id}+${inn.id}`, kind: 'transfer', tx: out, to: inn, date: out.date, time: out.time, amount: out.amount })
    }
    for (const tx of [...b.out, ...b.inn]) {
      rows.push({ id: tx.id, kind: 'tx', tx, date: tx.date, time: tx.time, amount: tx.amount })
    }
  })
  return rows
}

export function sortRows(rows: LedgerRow[], mode: AppConfig['ledgerSort']) {
  return [...rows].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1
    if (mode === 'amount') return b.amount - a.amount
    return (b.time || '00:00').localeCompare(a.time || '00:00')
  })
}

/**
 * `invested` = money moved into investments minus principal taken back.
 * `net` = real change in your money (Money in − Money out, same as Overview).
 */
export interface Totals { income: number; expense: number; transfer: number; invested: number; net: number; count: number }
/** Income/expense exclude internal transfers (same rule as Home and Wallet). */
export function summarize(rows: LedgerRow[], investAsSpending: boolean = getAppConfig().investmentsAsSpending): Totals {
  const totals: Totals = { income: 0, expense: 0, transfer: 0, invested: 0, net: 0, count: rows.length }
  const txs: Transaction[] = []
  for (const row of rows) {
    if (row.kind === 'transfer' || row.tx.category === TRANSFER) {
      if (row.kind === 'transfer') totals.transfer += row.amount
      continue
    }
    txs.push(row.tx)
    const effect = cashFlowEffect(row.tx)
    totals.income += effect.income
    totals.expense += effect.expenses
    totals.invested += effect.invested
  }
  totals.expense = Math.max(0, totals.expense)
  const flow = moneyFlow(txs)
  totals.net = flow.net
  if (investAsSpending) {
    // Settings: show money invested inside Expenses (display only; net unchanged).
    totals.expense += flow.out.invested
    totals.invested -= flow.out.invested
  }
  return totals
}

export interface DayGroup { date: string; rows: LedgerRow[]; income: number; expense: number }
export function groupByDay(rows: LedgerRow[]): DayGroup[] {
  const map = new Map<string, LedgerRow[]>()
  for (const r of rows) {
    const list = map.get(r.date)
    if (list) list.push(r)
    else map.set(r.date, [r])
  }
  return Array.from(map.entries())
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([date, list]) => {
      const s = summarize(list)
      return { date, rows: list, income: s.income, expense: s.expense }
    })
}

/* ---------- filters + search ---------- */

export type TypeFilter = 'all' | 'expense' | 'income' | 'transfer'
export interface Filters { type: TypeFilter; category: string; accountId: string; label: string }
export const EMPTY_FILTERS: Filters = { type: 'all', category: '', accountId: '', label: '' }
export const activeFilterCount = (f: Filters) => (f.type !== 'all' ? 1 : 0) + (f.category ? 1 : 0) + (f.accountId ? 1 : 0) + (f.label ? 1 : 0)
/** True when the record carries this label (case-insensitive). */
export const hasLabel = (tags: string[] | undefined, label: string) => !!tags?.some(t => t.trim().toLowerCase() === label.trim().toLowerCase())

export function applyFilters(rows: LedgerRow[], f: Filters) {
  return rows.filter(r => {
    const transfer = isTransferRow(r)
    if (f.type === 'transfer' && !transfer) return false
    if (f.type === 'expense' && (transfer || r.tx.type !== 'expense')) return false
    if (f.type === 'income' && (transfer || r.tx.type !== 'income')) return false
    if (f.category && r.tx.category !== f.category) return false
    if (f.accountId && r.tx.accountId !== f.accountId && r.to?.accountId !== f.accountId) return false
    if (f.label && !hasLabel(r.tx.tags, f.label)) return false
    return true
  })
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

/** Every searchable form of a date: 2026-03-05, 05/03/2026, 5 March 2026, Mar, Thursday… */
function dateTerms(date: string | undefined) {
  if (!date) return []
  const [y, m, d] = date.split('-').map(Number)
  if (!y || !m || !d) return [date]
  const mn = MONTHS[m - 1]
  const dow = DAYS[new Date(y, m - 1, d).getDay()]
  const dd = String(d).padStart(2, '0'), mm = String(m).padStart(2, '0')
  return [date, `${dd}/${mm}/${y}`, `${dd}-${mm}-${y}`, `${d} ${mn} ${y}`, `${mn} ${d} ${y}`, `${mn} ${mn.slice(0, 3)} ${y}`, dow, dow.slice(0, 3)]
}

function timeTerms(time: string | undefined) {
  if (!time) return []
  const [h, m] = time.split(':').map(Number)
  if (Number.isNaN(h) || Number.isNaN(m)) return [time]
  return [time, `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'pm' : 'am'}`]
}

/** Searches every field a user can fill in Add Income / Expense / Transfer, plus the account names. */
export function matchesQuery(r: LedgerRow, query: string, accountsById: Map<string, Account>) {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!tokens.length) return true
  const t = r.tx
  const acct = accountsById.get(t.accountId)
  const toAcct = r.to ? accountsById.get(r.to.accountId) : undefined
  const tags = t.tags ?? []
  const hay = [
    t.description, t.category, t.notes, tags.join(' '), tags.map(x => `#${x}`).join(' '), t.paymentMode,
    acct?.name, acct?.type, toAcct?.name, toAcct?.type, r.to?.description, r.to?.notes,
    r.kind === 'transfer' ? 'transfer' : t.type,
    t.type === 'expense' ? 'spent paid debit' : 'received credit',
    t.isRecurring ? `recurring repeat ${t.recurrenceRule ?? ''}` : '',
    t.isAutoGenerated ? 'auto generated' : '',
    t.source === 'imported' ? 'imported bank' : '',
    t.receiptImage ? 'receipt attachment photo' : '',
    t.sourceEntityType?.replace(/_/g, ' '),
    t.principalAmount != null ? String(t.principalAmount) : '', t.interestAmount != null ? String(t.interestAmount) : '',
    String(r.amount), r.amount.toFixed(2), r.amount.toLocaleString('en-IN'), r.amount.toLocaleString('en-US'),
    ...dateTerms(r.date), ...timeTerms(r.time ?? t.time),
  ].filter(Boolean).join(' ').toLowerCase()
  return tokens.every(tok => hay.includes(tok.replace(/,/g, '')) || hay.replace(/,/g, '').includes(tok.replace(/,/g, '')))
}

/* ---------- formatting ---------- */

export function formatClock(time: string | undefined, fmt: AppConfig['timeFormat']) {
  if (!time) return ''
  const [h, m] = time.split(':').map(Number)
  if (Number.isNaN(h) || Number.isNaN(m)) return ''
  if (fmt === '24h') return `${pad(h)}:${pad(m)}`
  return `${h % 12 || 12}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`
}

/** Short money for tight spaces (calendar cells): 4.5Cr, 49.9L, 1.2K. */
export function compactAmount(n: number) {
  const abs = Math.abs(n)
  const inr = getActiveCurrencyCode() === 'INR'
  const f = (v: number, s: string) => `${+v.toFixed(1)}${s}`
  if (inr) {
    if (abs >= 1e7) return f(abs / 1e7, 'Cr')
    if (abs >= 1e5) return f(abs / 1e5, 'L')
    if (abs >= 1e3) return f(abs / 1e3, 'K')
  } else {
    if (abs >= 1e9) return f(abs / 1e9, 'B')
    if (abs >= 1e6) return f(abs / 1e6, 'M')
    if (abs >= 1e3) return f(abs / 1e3, 'K')
  }
  return String(Math.round(abs))
}

export interface FlowColors { income: string; expense: string; incomeOnDark: string; expenseOnDark: string }
export function flowColors(style: AppConfig['incomeExpenseColorStyle']): FlowColors {
  switch (style) {
    case 'blue-red': return { income: '#3b82f6', expense: 'var(--negative)', incomeOnDark: '#93c5fd', expenseOnDark: '#fda4af' }
    case 'green-orange': return { income: 'var(--positive)', expense: '#f97316', incomeOnDark: '#86efac', expenseOnDark: '#fdba74' }
    default: return { income: 'var(--positive)', expense: 'var(--negative)', incomeOnDark: '#86efac', expenseOnDark: '#fda4af' }
  }
}

/** "Wed, 23 Dec 2026" */
export function longDate(date: string) {
  const d = parseISO(date)
  return `${weekdayShort(d.getDay())}, ${d.getDate()} ${shortMonth(d.getMonth())} ${d.getFullYear()}`
}
export function relativeDay(date: string) {
  const diff = daysBetween(date, todayISO())
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  if (diff === -1) return 'Tomorrow'
  return ''
}

export function tap(ms = 8) {
  haptic(ms)
}

/* ---------- CSV export ---------- */

const csvCell = (v: string | number | undefined) => {
  const s = v === undefined || v === null ? '' : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
export function buildCSV(rows: LedgerRow[], accountsById: Map<string, Account>) {
  const header = ['Date', 'Time', 'Type', 'Category', 'Description', 'Amount', 'Account', 'To account', 'Notes', 'Tags', 'Payment mode']
  const lines = sortRows(rows, 'time').map(r => {
    const t = r.tx
    const type = r.kind === 'transfer' ? 'Transfer' : t.type === 'income' ? 'Income' : 'Expense'
    return [
      t.date, t.time ?? '', type, t.category, t.description, r.amount.toFixed(2),
      accountsById.get(t.accountId)?.name ?? '', r.to ? accountsById.get(r.to.accountId)?.name ?? '' : '',
      t.notes ?? '', (t.tags ?? []).join(' '), t.paymentMode ?? '',
    ].map(csvCell).join(',')
  })
  return '\uFEFF' + [header.join(','), ...lines].join('\r\n')
}
export function downloadFile(name: string, content: string, mime = 'text/csv;charset=utf-8;') {
  const url = URL.createObjectURL(new Blob([content], { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

export { formatCurrency }
