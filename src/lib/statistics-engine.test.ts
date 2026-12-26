import { describe, expect, it } from 'vitest'
import type { Transaction } from '@/db/schema'
import {
  buildBuckets, buildInsights, buildWindow, categoryRows, granularityFor, inRange,
  pctChange, periodTotals, weekdayPattern,
} from './statistics-engine'

let n = 0
const tx = (date: string, type: 'income' | 'expense', amount: number, category = 'Food', extra: Partial<Transaction> = {}): Transaction => ({
  id: `t${n++}`, date, type, category, amount, accountId: 'a1', description: '', isRecurring: false, ...extra,
})
const money = (x: number) => `₹${Math.round(x)}`

describe('buildWindow', () => {
  it('preset ends today and the previous window is the same length right before it', () => {
    const w = buildWindow({ kind: 'preset', days: 7 }, new Date(2025, 11, 24))
    expect(w).toMatchObject({ startYMD: '2025-12-18', endYMD: '2025-12-24', prevStartYMD: '2025-12-11', prevEndYMD: '2025-12-17', days: 7 })
  })
  it('swaps an inverted custom range', () => {
    const w = buildWindow({ kind: 'custom', start: '2025-03-10', end: '2025-03-01' })
    expect(w.startYMD).toBe('2025-03-01')
    expect(w.endYMD).toBe('2025-03-10')
    expect(w.days).toBe(10)
  })
  it('handles a single-day range', () => {
    const w = buildWindow({ kind: 'custom', start: '2025-03-05', end: '2025-03-05' })
    expect(w.days).toBe(1)
    expect(w.prevStartYMD).toBe('2025-03-04')
  })
})

describe('pctChange', () => {
  it('returns null without a baseline and 0 when both are zero', () => {
    expect(pctChange(50, 0)).toBeNull()
    expect(pctChange(0, 0)).toBe(0)
    expect(pctChange(150, 100)).toBe(50)
    expect(pctChange(50, 100)).toBe(-50)
  })
})

describe('buckets', () => {
  const txs = [
    tx('2025-01-03', 'income', 1000, 'Salary'),
    tx('2025-01-03', 'expense', 200),
    tx('2025-02-10', 'expense', 300),
    tx('2025-03-01', 'expense', 50),
    // Not income/expense: must never leak into bars
    tx('2025-02-11', 'expense', 999, 'Transfer'),
  ]
  it.each(['day', 'week', 'month'] as const)('%s buckets sum to the period totals', g => {
    const b = buildBuckets(txs, '2025-01-01', '2025-03-31', g)
    const totals = periodTotals(inRange(txs, '2025-01-01', '2025-03-31'), 90)
    expect(b.reduce((s, x) => s + x.income, 0)).toBe(totals.income)
    expect(b.reduce((s, x) => s + x.expense, 0)).toBe(totals.expense)
    expect(totals.expense).toBe(550)
  })
  it('month buckets are calendar months clipped to the window', () => {
    const b = buildBuckets(txs, '2025-01-15', '2025-03-10', 'month')
    expect(b.map(x => [x.startYMD, x.endYMD])).toEqual([
      ['2025-01-15', '2025-01-31'], ['2025-02-01', '2025-02-28'], ['2025-03-01', '2025-03-10'],
    ])
  })
  it('picks granularity by span', () => {
    expect([granularityFor(7), granularityFor(30), granularityFor(90), granularityFor(365)]).toEqual(['day', 'day', 'week', 'month'])
  })
})

describe('categoryRows', () => {
  it('computes share and change, marking brand-new categories', () => {
    const cur = [tx('2025-02-01', 'expense', 300, 'Food'), tx('2025-02-02', 'expense', 100, 'Travel')]
    const prev = [tx('2025-01-01', 'expense', 100, 'Food')]
    const rows = categoryRows(cur, prev, 'expense')
    expect(rows[0]).toMatchObject({ name: 'Food', pct: 75, delta: 200 })
    expect(rows[1]).toMatchObject({ name: 'Travel', delta: null })
  })
})

describe('weekdayPattern', () => {
  it('averages over every occurrence of the weekday, including zero-spend ones', () => {
    // 2025-01-06 is a Monday; window covers two Mondays
    const stats = weekdayPattern([tx('2025-01-06', 'expense', 100)], '2025-01-06', '2025-01-19')
    expect(stats[0]).toMatchObject({ occurrences: 2, total: 100, avg: 50 })
  })
})

describe('buildInsights', () => {
  const win = buildWindow({ kind: 'custom', start: '2025-02-01', end: '2025-02-28' })
  it('returns nothing for an empty period', () => {
    expect(buildInsights({ cur: [], prev: [], window: win, todayYMD: '2025-03-01', money })).toEqual([])
  })
  it('flags overspending first and names the rising category', () => {
    const cur = [tx('2025-02-02', 'income', 1000, 'Salary'), tx('2025-02-03', 'expense', 1500, 'Rent')]
    const prev = [tx('2025-01-03', 'expense', 500, 'Rent')]
    const ins = buildInsights({ cur, prev, window: win, todayYMD: '2025-03-01', money })
    expect(ins[0].id).toBe('overspent')
    const up = ins.find(i => i.id === 'spend-up')
    expect(up?.detail).toContain('Rent')
  })
  it('does not claim a savings rate without income', () => {
    const ins = buildInsights({ cur: [tx('2025-02-03', 'expense', 100)], prev: [], window: win, todayYMD: '2025-03-01', money })
    expect(ins.some(i => i.id === 'no-income')).toBe(true)
    expect(ins.some(i => i.id.startsWith('saving'))).toBe(false)
  })
})

describe('categoryEntries', () => {
  it('lists exactly the rows behind a category total, newest first', async () => {
    const { categoryEntries, categoryRows } = await import('./statistics-engine')
    const tx = (id: string, date: string, amount: number, category: string, over: Record<string, unknown> = {}) =>
      ({ id, date, type: 'expense', category, amount, accountId: 'a', description: id, isRecurring: false, ...over }) as never
    const list = [
      tx('1', '2026-01-01', 100, 'Food'),
      tx('2', '2026-01-03', 50, 'Food'),
      tx('3', '2026-01-02', 70, 'Rent'),
      tx('4', '2026-01-04', 999, 'Food', { accounting: 'transfer_own', category: 'Food' }),
    ]
    const entries = categoryEntries(list, 'expense', 'Food')
    expect(entries.map(e => e.id)).toEqual(['2', '1'])
    const row = categoryRows(list, [], 'expense').find(r => r.name === 'Food')!
    expect(entries.reduce((s, e) => s + Math.abs(e.amount), 0)).toBe(row.value)
  })
})

describe('calendar heat scale', () => {
  it('separates 100, 1,000 and 10,000 rupee days', async () => {
    const { buildHeatScale, heatLevel } = await import('./statistics-engine')
    const scale = buildHeatScale([100, 1000, 10000, 250, 4000])
    const l100 = heatLevel(scale, 100)
    const l1000 = heatLevel(scale, 1000)
    const l10k = heatLevel(scale, 10000)
    expect(l100).toBeLessThan(l1000)
    expect(l1000).toBeLessThan(l10k)
    expect(l10k).toBe(5)
    expect(l100).toBe(1)
  })
  it('uses friendly, increasing thresholds', async () => {
    const { buildHeatScale } = await import('./statistics-engine')
    const { thresholds } = buildHeatScale([120, 900, 15000])
    expect(thresholds.length).toBeGreaterThan(1)
    for (let i = 1; i < thresholds.length; i++) expect(thresholds[i]).toBeGreaterThan(thresholds[i - 1])
    for (const t of thresholds) expect(String(t)).toMatch(/^[125]0*$/)
  })
  it('handles empty, flat and zero days', async () => {
    const { buildHeatScale, heatLevel } = await import('./statistics-engine')
    expect(heatLevel(buildHeatScale([]), 0)).toBe(0)
    const flat = buildHeatScale([500, 500, 520])
    expect(flat.thresholds).toEqual([])
    expect(heatLevel(flat, 500)).toBe(3)
    expect(heatLevel(flat, 0)).toBe(0)
  })
  it('one huge day does not flatten everything else', async () => {
    const { buildHeatScale, heatLevel } = await import('./statistics-engine')
    const scale = buildHeatScale([50, 200, 800, 3000, 250000])
    const levels = [50, 200, 800, 3000].map(v => heatLevel(scale, v))
    expect(new Set(levels).size).toBeGreaterThanOrEqual(3)
  })
  it('sums income per day', async () => {
    const { dailyIncome } = await import('./statistics-engine')
    const m = dailyIncome([
      { id: 'a', date: '2026-01-01', type: 'income', category: 'Salary', amount: 1000, accountId: 'x', description: '', isRecurring: false },
      { id: 'b', date: '2026-01-01', type: 'income', category: 'Salary', amount: 500, accountId: 'x', description: '', isRecurring: false },
      { id: 'c', date: '2026-01-02', type: 'expense', category: 'Food', amount: 70, accountId: 'x', description: '', isRecurring: false },
    ])
    expect(m.get('2026-01-01')).toBe(1500)
    expect(m.has('2026-01-02')).toBe(false)
  })
})
