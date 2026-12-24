/**
 * Investment maths used across PennyFlow, following common industry practice:
 *
 * - XIRR: annualised return for irregular cash flows (SIPs, top-ups, partial
 *   sales, payouts). Same method mutual-fund platforms use.
 * - Returns under 1 year are shown as absolute %, from 1 year as annualised
 *   (SEBI/AMFI convention for performance reporting).
 * - Fixed income (FD / RD / bonds / PPF): A = P (1 + r/n)^(n·t) per deposit,
 *   with Indian bank FDs/RDs compounding quarterly by default, PPF yearly.
 * - Units use the average-cost method (cost per unit = total cost / units).
 */

export interface CashFlow {
  /** YYYY-MM-DD */
  date: string
  /** Money out of your pocket is negative, money back (or current value) positive. */
  amount: number
}

const DAY_MS = 86_400_000
const toTime = (ymd: string) => new Date(`${ymd.slice(0, 10)}T00:00:00`).getTime()

export const yearsBetween = (from: string, to: string) => Math.max(0, (toTime(to) - toTime(from)) / DAY_MS / 365)

/** Annualised return (0.12 = 12%/yr) or null when it can't be computed. */
export function xirr(flows: CashFlow[]): number | null {
  const cfs = flows.filter(f => Number.isFinite(f.amount) && Math.abs(f.amount) > 1e-9 && !Number.isNaN(toTime(f.date)))
  if (cfs.length < 2 || !cfs.some(f => f.amount < 0) || !cfs.some(f => f.amount > 0)) return null
  const t0 = Math.min(...cfs.map(f => toTime(f.date)))
  const ts = cfs.map(f => (toTime(f.date) - t0) / DAY_MS / 365)
  const npv = (r: number) => cfs.reduce((s, f, i) => s + f.amount / Math.pow(1 + r, ts[i]), 0)
  const dnpv = (r: number) => cfs.reduce((s, f, i) => s - (ts[i] * f.amount) / Math.pow(1 + r, ts[i] + 1), 0)

  // Newton-Raphson from 10%, then bisection as a safe fallback.
  let r = 0.1
  for (let i = 0; i < 60; i++) {
    const v = npv(r)
    const d = dnpv(r)
    if (!Number.isFinite(v) || !Number.isFinite(d) || Math.abs(d) < 1e-12) break
    const next = r - v / d
    if (!Number.isFinite(next) || next <= -0.9999) break
    if (Math.abs(next - r) < 1e-9) return next
    r = next
  }
  let lo = -0.9999, hi = 10
  let flo = npv(lo), fhi = npv(hi)
  if (!Number.isFinite(flo) || !Number.isFinite(fhi) || flo * fhi > 0) return null
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2
    const fm = npv(mid)
    if (Math.abs(fm) < 1e-7) return mid
    if (flo * fm < 0) { hi = mid; fhi = fm } else { lo = mid; flo = fm }
  }
  return (lo + hi) / 2
}

export type Compounding = 'monthly' | 'quarterly' | 'half_yearly' | 'yearly' | 'simple' | 'payout'

export const COMPOUNDING_PER_YEAR: Record<Exclude<Compounding, 'simple' | 'payout'>, number> = {
  monthly: 12, quarterly: 4, half_yearly: 2, yearly: 1,
}

export const COMPOUNDING_LABEL: Record<Compounding, string> = {
  monthly: 'Monthly', quarterly: 'Quarterly', half_yearly: 'Half-yearly', yearly: 'Yearly', simple: 'Simple interest', payout: 'Interest paid out',
}

/** Growth of one deposit after `years` at `annualPct`. */
export function grow(amount: number, annualPct: number, compounding: Compounding, years: number): number {
  if (!(amount > 0) || !(years > 0) || !(annualPct > 0)) return Math.max(0, amount)
  const r = annualPct / 100
  if (compounding === 'payout') return amount
  if (compounding === 'simple') return amount * (1 + r * years)
  const n = COMPOUNDING_PER_YEAR[compounding]
  return amount * Math.pow(1 + r / n, n * years)
}

/** Value today (or at maturity, whichever is earlier) of a set of deposits. */
export function fixedIncomeValue(deposits: CashFlow[], annualPct: number, compounding: Compounding, asOf: string, maturityDate?: string): number {
  const end = maturityDate && maturityDate < asOf ? maturityDate : asOf
  return Math.round(deposits.reduce((s, d) => s + grow(Math.abs(d.amount), annualPct, compounding, yearsBetween(d.date, end)), 0) * 100) / 100
}

/** Default compounding by product (Indian practice). */
export function defaultCompounding(type: string): Compounding {
  if (type === 'ppf') return 'yearly'
  if (type === 'bond') return 'payout'
  return 'quarterly' // bank FD / RD
}

export const FIXED_INCOME_TYPES = new Set(['fd', 'rd', 'bond', 'ppf'])
export const isFixedIncome = (type: string) => FIXED_INCOME_TYPES.has(type)
