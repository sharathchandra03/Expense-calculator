/**
 * Financial-health score history (full trend view is Plus: `advanced_insights`).
 *
 * One snapshot per calendar day, newest replaces older for the same day. Stored
 * in a single backed-up preference key so it follows backup, restore and cloud
 * continuity. Snapshots are always recorded; only the trend view is gated, so a
 * user who upgrades sees the history that built up while on Free.
 */
export interface HealthSnapshot {
  date: string // YYYY-MM-DD
  score: number // 0-100
  /** Signal id -> signal score for signals that had enough data. */
  signals: Record<string, number>
}

export const HEALTH_HISTORY_KEY = 'pennyflow-health-history'
export const MAX_HEALTH_SNAPSHOTS = 120

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function sanitiseHistory(value: unknown): HealthSnapshot[] {
  if (!Array.isArray(value)) return []
  const byDate = new Map<string, HealthSnapshot>()
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Partial<HealthSnapshot>
    if (typeof r.date !== 'string' || !DATE_RE.test(r.date)) continue
    if (typeof r.score !== 'number' || !Number.isFinite(r.score)) continue
    const signals: Record<string, number> = {}
    if (r.signals && typeof r.signals === 'object') {
      for (const [id, v] of Object.entries(r.signals)) {
        if (typeof v === 'number' && Number.isFinite(v)) signals[id] = Math.max(0, Math.min(100, Math.round(v)))
      }
    }
    byDate.set(r.date, { date: r.date, score: Math.max(0, Math.min(100, Math.round(r.score))), signals })
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-MAX_HEALTH_SNAPSHOTS)
}

/** Adds or replaces today's snapshot. Returns the same array when nothing changed. */
export function recordSnapshot(history: readonly HealthSnapshot[], snapshot: HealthSnapshot): HealthSnapshot[] {
  const clean = sanitiseHistory([snapshot])[0]
  if (!clean) return [...history]
  const existing = history.find(h => h.date === clean.date)
  if (existing && existing.score === clean.score && JSON.stringify(existing.signals) === JSON.stringify(clean.signals)) {
    return history as HealthSnapshot[]
  }
  return sanitiseHistory([...history.filter(h => h.date !== clean.date), clean])
}

export interface SignalMove { id: string; from: number; to: number; change: number }

export interface TrendSummary {
  points: { date: string; score: number }[]
  latest: HealthSnapshot
  previous: HealthSnapshot | null
  /** Latest score minus previous snapshot's score. */
  change: number
  direction: 'up' | 'down' | 'flat'
  /** Signals that moved 5+ points since the previous snapshot, biggest first. */
  movers: SignalMove[]
}

export function summariseTrend(history: readonly HealthSnapshot[], maxPoints = 12): TrendSummary | null {
  const clean = sanitiseHistory(history)
  if (clean.length === 0) return null
  const latest = clean[clean.length - 1]
  const previous = clean.length > 1 ? clean[clean.length - 2] : null
  const change = previous ? latest.score - previous.score : 0
  const movers: SignalMove[] = []
  if (previous) {
    for (const [id, to] of Object.entries(latest.signals)) {
      const from = previous.signals[id]
      if (from === undefined) continue
      if (Math.abs(to - from) >= 5) movers.push({ id, from, to, change: to - from })
    }
    movers.sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
  }
  return {
    points: clean.slice(-maxPoints).map(h => ({ date: h.date, score: h.score })),
    latest, previous, change,
    direction: change > 0 ? 'up' : change < 0 ? 'down' : 'flat',
    movers,
  }
}

export function loadHealthHistory(storage: Pick<Storage, 'getItem'> | null = typeof window === 'undefined' ? null : window.localStorage): HealthSnapshot[] {
  if (!storage) return []
  try {
    const raw = storage.getItem(HEALTH_HISTORY_KEY)
    return raw ? sanitiseHistory(JSON.parse(raw)) : []
  } catch { return [] }
}

export function saveHealthHistory(history: readonly HealthSnapshot[], storage: Pick<Storage, 'setItem'> | null = typeof window === 'undefined' ? null : window.localStorage): void {
  if (!storage) return
  try { storage.setItem(HEALTH_HISTORY_KEY, JSON.stringify(sanitiseHistory(history))) } catch { /* storage full or blocked */ }
}

/** Records a snapshot in storage and returns the resulting history. */
export function recordTodayInStorage(snapshot: HealthSnapshot, storage: (Pick<Storage, 'getItem' | 'setItem'>) | null = typeof window === 'undefined' ? null : window.localStorage): HealthSnapshot[] {
  const before = loadHealthHistory(storage)
  const after = recordSnapshot(before, snapshot)
  if (after !== before && JSON.stringify(after) !== JSON.stringify(before)) saveHealthHistory(after, storage)
  return after
}
