'use client'

import { InfoTip } from '@/components/ui/info-tip'
import { HeroStars } from '@/components/ui/hero-stars'
import React, { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, ArrowLeft, ChevronRight, Lightbulb, PiggyBank, Radar, TrendingDown, Trophy, Waves, Tag } from 'lucide-react'
import { db } from '@/db/schema'
import { cn, formatCurrency } from '@/lib/utils'
import { goBack } from '@/lib/navigation'
import { InsightEngine, type InsightKind, type RichInsight } from '@/services/InsightEngine'
import { SegmentedControl } from '@/components/ui/segmented-control'

/* ------------------------------------------------------------------ *
 * Money Intelligence: every finding from InsightEngine, grouped and explained,
 * with a concrete recommendation and a shortcut to act on it.
 * Recomputes live whenever data changes.
 * ------------------------------------------------------------------ */

export const KIND_STYLE: Record<InsightKind, { label: string; icon: React.ElementType; color: string }> = {
  alert: { label: 'Needs attention', icon: AlertTriangle, color: '#f43f5e' },
  opportunity: { label: 'Save money', icon: PiggyBank, color: '#f59e0b' },
  pattern: { label: 'Your habits', icon: Waves, color: '#6d5efc' },
  win: { label: 'Going well', icon: Trophy, color: '#10b981' },
}

type Filter = 'all' | InsightKind

export function InsightsScreen({ onNavigateToTab }: { onNavigateToTab: (tab: string) => void }) {
  const transactions = useLiveQuery(() => db.transactions.toArray())
  const budgets = useLiveQuery(() => db.budgets.toArray()) ?? []
  const accounts = useLiveQuery(() => db.accounts.toArray()) ?? []
  const bills = useLiveQuery(() => db.bills.toArray()) ?? []
  const subscriptions = useLiveQuery(() => db.subscriptions.toArray()) ?? []
  const goals = useLiveQuery(() => db.goals.toArray()) ?? []
  const lending = useLiveQuery(() => db.lending.toArray()) ?? []
  const plannedPayments = useLiveQuery(() => db.plannedPayments.toArray()) ?? []
  const [filter, setFilter] = useState<Filter>('all')

  const report = useMemo(
    () => InsightEngine.analyse({ transactions: transactions ?? [], budgets, accounts, bills, subscriptions, goals, lending, plannedPayments }),
    [transactions, budgets, accounts, bills, subscriptions, goals, lending, plannedPayments]
  )
  const counts = useMemo(() => {
    const c: Record<InsightKind, number> = { alert: 0, opportunity: 0, pattern: 0, win: 0 }
    report.insights.forEach(i => { c[i.kind]++ })
    return c
  }, [report])
  const list = filter === 'all' ? report.insights : report.insights.filter(i => i.kind === filter)
  const m = report.meta

  return (
    <div className="-mx-5 -mt-6 min-h-full bg-background pb-8">
      {/* Header */}
      <header className="hero-gradient isolate relative overflow-hidden rounded-b-[28px] px-5 pb-6 pt-6 text-white">
        <HeroStars />
        <div className="pointer-events-none absolute -right-12 -top-16 h-48 w-48 rounded-full bg-white/10 blur-2xl" />
        <div className="relative flex items-center gap-3">
          <button
            onClick={goBack}
            aria-label="Back"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-[22px] font-bold leading-tight">
              Money Intelligence <Radar className="h-5 w-5 text-[#fde68a]" />
            </h1>
            <p className="text-[12px] text-white/70">
              {m.transactionsAnalysed} transactions read across categories, labels, notes and payment modes{m.baselineMonths ? `, measured against your last ${m.baselineMonths} month${m.baselineMonths > 1 ? 's' : ''}` : ''}
            </p>
          </div>
        </div>

        {/* Month at a glance */}
        <div
          className="relative mt-5 grid grid-cols-3 rounded-[20px] p-3.5 ring-1 ring-white/15"
          style={{ background: 'linear-gradient(180deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0.06) 100%)' }}
        >
          <Stat label="Spent so far" value={formatShort(m.monthToDateSpend)} />
          <Stat
            label="Month-end forecast"
            value={m.projectedMonthSpend !== null ? formatShort(m.projectedMonthSpend) : '—'}
            tone={m.projectedMonthSpend !== null && m.usualMonthSpend ? (m.projectedMonthSpend > m.usualMonthSpend * 1.05 ? 'bad' : 'good') : undefined}
            divider
          />
          <Stat
            label="Savings rate"
            value={m.savingsRate !== null ? `${Math.round(m.savingsRate * 100)}%` : '—'}
            tone={m.savingsRate !== null ? (m.savingsRate < 0 ? 'bad' : m.savingsRate >= 0.2 ? 'good' : undefined) : undefined}
            divider
          />
        </div>
        {m.usualMonthSpend !== null && (
          <p className="relative mt-2 text-center text-[11px] text-white/70">
            Your usual month: {formatCurrency(Math.round(m.usualMonthSpend))}
            {m.topCategory ? ` · biggest category: ${m.topCategory.name} (${Math.round(m.topCategory.share * 100)}%)` : ''}
          </p>
        )}
      </header>

      <div className="space-y-4 px-4 pt-4">
        <SegmentedControl
          ariaLabel="Insight type"
          size="sm"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all' as Filter, label: `All ${report.insights.length}` },
            { value: 'alert' as Filter, label: `Alerts ${counts.alert}`, color: KIND_STYLE.alert.color },
            { value: 'opportunity' as Filter, label: `Save ${counts.opportunity}`, color: KIND_STYLE.opportunity.color },
            { value: 'pattern' as Filter, label: `Habits ${counts.pattern}`, color: KIND_STYLE.pattern.color },
            { value: 'win' as Filter, label: `Wins ${counts.win}`, color: KIND_STYLE.win.color },
          ]}
        />

        <AnimatePresence mode="popLayout" initial={false}>
          {list.length ? (
            list.map((ins, i) => (
              <motion.div
                key={ins.id}
                layout
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0, transition: { delay: Math.min(i, 6) * 0.04 } }}
                exit={{ opacity: 0, scale: 0.97 }}
              >
                <InsightCard insight={ins} onAction={onNavigateToTab} />
              </motion.div>
            ))
          ) : (
            <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="rounded-[22px] border border-border bg-card px-5 py-10 text-center shadow-card">
              <TrendingDown className="mx-auto h-8 w-8 text-muted-foreground" />
              <p className="mt-2 text-[14px] font-semibold text-foreground">Nothing in this group right now</p>
              <p className="mt-1 text-[12px] text-muted-foreground">Insights refresh automatically as you add transactions.</p>
            </motion.div>
          )}
        </AnimatePresence>

        <p className="flex items-center justify-center gap-1 px-2 pt-2 text-center text-[11px] leading-relaxed text-muted-foreground">
          Calculated on your device
          <InfoTip title="How insights work">
            Insights are calculated on your device from your own data. Transfers between your accounts and money lent or borrowed are not counted as spending.
          </InfoTip>
        </p>
      </div>
    </div>
  )
}

export function InsightCard({ insight, onAction, compact }: { insight: RichInsight; onAction?: (tab: string) => void; compact?: boolean }) {
  const st = KIND_STYLE[insight.kind]
  const Icon = st.icon
  const showFooter = !compact && (insight.basis || (insight.action && onAction))
  return (
    <div className="relative overflow-hidden rounded-[22px] border border-border bg-card shadow-card">
      <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ background: `linear-gradient(180deg, ${st.color}, ${st.color}55)` }} />
      <div className="flex items-center gap-3.5 py-4 pl-5 pr-4">
        <span
          className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl ring-1"
          style={{ background: `linear-gradient(145deg, ${st.color}26, ${st.color}0d)`, ['--tw-ring-color' as string]: `${st.color}33` }}
        >
          <Icon className="h-5 w-5" style={{ color: st.color }} strokeWidth={2.1} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-h-[22px] items-center justify-between gap-2">
            <p className="text-[10.5px] font-bold uppercase tracking-[0.08em]" style={{ color: st.color }}>{st.label}</p>
            {insight.metric && (
              <span className="flex-shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums" style={{ backgroundColor: `${st.color}14`, color: st.color }}>
                {insight.metric}
              </span>
            )}
          </div>
          <p className="text-[14.5px] font-semibold leading-snug text-foreground">{insight.title}</p>
          <p className={cn('mt-1 text-[12.5px] leading-relaxed text-muted-foreground', compact && 'line-clamp-2')}>{insight.message}</p>
        </div>
      </div>
      {!compact && insight.recommendation && (
        <div className="mx-4 mb-3 ml-5 flex items-center gap-3 rounded-2xl bg-secondary/60 px-3 py-2.5">
          <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-xl bg-amber-500/15">
            <Lightbulb className="h-4 w-4 text-amber-500" strokeWidth={2.2} />
          </span>
          <p className="min-w-0 flex-1 text-[12px] leading-relaxed text-foreground"><span className="font-semibold">Recommended: </span>{insight.recommendation}</p>
        </div>
      )}
      {showFooter && (
        <div className="flex min-h-[44px] items-center justify-between gap-2 border-t border-border pl-5 pr-3">
          {insight.basis ? (
            <span className="flex min-w-0 items-center gap-1.5 text-[10.5px] font-medium text-muted-foreground">
              <Tag className="h-3 w-3 flex-shrink-0" strokeWidth={2.2} />
              <span className="truncate">Read from {insight.basis.toLowerCase()}</span>
            </span>
          ) : <span />}
          {insight.action && onAction && (
            <button
              type="button"
              onClick={() => onAction(insight.action!.tab)}
              className="flex h-8 flex-shrink-0 items-center gap-0.5 rounded-full px-3 text-[12px] font-semibold text-primary hover:bg-secondary/60"
            >
              {insight.action.label}
              <ChevronRight className="h-4 w-4" />
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function Stat({ label, value, tone, divider }: { label: string; value: string; tone?: 'good' | 'bad'; divider?: boolean }) {
  return (
    <div className={cn('flex min-w-0 flex-col items-center px-1 text-center', divider && 'border-l border-white/20')}>
      <span className="text-[10.5px] font-medium text-white/70">{label}</span>
      <span
        className="mt-1 whitespace-nowrap text-[15px] font-bold tabular-nums"
        style={{ color: tone === 'bad' ? '#fda4af' : tone === 'good' ? '#86efac' : '#fff' }}
      >
        {value}
      </span>
    </div>
  )
}

/** ₹1.2L / ₹45.3K style for tight stat cells (full value is elsewhere). */
function formatShort(v: number) {
  const full = formatCurrency(Math.round(v))
  const symbol = full.replace(/[\d,.\-\s]/g, '')
  const a = Math.abs(v)
  if (a >= 1e7) return `${symbol}${(v / 1e7).toFixed(1)}Cr`
  if (a >= 1e5) return `${symbol}${(v / 1e5).toFixed(1)}L`
  if (a >= 1e4) return `${symbol}${(v / 1e3).toFixed(1)}K`
  return full.replace(/\.00$/, '')
}
