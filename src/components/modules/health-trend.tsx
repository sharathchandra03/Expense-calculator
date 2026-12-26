'use client'
import React from 'react'
import { ArrowDownRight, ArrowUpRight, LockKeyhole, Minus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useSubscription } from '@/providers/SubscriptionProvider'
import { summariseTrend, type HealthSnapshot } from '@/lib/health-history'

const W = 280
const H = 64
const PAD = 6

function Sparkline({ points }: { points: { date: string; score: number }[] }) {
  if (points.length < 2) return null
  const step = (W - PAD * 2) / (points.length - 1)
  const coords = points.map((p, i) => [PAD + i * step, PAD + (1 - p.score / 100) * (H - PAD * 2)] as const)
  const path = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const last = coords[coords.length - 1]
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-16 w-full" role="img" aria-label={`Score over the last ${points.length} checks, from ${points[0].score} to ${points[points.length - 1].score}`}>
      <path d={path} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="text-primary" />
      <circle cx={last[0]} cy={last[1]} r="4" className="fill-primary" />
    </svg>
  )
}

export function HealthTrend({ history, labels, onUpgrade }: {
  history: HealthSnapshot[]
  /** Signal id to display name. */
  labels: Record<string, string>
  onUpgrade: () => void
}) {
  const { can, loading } = useSubscription()
  const allowed = can('advanced_insights')
  const trend = summariseTrend(history)

  if (loading) return null

  if (!allowed) {
    return (
      <div className="flex items-center gap-3 rounded-[22px] border border-border bg-card p-4 shadow-card">
        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary"><LockKeyhole className="h-4 w-4" aria-hidden="true" /></div>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-bold text-foreground">Score trend</p>
          <p className="text-[12px] text-muted-foreground">See how your score and each signal change over time.{trend ? ` ${history.length} check${history.length === 1 ? '' : 's'} saved so far.` : ''}</p>
        </div>
        <button type="button" onClick={onUpgrade} className="min-h-10 rounded-xl bg-primary px-3 text-[12px] font-bold text-primary-foreground">View Plus</button>
      </div>
    )
  }

  if (!trend || trend.points.length < 2) {
    return (
      <div className="rounded-[22px] border border-border bg-card p-4 shadow-card">
        <p className="text-[14px] font-bold text-foreground">Score trend</p>
        <p className="mt-1 text-[12px] text-muted-foreground">Your first score is saved. Open this screen on another day to see the trend.</p>
      </div>
    )
  }

  const Icon = trend.direction === 'up' ? ArrowUpRight : trend.direction === 'down' ? ArrowDownRight : Minus
  return (
    <div className="rounded-[22px] border border-border bg-card p-4 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[14px] font-bold text-foreground">Score trend</p>
          <p className="text-[12px] text-muted-foreground">Since {new Date(`${trend.previous!.date}T00:00:00`).toLocaleDateString()}</p>
        </div>
        <span className={cn(
          'flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-bold',
          trend.direction === 'up' && 'bg-emerald-500/10 text-emerald-600',
          trend.direction === 'down' && 'bg-red-500/10 text-red-600',
          trend.direction === 'flat' && 'bg-secondary text-muted-foreground',
        )}>
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
          {trend.change > 0 ? '+' : ''}{trend.change}
        </span>
      </div>
      <Sparkline points={trend.points} />
      {trend.movers.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {trend.movers.slice(0, 3).map(m => (
            <li key={m.id} className="flex items-center justify-between text-[12px]">
              <span className="text-foreground">{labels[m.id] ?? m.id}</span>
              <span className={cn('font-semibold', m.change > 0 ? 'text-emerald-600' : 'text-red-600')}>
                {m.from} → {m.to}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
