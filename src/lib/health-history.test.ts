import { describe, expect, it } from 'vitest'
import { loadHealthHistory, recordSnapshot, recordTodayInStorage, sanitiseHistory, summariseTrend, MAX_HEALTH_SNAPSHOTS, type HealthSnapshot } from './health-history'

const snap = (date: string, score: number, signals: Record<string, number> = {}): HealthSnapshot => ({ date, score, signals })

describe('recordSnapshot', () => {
  it('replaces the same day and keeps order', () => {
    let h = recordSnapshot([], snap('2026-03-02', 50))
    h = recordSnapshot(h, snap('2026-03-01', 40))
    h = recordSnapshot(h, snap('2026-03-02', 55))
    expect(h.map(x => [x.date, x.score])).toEqual([['2026-03-01', 40], ['2026-03-02', 55]])
  })
  it('returns the same array for an identical snapshot', () => {
    const h = recordSnapshot([], snap('2026-03-01', 40, { a: 10 }))
    expect(recordSnapshot(h, snap('2026-03-01', 40, { a: 10 }))).toBe(h)
  })
  it('caps stored history', () => {
    const many = Array.from({ length: MAX_HEALTH_SNAPSHOTS + 20 }, (_, i) => snap(`2026-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`, 50))
    expect(sanitiseHistory(many)).toHaveLength(MAX_HEALTH_SNAPSHOTS)
  })
})

describe('sanitiseHistory', () => {
  it('drops malformed entries and clamps scores', () => {
    const out = sanitiseHistory([null, { date: 'bad', score: 1 }, { date: '2026-01-01', score: 140, signals: { x: -5, y: 'z' } }])
    expect(out).toEqual([{ date: '2026-01-01', score: 100, signals: { x: 0 } }])
  })
})

describe('summariseTrend', () => {
  it('is null with no history and flat with one snapshot', () => {
    expect(summariseTrend([])).toBeNull()
    expect(summariseTrend([snap('2026-01-01', 60)])).toMatchObject({ change: 0, direction: 'flat', previous: null })
  })
  it('reports change and the signals that moved most', () => {
    const t = summariseTrend([
      snap('2026-01-01', 60, { savings: 50, debt: 70, bills: 80 }),
      snap('2026-02-01', 66, { savings: 70, debt: 62, bills: 82 }),
    ])!
    expect(t.change).toBe(6)
    expect(t.direction).toBe('up')
    expect(t.movers.map(m => [m.id, m.change])).toEqual([['savings', 20], ['debt', -8]])
  })
})

describe('storage', () => {
  it('persists a recorded snapshot and survives corrupt data', () => {
    const mem = new Map<string, string>()
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
    recordTodayInStorage(snap('2026-01-01', 61), storage)
    expect(loadHealthHistory(storage)).toHaveLength(1)
    mem.set('pennyflow-health-history', 'oops')
    expect(loadHealthHistory(storage)).toEqual([])
  })
})
