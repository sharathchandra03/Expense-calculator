'use client'

import React from 'react'
import { Share2, TrendingDown, TrendingUp, Minus, Sparkles } from 'lucide-react'
import type { Transaction, Account } from '@/db/schema'
import { cn } from '@/lib/utils'
import { useToast } from '@/components/ui/toast-notification'
import type { PeriodTotals, StatWindow } from '@/lib/statistics-engine'

/* ------------------------------------------------------------------ *
 * Shared data handed to every Statistics tab.
 * ------------------------------------------------------------------ */
export interface StatData {
  window: StatWindow
  curTx: Transaction[]
  prevTx: Transaction[]
  accounts: Account[]
  cur: PeriodTotals
  prev: PeriodTotals
  /** "Last 1M" for presets, "Nov 25 – Dec 24" for custom ranges. */
  periodLabel: string
  /** Opens the export options sheet. */
  onExport: () => void
}

/* ------------------------------------------------------------------ *
 * Share: native share sheet when available, clipboard otherwise.
 * ------------------------------------------------------------------ */
export function useShare() {
  const { showToast } = useToast()
  return React.useCallback(async (title: string, text: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({ title, text })
        return
      }
      await navigator.clipboard.writeText(`${title}\n${text}`)
      showToast('Summary copied to clipboard', 'success')
    } catch (err) {
      // The user closing the share sheet is not an error.
      if (err instanceof DOMException && err.name === 'AbortError') return
      showToast('Could not share right now', 'error')
    }
  }, [showToast])
}

/* ------------------------------------------------------------------ *
 * Card chrome
 * ------------------------------------------------------------------ */
export function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('relative rounded-[1.6rem] bg-card border border-border/70 shadow-card overflow-hidden', className)}>
      {children}
    </section>
  )
}

export function CardHead({
  title, subtitle, onShare, right,
}: { title: string; subtitle?: string; onShare?: () => void; right?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-4">
      <div className="min-w-0">
        <h2 className="text-[16.5px] font-bold tracking-tight text-foreground">{title}</h2>
        {subtitle && <p className="text-[12.5px] text-muted-foreground mt-0.5">{subtitle}</p>}
      </div>
      {right}
      {onShare && (
        <button
          type="button"
          onClick={onShare}
          aria-label={`Share ${title}`}
          className="w-11 h-11 -mr-2.5 -mt-2.5 rounded-full flex items-center justify-center text-muted-foreground hover:bg-secondary active:scale-95 transition shrink-0"
        >
          <Share2 className="w-[17px] h-[17px]" strokeWidth={2.2} />
        </button>
      )}
    </div>
  )
}

export function Eyebrow({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p className={cn('text-[10.5px] font-bold uppercase tracking-[0.08em] text-muted-foreground', className)}>
      {children}
    </p>
  )
}

/* ------------------------------------------------------------------ *
 * Change chip: "+12%", "New" (no baseline), or a flat dash.
 * `invert` is for expenses, where a rise is bad.
 * ------------------------------------------------------------------ */
export function DeltaChip({
  value, invert = false, className,
}: { value: number | null; invert?: boolean; className?: string }) {
  if (value === null) {
    return (
      <span className={cn('inline-flex items-center rounded-full bg-primary/12 px-2 py-0.5 text-[11px] font-bold text-primary whitespace-nowrap', className)}>
        New
      </span>
    )
  }
  const rounded = Math.round(value)
  const flat = rounded === 0
  const good = invert ? rounded < 0 : rounded > 0
  const tone = flat ? 'text-muted-foreground bg-secondary' : good ? 'text-positive bg-positive/12' : 'text-negative bg-negative/12'
  const Icon = flat ? Minus : rounded > 0 ? TrendingUp : TrendingDown
  const big = Math.abs(rounded) > 999
  const shown = big ? '999' : String(Math.abs(rounded))
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-bold tabular-nums whitespace-nowrap', tone, className)}>
      <Icon className="w-3 h-3 shrink-0" strokeWidth={2.6} />
      {flat ? '0%' : `${rounded > 0 ? '+' : '-'}${shown}%${big ? '+' : ''}`}
    </span>
  )
}

/* ------------------------------------------------------------------ *
 * Small stat: label above a value. Value is passed in (usually <Amount/>).
 * ------------------------------------------------------------------ */
export function StatTile({
  label, children, className, hint,
}: { label: string; children: React.ReactNode; className?: string; hint?: React.ReactNode }) {
  return (
    <div className={cn('min-w-0 rounded-2xl bg-secondary/60 px-3.5 py-3', className)}>
      <p className="text-[11.5px] font-semibold text-muted-foreground truncate">{label}</p>
      <div className="mt-1 min-w-0 overflow-hidden">{children}</div>
      {hint && <div className="mt-1">{hint}</div>}
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Insight rows
 * ------------------------------------------------------------------ */
export function InsightList({ items }: { items: { id: string; tone: 'good' | 'warn' | 'bad' | 'info'; title: string; detail: string }[] }) {
  const dot: Record<string, string> = {
    good: 'bg-positive', warn: 'bg-amber-400', bad: 'bg-negative', info: 'bg-primary',
  }
  return (
    <ul className="px-5 pb-3 divide-y divide-border/50">
      {items.map(i => (
        <li key={i.id} className="flex gap-3 py-3.5 first:pt-0">
          <span className={cn('mt-[7px] h-2 w-2 rounded-full shrink-0', dot[i.tone])} />
          <div className="min-w-0">
            <p className="text-[14px] font-bold text-foreground leading-snug">{i.title}</p>
            <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted-foreground">{i.detail}</p>
          </div>
        </li>
      ))}
    </ul>
  )
}

export function InsightsCard({
  items, onShare,
}: { items: React.ComponentProps<typeof InsightList>['items']; onShare?: () => void }) {
  return (
    <Card>
      <CardHead
        title="Insights"
        subtitle="Found in your own numbers"
        onShare={onShare}
        right={<Sparkles className="w-4 h-4 text-primary mt-1 shrink-0" />}
      />
      {items.length > 0
        ? <InsightList items={items} />
        : <p className="px-5 pb-6 text-[13px] text-muted-foreground">Add a few transactions in this period and insights will appear here.</p>}
    </Card>
  )
}

export function EmptyBlock({ title, text }: { title: string; text: string }) {
  return (
    <div className="px-5 py-10 text-center">
      <p className="text-[14px] font-bold text-foreground">{title}</p>
      <p className="mt-1 text-[12.5px] text-muted-foreground">{text}</p>
    </div>
  )
}

/** Legend dot + label used under charts. */
export function LegendDot({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-muted-foreground">
      <span
        className="h-[3px] w-4 rounded-full"
        style={dashed ? { backgroundImage: `repeating-linear-gradient(90deg, ${color} 0 4px, transparent 4px 7px)` } : { background: color }}
      />
      {label}
    </span>
  )
}

/** Signed money text used inside share summaries. */
export const signedText = (n: number, fmt: (x: number) => string) => `${n < 0 ? '-' : ''}${fmt(Math.abs(n))}`
