'use client'

import React, { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronLeft, ChevronRight, ChevronDown, ArrowRight } from 'lucide-react'
import { Amount } from '@/components/ui/amount'
import { cn } from '@/lib/utils'
import { Panel } from './ledger-ui'
import {
  compactAmount, inRange, longMonth, makePeriod, rangeLabel, shortMonth, summarize, tap, todayISO, weeksIn,
  type FlowColors, type LedgerRow, type Period,
} from './ledger-utils'

/** Twelve months of the viewed year: bars, totals, and an expandable week-by-week breakdown. */
export function LedgerMonthly({ period, rows, startDay, weekStart, colors, onChangeYear, onOpenMonth }: {
  period: Period
  rows: LedgerRow[]
  startDay: number
  weekStart: number
  colors: FlowColors
  onChangeYear: (delta: number) => void
  onOpenMonth: (month: number) => void
}) {
  const today = todayISO()
  const year = period.year
  const [expanded, setExpanded] = useState<number | null>(period.month)

  const months = useMemo(() => {
    return Array.from({ length: 12 }, (_, m) => {
      const p = makePeriod(year, m, startDay)
      const list = rows.filter(r => inRange(r.date, p.start, p.end))
      return { m, p, list, ...summarize(list) }
    })
  }, [rows, year, startDay])

  const yearIncome = months.reduce((s, x) => s + x.income, 0)
  const yearExpense = months.reduce((s, x) => s + x.expense, 0)
  const yearNet = yearIncome - yearExpense
  const maxBar = Math.max(1, ...months.map(x => Math.max(x.income, x.expense)))
  const activeMonths = months.filter(x => x.count > 0).length
  const currentP = makePeriod(new Date(today + 'T00:00:00').getFullYear(), new Date(today + 'T00:00:00').getMonth(), startDay)

  return (
    <div className="space-y-4 px-4 pt-4">
      {/* Year pager + totals + chart */}
      <Panel>
        <div className="flex items-center justify-between">
          <button onClick={() => onChangeYear(-1)} aria-label="Previous year" className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary active:scale-95">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <div className="text-center">
            <p className="text-[18px] font-extrabold leading-none text-foreground">{year}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">{activeMonths} active {activeMonths === 1 ? 'month' : 'months'}</p>
          </div>
          <button onClick={() => onChangeYear(1)} aria-label="Next year" className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary active:scale-95">
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 divide-y divide-border rounded-2xl bg-secondary/50 px-3.5">
          <Stat label="Income" color={colors.income} value={yearIncome} />
          <Stat label="Expenses" color={colors.expense} value={yearExpense} />
          <Stat label="Net" color={yearNet >= 0 ? colors.income : colors.expense} value={yearNet} signed />
        </div>

        <div className="mt-4 flex h-[110px] items-end gap-1" role="img" aria-label={`Income and expenses by month for ${year}`}>
          {months.map(x => {
            const isViewing = x.m === period.month
            return (
              <button
                key={x.m}
                type="button"
                onClick={() => { tap(6); setExpanded(x.m) }}
                aria-label={`${longMonth(x.m)}: income ${compactAmount(x.income)}, expenses ${compactAmount(x.expense)}`}
                className={cn('flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1 rounded-lg px-px pb-0.5 transition-colors', isViewing && 'bg-primary/10')}
              >
                <span className="flex w-full flex-1 items-end justify-center gap-px">
                  <motion.span
                    initial={{ height: 0 }} animate={{ height: `${(x.income / maxBar) * 100}%` }}
                    transition={{ duration: 0.4, ease: 'easeOut' }}
                    className="w-1/2 max-w-[7px] rounded-t-[3px]" style={{ background: colors.income, minHeight: x.income > 0 ? 2 : 0 }}
                  />
                  <motion.span
                    initial={{ height: 0 }} animate={{ height: `${(x.expense / maxBar) * 100}%` }}
                    transition={{ duration: 0.4, ease: 'easeOut' }}
                    className="w-1/2 max-w-[7px] rounded-t-[3px]" style={{ background: colors.expense, minHeight: x.expense > 0 ? 2 : 0 }}
                  />
                </span>
                <span className={cn('text-[9.5px] font-semibold', isViewing ? 'text-primary' : 'text-muted-foreground')}>{shortMonth(x.m).slice(0, 1)}</span>
              </button>
            )
          })}
        </div>
      </Panel>

      {/* Month list */}
      <div className="overflow-hidden rounded-[20px] border border-border bg-card shadow-card">
        {months.map(x => {
          const isOpen = expanded === x.m
          const isCurrent = x.p.start === currentP.start
          const future = x.p.start > today
          const weeks = isOpen ? weeksIn(x.p.start, x.p.end, weekStart) : []
          return (
            <div key={x.m} className="border-b border-border last:border-b-0">
              <button
                type="button"
                onClick={() => { tap(6); setExpanded(isOpen ? null : x.m) }}
                aria-expanded={isOpen}
                className={cn('flex w-full items-center gap-3 px-4 py-3 text-left transition-colors active:bg-secondary/70', x.m === period.month && 'bg-primary/[0.06]')}
              >
                <ChevronDown className={cn('h-4 w-4 flex-shrink-0 text-muted-foreground transition-transform', !isOpen && '-rotate-90')} />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 text-[14.5px] font-bold text-foreground">
                    {longMonth(x.m)}
                    {isCurrent && <span className="rounded-full bg-primary px-1.5 py-px text-[9px] font-bold uppercase text-primary-foreground">Now</span>}
                  </p>
                  <p className="text-[11px] text-muted-foreground">{rangeLabel(x.p.start, x.p.end)}</p>
                </div>
                {x.count > 0 || !future ? (
                  <div className="flex flex-shrink-0 flex-col items-end gap-0.5">
                    <span style={{ color: colors.expense }}><Amount value={x.expense} size="sm" className="font-bold" /></span>
                    <span className="inline-flex items-baseline text-[11px] font-semibold tabular-nums" style={{ color: colors.income }}>
                      +<Amount value={x.income} size="sm" className="!text-[11px] font-semibold" />
                    </span>
                  </div>
                ) : <span className="text-[11px] text-muted-foreground">Upcoming</span>}
              </button>

              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.22 }} className="overflow-hidden bg-secondary/40"
                  >
                    <div className="space-y-px px-4 pb-3 pt-1">
                      {weeks.map((w, i) => {
                        const wl = x.list.filter(r => inRange(r.date, w.start, w.end))
                        const s = summarize(wl)
                        const wNet = s.income - s.expense
                        const isNow = inRange(today, w.start, w.end)
                        return (
                          <div key={w.start} className={cn('flex items-center gap-2 rounded-xl px-2 py-2', isNow && 'bg-card shadow-sm')}>
                            <span className="w-[74px] flex-shrink-0 text-[11px] font-medium text-muted-foreground">
                              <span className="block text-[10px] uppercase tracking-wide text-muted-foreground/70">Week {i + 1}</span>
                              {rangeLabel(w.start, w.end).replace(/ – /, '–')}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="h-1.5 overflow-hidden rounded-full bg-border">
                                <div
                                  className="h-full rounded-full"
                                  style={{ width: `${s.income + s.expense > 0 ? (s.expense / (s.income + s.expense)) * 100 : 0}%`, background: colors.expense }}
                                />
                              </div>
                            </div>
                            <div className="flex flex-shrink-0 flex-col items-end">
                              <span style={{ color: colors.expense }}><Amount value={s.expense} size="sm" className="!text-[11.5px] font-bold" /></span>
                              {s.count > 0 && (
                                <span className="text-[10.5px] font-medium tabular-nums" style={{ color: wNet >= 0 ? colors.income : colors.expense }}>
                                  {wNet >= 0 ? '+' : '-'}{compactAmount(wNet)}
                                </span>
                              )}
                            </div>
                          </div>
                        )
                      })}
                      <button
                        type="button"
                        onClick={() => onOpenMonth(x.m)}
                        className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-[12.5px] font-bold text-primary active:bg-primary/10"
                      >
                        See {shortMonth(x.m)} transactions <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Stat({ label, value, color, signed }: { label: string; value: number; color: string; signed?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <p className="text-[12px] font-semibold text-muted-foreground">{label}</p>
      <span style={{ color }}><Amount value={value} size="md" signed={signed} className="font-bold" /></span>
    </div>
  )
}
