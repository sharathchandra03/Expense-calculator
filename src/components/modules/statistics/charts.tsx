'use client'

import React from 'react'
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line,
  ReferenceLine, ResponsiveContainer, Tooltip, XAxis,
} from 'recharts'
import { cn } from '@/lib/utils'
import { Amount } from '@/components/ui/amount'
import { Eyebrow } from './primitives'
import {
  addDays, parseYMD, type Bucket, type WeekdayStat,
} from '@/lib/statistics-engine'

const AXIS = { fontSize: 10.5, fill: 'var(--muted-foreground)' }
const GRID = 'color-mix(in srgb, var(--muted-foreground) 16%, transparent)'
const CHART_H = 188

/** Tap/drag readout shown above a chart (so no hover tooltips on phones). */
function Readout({
  title, children,
}: { title: string; children: React.ReactNode }) {
  return (
    <div className="px-5 pb-2 min-h-[58px]">
      <Eyebrow className="truncate">{title}</Eyebrow>
      <div className="mt-1 flex items-end gap-x-5 gap-y-1 flex-wrap">{children}</div>
    </div>
  )
}

function ReadoutValue({ label, color, children }: { label: string; color?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1.5">
        {color && <span className="h-2 w-2 rounded-full" style={{ background: color }} />}
        {label}
      </p>
      {children}
    </div>
  )
}

/** True when a chart has nothing to draw. */
const allZero = (vals: number[]) => vals.every(v => !v)

function NoData({ text }: { text: string }) {
  return (
    <div className="mx-5 mb-5 flex items-center justify-center rounded-2xl border border-dashed border-border/70" style={{ height: CHART_H }}>
      <p className="text-[12.5px] text-muted-foreground">{text}</p>
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Income vs expenses bars with a net line.
 * ------------------------------------------------------------------ */
export function FlowChart({ buckets, totals }: {
  buckets: Bucket[]
  totals: { income: number; expense: number; net: number }
}) {
  const [sel, setSel] = React.useState<number | null>(null)
  const active = sel !== null ? buckets[sel] : null
  const income = active ? active.income : totals.income
  const expense = active ? active.expense : totals.expense
  const net = active ? active.net : totals.net
  const empty = allZero(buckets.map(b => b.income + b.expense))
  const barSize = buckets.length > 45 ? 3 : buckets.length > 20 ? 5 : 8

  return (
    <div>
      <Readout title={active ? active.fullLabel : 'Whole period · tap a bar for details'}>
        <ReadoutValue label="Income" color="var(--positive)"><Amount value={income} size="sm" className="text-foreground" /></ReadoutValue>
        <ReadoutValue label="Expenses" color="var(--negative)"><Amount value={expense} size="sm" className="text-foreground" /></ReadoutValue>
        <ReadoutValue label="Net" color="var(--primary)">
          <Amount value={net} signed size="sm" className={net < 0 ? 'text-negative' : 'text-positive'} />
        </ReadoutValue>
      </Readout>
      {empty ? <NoData text="No income or expenses in this period" /> : (
        <div style={{ height: CHART_H }} className="px-2 pb-1">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={buckets}
              margin={{ top: 8, right: 8, left: 8, bottom: 0 }}
              barGap={2}
              onClick={s => {
                const i = s?.activeTooltipIndex
                if (typeof i === 'number') setSel(prev => (prev === i ? null : i))
              }}
            >
              <CartesianGrid vertical={false} stroke={GRID} strokeDasharray="3 4" />
              <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={14} />
              <Tooltip content={() => null} cursor={{ fill: 'color-mix(in srgb, var(--primary) 10%, transparent)', radius: 6 }} />
              <ReferenceLine y={0} stroke={GRID} />
              <Bar dataKey="income" fill="var(--positive)" radius={[4, 4, 0, 0]} barSize={barSize} isAnimationActive={false}>
                {buckets.map((b, i) => <Cell key={b.key} fillOpacity={sel === null || sel === i ? 1 : 0.35} />)}
              </Bar>
              <Bar dataKey="expense" fill="var(--negative)" radius={[4, 4, 0, 0]} barSize={barSize} isAnimationActive={false}>
                {buckets.map((b, i) => <Cell key={b.key} fillOpacity={sel === null || sel === i ? 1 : 0.35} />)}
              </Bar>
              <Line type="monotone" dataKey="net" stroke="var(--primary)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * One-side trend (spending or income) with the previous period overlaid.
 * ------------------------------------------------------------------ */
export function TrendChart({ buckets, prevBuckets, side, color, total, prevTotal }: {
  buckets: Bucket[]
  prevBuckets: Bucket[]
  side: 'income' | 'expense'
  color: string
  total: number
  prevTotal: number
}) {
  const [sel, setSel] = React.useState<number | null>(null)
  const data = buckets.map((b, i) => ({
    key: b.key, label: b.label, full: b.fullLabel,
    cur: b[side],
    prev: prevBuckets[i] ? prevBuckets[i][side] : null,
    prevFull: prevBuckets[i]?.fullLabel ?? null,
  }))
  const row = sel !== null ? data[sel] : null
  const gid = `trend-${side}`
  const empty = allZero(data.map(d => d.cur + (d.prev ?? 0)))

  return (
    <div>
      <Readout title={row ? row.full : 'Whole period · tap the chart for details'}>
        <ReadoutValue label="This period" color={color}>
          <Amount value={row ? row.cur : total} size="sm" className="text-foreground" />
        </ReadoutValue>
        <ReadoutValue label={row?.prevFull ? `Before · ${row.prevFull}` : 'Previous period'} color="var(--muted-foreground)">
          <Amount value={row ? (row.prev ?? 0) : prevTotal} size="sm" className="text-muted-foreground" />
        </ReadoutValue>
      </Readout>
      {empty ? <NoData text="Nothing to chart in this period" /> : (
        <div style={{ height: CHART_H }} className="px-2 pb-1">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={data}
              margin={{ top: 8, right: 8, left: 8, bottom: 0 }}
              onClick={s => {
                const i = s?.activeTooltipIndex
                if (typeof i === 'number') setSel(prev => (prev === i ? null : i))
              }}
            >
              <defs>
                <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity={0.38} />
                  <stop offset="100%" stopColor={color} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke={GRID} strokeDasharray="3 4" />
              <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={14} />
              <Tooltip content={() => null} cursor={{ stroke: color, strokeOpacity: 0.4, strokeDasharray: '3 3' }} />
              <Area type="monotone" dataKey="prev" stroke="var(--muted-foreground)" strokeOpacity={0.7} strokeWidth={1.6} strokeDasharray="4 4" fill="none" dot={false} isAnimationActive={false} connectNulls />
              <Area type="monotone" dataKey="cur" stroke={color} strokeWidth={2.4} fill={`url(#${gid})`} dot={false} activeDot={{ r: 4.5 }} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Average spend per weekday.
 * ------------------------------------------------------------------ */
export function WeekdayChart({ stats }: { stats: WeekdayStat[] }) {
  const [sel, setSel] = React.useState<number | null>(null)
  const peak = stats.reduce((m, s) => (s.avg > m.avg ? s : m), stats[0])
  const shown = sel !== null ? stats[sel] : peak
  const empty = allZero(stats.map(s => s.avg))

  return (
    <div>
      <Readout title={sel !== null ? `${shown.label} · average` : empty ? 'Average per weekday' : `Highest · ${peak.label}`}>
        <ReadoutValue label="Average spend">
          <Amount value={empty ? 0 : shown.avg} size="md" className="text-foreground" />
        </ReadoutValue>
        <ReadoutValue label="Total on this weekday">
          <Amount value={empty ? 0 : shown.total} size="sm" className="text-muted-foreground" />
        </ReadoutValue>
      </Readout>
      {empty ? <NoData text="No spending to analyse" /> : (
        <div style={{ height: 150 }} className="px-2 pb-1">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={stats}
              margin={{ top: 6, right: 8, left: 8, bottom: 0 }}
              onClick={s => {
                const i = s?.activeTooltipIndex
                if (typeof i === 'number') setSel(prev => (prev === i ? null : i))
              }}
            >
              <XAxis dataKey="short" tick={AXIS} tickLine={false} axisLine={false} interval={0} />
              <Tooltip content={() => null} cursor={{ fill: 'color-mix(in srgb, var(--primary) 10%, transparent)', radius: 8 }} />
              <Bar dataKey="avg" radius={[7, 7, 3, 3]} isAnimationActive={false}>
                {stats.map((s, i) => {
                  const on = sel !== null ? sel === i : s.index === peak.index
                  return <Cell key={s.label} fill={on ? 'var(--primary)' : 'color-mix(in srgb, var(--primary) 32%, transparent)'} />
                })}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Day-by-day spending heatmap (weeks as columns, Monday on top).
 * ------------------------------------------------------------------ */
export function Heatmap({ startYMD, endYMD, todayYMD, spend }: {
  startYMD: string
  endYMD: string
  todayYMD: string
  spend: Map<string, number>
}) {
  const [sel, setSel] = React.useState<string | null>(null)
  const lead = (parseYMD(startYMD).getDay() + 6) % 7
  const cells: { ymd: string | null; v: number; future: boolean }[] = Array.from({ length: lead }, () => ({ ymd: null, v: 0, future: false }))
  let max = 0
  for (let c = startYMD; c <= endYMD; c = addDays(c, 1)) {
    const v = spend.get(c) ?? 0
    max = Math.max(max, v)
    cells.push({ ymd: c, v, future: c > todayYMD })
  }
  while (cells.length % 7 !== 0) cells.push({ ymd: null, v: 0, future: false })
  const cols = cells.length / 7
  const level = (v: number) => (v <= 0 || max <= 0 ? 0 : Math.min(4, Math.ceil((v / max) * 4)))
  const bg = (l: number) => (l === 0 ? 'color-mix(in srgb, var(--muted-foreground) 14%, transparent)' : `color-mix(in srgb, var(--negative) ${[0, 28, 50, 74, 100][l]}%, transparent)`)
  const picked = sel ? { ymd: sel, v: spend.get(sel) ?? 0 } : null

  return (
    <div className="px-5 pb-5">
      <div className="min-h-[40px] mb-2">
        {picked ? (
          <div className="flex items-end justify-between gap-3">
            <Eyebrow>{parseYMD(picked.ymd).toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'short' })}</Eyebrow>
            <Amount value={picked.v} size="md" className="text-foreground" />
          </div>
        ) : (
          <Eyebrow>Tap a day · darker means more spent</Eyebrow>
        )}
      </div>
      <div
        className="grid justify-center gap-1"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 30px))`, gridTemplateRows: 'repeat(7, auto)', gridAutoFlow: 'column' }}
      >
        {cells.map((c, i) => c.ymd ? (
          <button
            key={c.ymd}
            type="button"
            disabled={c.future}
            aria-label={`${c.ymd}: ${c.v}`}
            onClick={() => setSel(p => (p === c.ymd ? null : c.ymd))}
            className={cn('aspect-square rounded-[4px] transition-transform active:scale-90', sel === c.ymd && 'ring-2 ring-primary', c.future && 'opacity-30')}
            style={{ background: bg(level(c.v)) }}
          />
        ) : <span key={`pad-${i}`} />)}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Horizontal share bars (accounts, categories…)
 * ------------------------------------------------------------------ */
export function ShareBars({ rows }: {
  rows: { key: string; label: string; sub?: string; value: number; color: string; icon?: React.ReactNode }[]
}) {
  const total = rows.reduce((s, r) => s + r.value, 0)
  return (
    <ul className="space-y-4">
      {rows.map(r => {
        const pct = total > 0 ? (r.value / total) * 100 : 0
        return (
          <li key={r.key}>
            <div className="flex items-center gap-3">
              {r.icon}
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-semibold text-foreground truncate">{r.label}</p>
                {r.sub && <p className="text-[11.5px] text-muted-foreground truncate">{r.sub}</p>}
              </div>
              <div className="shrink-0 text-right">
                <Amount value={r.value} size="sm" className="text-foreground block" />
                <span className="text-[11px] font-semibold text-muted-foreground tabular-nums">{pct < 0.1 && pct > 0 ? '<0.1' : pct.toFixed(1)}%</span>
              </div>
            </div>
            <div className="mt-2 h-1.5 rounded-full bg-secondary overflow-hidden">
              <div className="h-full rounded-full" style={{ width: `${Math.max(2, pct)}%`, background: r.color }} />
            </div>
          </li>
        )
      })}
    </ul>
  )
}
