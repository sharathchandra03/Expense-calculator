'use client'

import { useMemo } from 'react'
import { Area, AreaChart, CartesianGrid, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Transaction } from '@/db/schema'
import { formatCurrency } from '@/lib/utils'
import { localDateKey } from '@/lib/planned-payment-schedule'
import { isConsumption } from '@/services/LedgerAccountingService'

type Point = { day: number; key: string; label: string; spent: number | null }

const compact = (n: number) =>
  n >= 10000000 ? `${+(n / 10000000).toFixed(1)}Cr` : n >= 100000 ? `${+(n / 100000).toFixed(1)}L` : n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : String(Math.round(n))

/** Round axis: 3 equal steps (0, s, 2s, 3s) with s a "nice" number just large enough to hold the peak. */
function niceAxis(peak: number): number[] {
  const raw = Math.max(peak, 100) / 3
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = ([1, 2, 2.5, 5, 10].find(m => m * mag >= raw) ?? 10) * mag
  return [0, 1, 2, 3].map(i => step * i)
}

/** Daily spending for the current calendar month. Hover or touch shows the exact date and amount. */
export function MonthSpendChart({ transactions }: { transactions: Transaction[] }) {
  const { points, total, peak, todayPoint } = useMemo(() => {
    const now = new Date()
    const y = now.getFullYear()
    const m = now.getMonth()
    const daysInMonth = new Date(y, m + 1, 0).getDate()
    const byDay = new Map<string, number>()
    for (const t of transactions) {
      if (!isConsumption(t)) continue
      byDay.set(t.date, (byDay.get(t.date) ?? 0) + t.amount)
    }
    const pts: Point[] = []
    for (let d = 1; d <= daysInMonth; d++) {
      const date = new Date(y, m, d)
      const key = localDateKey(date)
      pts.push({
        day: d,
        key,
        label: date.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }),
        spent: d <= now.getDate() ? Math.round((byDay.get(key) ?? 0) * 100) / 100 : null,
      })
    }
    const sum = pts.reduce((s, p) => s + (p.spent ?? 0), 0)
    const top = pts.reduce<Point | null>((b, p) => ((p.spent ?? 0) > (b?.spent ?? 0) ? p : b), null)
    return { points: pts, total: sum, peak: top && (top.spent ?? 0) > 0 ? top : null, todayPoint: pts[now.getDate() - 1] }
  }, [transactions])

  // A label every third day (1, 4, 7 …); today is marked by a guide line instead of an extra label.
  const ticks = useMemo(() => points.filter(p => (p.day - 1) % 3 === 0).map(p => p.day), [points])
  const yTicks = useMemo(() => niceAxis(peak?.spent ?? 0), [peak])

  const avg = total / Math.max(1, todayPoint.day)

  return (
    <div className="relative overflow-hidden rounded-[22px] border border-border/60 bg-gradient-to-b from-primary/[0.07] to-transparent p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Daily spending</p>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">Touch the chart for exact amounts</p>
        </div>
        <div className="text-right">
          <p className="text-[10.5px] text-muted-foreground">Avg / day</p>
          <p className="text-[13px] font-bold tabular-nums text-foreground">{formatCurrency(avg)}</p>
        </div>
      </div>
      <div className="h-[170px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={points} margin={{ top: 14, right: 6, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="monthSpendFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#6d5efc" stopOpacity={0.45} />
                <stop offset="100%" stopColor="#6d5efc" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.08} strokeDasharray="3 5" />
            <XAxis
              dataKey="day"
              ticks={ticks}
              interval={0}
              tickLine={false}
              axisLine={false}
              padding={{ left: 4, right: 4 }}
              tickMargin={8}
              tick={({ x, y, payload }: { x: number; y: number; payload: { value: number } }) => {
                const isToday = payload.value === todayPoint.day
                return (
                  <text x={x} y={y + 8} textAnchor="middle" fontSize={10.5} fontWeight={isToday ? 700 : 500}
                    fill={isToday ? '#6d5efc' : 'currentColor'} opacity={isToday ? 1 : 0.5}>
                    {payload.value}
                  </text>
                )
              }}
            />
            <YAxis
              ticks={yTicks}
              domain={[0, yTicks[3]]}
              interval={0}
              width={38}
              tickLine={false}
              axisLine={false}
              tickMargin={4}
              tickFormatter={(v: number) => (v === 0 ? '0' : `₹${compact(v)}`)}
              tick={{ fontSize: 10, fill: 'currentColor', opacity: 0.5 }}
            />
            <ReferenceLine x={todayPoint.day} stroke="#6d5efc" strokeOpacity={0.35} strokeDasharray="2 4" />
            <Tooltip
              cursor={{ stroke: '#6d5efc', strokeOpacity: 0.45, strokeDasharray: '3 3' }}
              wrapperStyle={{ outline: 'none', zIndex: 20 }}
              content={({ active, payload }) => {
                const p = active ? (payload?.[0]?.payload as Point | undefined) : undefined
                if (!p) return null
                return (
                  <div className="rounded-xl border border-border bg-card/95 px-3 py-2 shadow-lg backdrop-blur">
                    <p className="text-[10.5px] font-medium text-muted-foreground">{p.label}</p>
                    <p className="text-[14px] font-bold tabular-nums text-foreground">
                      {p.spent === null ? 'Upcoming' : formatCurrency(p.spent)}
                    </p>
                  </div>
                )
              }}
            />
            <Area
              type="monotone"
              dataKey="spent"
              stroke="#6d5efc"
              strokeWidth={2.5}
              fill="url(#monthSpendFill)"
              connectNulls={false}
              dot={false}
              activeDot={{ r: 5, fill: '#6d5efc', stroke: '#fff', strokeWidth: 2 }}
              isAnimationActive={false}
            />
            {peak && peak.spent !== null && (
              <ReferenceDot x={peak.day} y={peak.spent} r={4} fill="#f43f5e" stroke="#fff" strokeWidth={2}
                label={{ value: compact(peak.spent), position: 'top', fontSize: 10, fill: '#f43f5e', fontWeight: 700 }} />
            )}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
