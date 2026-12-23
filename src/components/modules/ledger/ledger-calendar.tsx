'use client'

import React, { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { CalendarX2, Flame, Wallet } from 'lucide-react'
import { Amount } from '@/components/ui/amount'
import { cn } from '@/lib/utils'
import { DayCard, type RowContext } from './ledger-row'
import { Panel } from './ledger-ui'
import {
  addDays, compactAmount, groupByDay, inRange, longDate, parseISO, shortMonth, tap, todayISO,
  weekdayOrder, weekdayShort, weeksIn, type LedgerRow, type Period,
} from './ledger-utils'

/** Month grid with per-day totals, spending heat, and a day panel listing that day's entries. */
export function LedgerCalendar({ period, rows, ctx, weekStart }: {
  period: Period
  rows: LedgerRow[]
  ctx: RowContext
  weekStart: number
}) {
  const { colors } = ctx
  const today = todayISO()
  const [picked, setPicked] = useState<string | null>(null)

  const byDay = useMemo(() => {
    const m = new Map<string, { income: number; expense: number; rows: LedgerRow[] }>()
    for (const g of groupByDay(rows)) m.set(g.date, { income: g.income, expense: g.expense, rows: g.rows })
    return m
  }, [rows])

  const maxExpense = useMemo(() => Math.max(0, ...Array.from(byDay.values()).map(d => d.expense)), [byDay])

  // Default selection: today when inside the period, otherwise the latest day with entries.
  const fallback = inRange(today, period.start, period.end)
    ? today
    : Array.from(byDay.keys()).sort().pop() ?? period.start
  const selected = picked && inRange(picked, period.start, period.end) ? picked : fallback

  // Grid: whole weeks covering the period; days outside the period are shown faded and inert.
  const weeks = useMemo(() => {
    const first = weeksIn(period.start, period.end, weekStart)
    return first.map(w => {
      const startDow = parseISO(w.start).getDay()
      const lead = (startDow - weekStart + 7) % 7
      const gridStart = addDays(w.start, -lead)
      return Array.from({ length: 7 }, (_, i) => addDays(gridStart, i))
    })
  }, [period.start, period.end, weekStart])

  const stats = useMemo(() => {
    const lastDay = today < period.end ? (today < period.start ? period.start : today) : period.end
    const elapsed = today < period.start ? 0 : Math.round((parseISO(lastDay).getTime() - parseISO(period.start).getTime()) / 86_400_000) + 1
    let spendDays = 0
    byDay.forEach((d, date) => { if (d.expense > 0 && date <= lastDay) spendDays++ })
    let topDate = ''
    let topAmount = 0
    byDay.forEach((d, date) => { if (d.expense > topAmount) { topAmount = d.expense; topDate = date } })
    return { noSpend: Math.max(0, elapsed - spendDays), topDate, topAmount, active: byDay.size }
  }, [byDay, period.start, period.end, today])

  const sel = byDay.get(selected)
  const selGroup = sel ? groupByDay(sel.rows)[0] : null
  const order = weekdayOrder(weekStart)

  return (
    <div className="space-y-4 px-4 pt-4">
      <Panel className="p-2.5">
        <div className="grid grid-cols-7 pb-1.5">
          {order.map(dow => (
            <div
              key={dow}
              className={cn('py-1 text-center text-[10.5px] font-bold uppercase tracking-wide', dow === 0 ? 'text-red-500' : dow === 6 ? 'text-blue-500' : 'text-muted-foreground')}
            >
              {weekdayShort(dow).slice(0, 3)}
            </div>
          ))}
        </div>

        <div className="space-y-1">
          {weeks.map((week, wi) => (
            <div key={wi} className="grid grid-cols-7 gap-1">
              {week.map(date => {
                const inside = inRange(date, period.start, period.end)
                if (!inside) return <div key={date} className="min-h-[58px] rounded-xl opacity-20" />
                const d = parseISO(date)
                const data = byDay.get(date)
                const isToday = date === today
                const isSel = date === selected
                const heat = data && maxExpense > 0 ? data.expense / maxExpense : 0
                const dow = d.getDay()
                return (
                  <button
                    key={date}
                    type="button"
                    onClick={() => { tap(6); setPicked(date) }}
                    aria-label={`${longDate(date)}${data ? `, ${data.rows.length} entries` : ', no entries'}`}
                    aria-pressed={isSel}
                    className={cn(
                      'relative flex min-h-[58px] flex-col items-stretch rounded-xl px-1 pb-1 pt-1 text-center transition-all active:scale-95',
                      isSel ? 'ring-2 ring-primary ring-offset-1 ring-offset-card' : 'hover:bg-secondary/60'
                    )}
                    style={heat > 0 ? { backgroundColor: `rgba(239,68,68,${0.05 + heat * 0.16})` } : undefined}
                  >
                    <span
                      className={cn(
                        'mx-auto flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-bold tabular-nums',
                        isToday ? 'bg-primary text-primary-foreground' : dow === 0 ? 'text-red-500' : dow === 6 ? 'text-blue-500' : 'text-foreground'
                      )}
                    >
                      {d.getDate()}
                    </span>
                    {data && (
                      <span className="mt-0.5 flex flex-col leading-[1.15] tabular-nums">
                        {data.income > 0 && (
                          <span className="truncate text-[9.5px] font-bold" style={{ color: colors.income }}>{compactAmount(data.income)}</span>
                        )}
                        {data.expense > 0 && (
                          <span className="truncate text-[9.5px] font-bold" style={{ color: colors.expense }}>{compactAmount(data.expense)}</span>
                        )}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          ))}
        </div>

        <div className="mt-2 flex items-center justify-center gap-4 pt-1 text-[10.5px] text-muted-foreground">
          <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full" style={{ background: colors.income }} />Income</span>
          <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full" style={{ background: colors.expense }} />Expense</span>
          <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-red-500/25" />Heavier spend</span>
        </div>
      </Panel>

      {/* Insights for the month */}
      <div className="grid grid-cols-2 gap-3">
        <Panel className="p-3.5">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground"><Flame className="h-3.5 w-3.5 text-orange-500" />Biggest spend day</p>
          {stats.topAmount > 0 ? (
            <>
              <div className="mt-1.5" style={{ color: colors.expense }}><Amount value={stats.topAmount} size="md" /></div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">{parseISO(stats.topDate).getDate()} {shortMonth(parseISO(stats.topDate).getMonth())}</p>
            </>
          ) : <p className="mt-1.5 text-[13px] font-semibold text-muted-foreground">No spending</p>}
        </Panel>
        <Panel className="p-3.5">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground"><Wallet className="h-3.5 w-3.5 text-emerald-500" />No-spend days</p>
          <p className="mt-1.5 text-[18px] font-extrabold tabular-nums text-foreground">{stats.noSpend}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">{stats.active} active {stats.active === 1 ? 'day' : 'days'}</p>
        </Panel>
      </div>

      {/* Selected day */}
      <motion.div key={selected} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
        {selGroup ? (
          <DayCard group={selGroup} ctx={ctx} />
        ) : (
          <Panel className="flex flex-col items-center py-8 text-center">
            <CalendarX2 className="h-6 w-6 text-muted-foreground" />
            <p className="mt-2 text-[14px] font-semibold text-foreground">{longDate(selected)}</p>
            <p className="mt-0.5 text-[12px] text-muted-foreground">Nothing recorded on this day.</p>
          </Panel>
        )}
      </motion.div>
    </div>
  )
}

