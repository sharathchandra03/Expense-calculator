'use client'

import React, { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { motion } from 'framer-motion'
import { Download } from 'lucide-react'
import { db, type Account, type Transaction } from '@/db/schema'
import { cn } from '@/lib/utils'
import { CalendarDatePicker } from '@/components/ui/calendar-date-picker'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { BackButton } from '@/components/ui/back-button'
import { ExportSheet } from '@/components/modules/export-sheet'
import { buildWindow, inRange, parseYMD, periodTotals, toYMD } from '@/lib/statistics-engine'
import { CashFlowTab, IncomeTab, SpendingTab } from './flow-tabs'
import { AssetsTab, CreditTab, ReportsTab } from './more-tabs'
import type { StatData } from './primitives'

type StatTab = 'cashflow' | 'spending' | 'income' | 'credit' | 'reports' | 'assets'
type RangeKey = '7d' | '1m' | '6m' | '1y' | 'custom'

const TABS: { key: StatTab; label: string }[] = [
  { key: 'cashflow', label: 'Cash-flow' },
  { key: 'spending', label: 'Spending' },
  { key: 'income', label: 'Income' },
  { key: 'credit', label: 'Credit' },
  { key: 'reports', label: 'Reports' },
  { key: 'assets', label: 'Assets' },
]

const RANGES: { key: Exclude<RangeKey, 'custom'>; label: string; days: number }[] = [
  { key: '7d', label: '7D', days: 7 },
  { key: '1m', label: '1M', days: 30 },
  { key: '6m', label: '6M', days: 182 },
  { key: '1y', label: '1Y', days: 365 },
]

const fmtShort = (ymd: string) =>
  parseYMD(ymd).toLocaleDateString('en-US', { day: 'numeric', month: 'short' })
const fmtLong = (ymd: string) =>
  parseYMD(ymd).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })

export function Statistics() {
  const [tab, setTab] = useState<StatTab>('cashflow')
  const [range, setRange] = useState<RangeKey>('1m')
  const [exportOpen, setExportOpen] = useState(false)

  const [customStart, setCustomStart] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() - 29)
    return toYMD(d)
  })
  const [customEnd, setCustomEnd] = useState(() => toYMD(new Date()))
  const [picker, setPicker] = useState<null | 'start' | 'end'>(null)

  const txQuery = useLiveQuery(() => db.transactions.toArray())
  const accQuery = useLiveQuery(() => db.accounts.toArray())
  const loading = txQuery === undefined || accQuery === undefined
  const allTx: Transaction[] = React.useMemo(() => (Array.isArray(txQuery) ? txQuery : []), [txQuery])
  const accounts: Account[] = React.useMemo(() => (Array.isArray(accQuery) ? accQuery : []), [accQuery])

  const isCustom = range === 'custom'
  const preset = RANGES.find(r => r.key === range)

  const window = React.useMemo(
    () => buildWindow(isCustom || !preset
      ? { kind: 'custom', start: customStart, end: customEnd }
      : { kind: 'preset', days: preset.days }),
    [isCustom, preset, customStart, customEnd],
  )

  const curTx = React.useMemo(() => inRange(allTx, window.startYMD, window.endYMD), [allTx, window])
  const prevTx = React.useMemo(() => inRange(allTx, window.prevStartYMD, window.prevEndYMD), [allTx, window])
  const cur = React.useMemo(() => periodTotals(curTx, window.days), [curTx, window.days])
  const prev = React.useMemo(() => periodTotals(prevTx, window.days), [prevTx, window.days])

  const spanLabel = `${fmtShort(window.startYMD)} – ${fmtShort(window.endYMD)}`
  const periodLabel = isCustom || !preset ? spanLabel : `Last ${preset.label}`

  const data: StatData = {
    window, curTx, prevTx, accounts, cur, prev, periodLabel,
    onExport: () => setExportOpen(true),
  }

  /* Keep the active tab fully visible in the scrolling tab strip. */
  const tabRefs = React.useRef<Record<string, HTMLButtonElement | null>>({})
  React.useEffect(() => {
    tabRefs.current[tab]?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' })
  }, [tab])

  return (
    <div className="flex flex-col space-y-5 pb-8">
      {/* ===== Header ===== */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <BackButton />
          <div className="min-w-0">
            <h1 className="text-xl font-bold tracking-tight text-foreground">Statistics</h1>
            <p className="mt-0.5 text-[13px] text-muted-foreground">{fmtLong(window.startYMD)} – {fmtLong(window.endYMD)}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setExportOpen(true)}
          aria-label="Download data"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border/70 bg-card text-foreground shadow-card active:scale-95 transition"
        >
          <Download className="h-[18px] w-[18px]" strokeWidth={2.3} />
        </button>
      </div>

      {/* ===== Date range (top) ===== */}
      <SegmentedControl
        ariaLabel="Date range"
        value={range}
        onChange={v => {
          setRange(v as RangeKey)
          if (v === 'custom') setPicker('start')
        }}
        options={[...RANGES.map(r => ({ value: r.key as string, label: r.label })), { value: 'custom', label: 'Custom' }]}
      />

      {isCustom && (
        <div className="flex items-center gap-2">
          {(['start', 'end'] as const).map((which, i) => (
            <React.Fragment key={which}>
              {i === 1 && <span className="shrink-0 text-[13px] font-bold text-muted-foreground">→</span>}
              <button
                type="button"
                onClick={() => setPicker(which)}
                className="flex min-h-[56px] min-w-0 flex-1 flex-col items-start rounded-2xl border border-border/60 bg-secondary/60 px-4 py-2.5 text-left transition-colors hover:bg-secondary"
              >
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">{which === 'start' ? 'From' : 'To'}</span>
                <span className="w-full truncate text-[14px] font-bold text-foreground">{fmtLong(which === 'start' ? customStart : customEnd)}</span>
              </button>
            </React.Fragment>
          ))}
        </div>
      )}

      <CalendarDatePicker
        key={`s-${customStart}`}
        open={picker === 'start'}
        value={customStart}
        onConfirm={date => {
          setCustomStart(date)
          if (date > customEnd) setCustomEnd(date)
          setPicker(null)
        }}
        onCancel={() => setPicker(null)}
      />
      <CalendarDatePicker
        key={`e-${customEnd}`}
        open={picker === 'end'}
        value={customEnd}
        onConfirm={date => {
          setCustomEnd(date)
          if (date < customStart) setCustomStart(date)
          setPicker(null)
        }}
        onCancel={() => setPicker(null)}
      />

      {/* ===== Section tabs ===== */}
      <div role="tablist" aria-label="Statistics sections" className="no-scrollbar -mx-1 flex gap-1 overflow-x-auto border-b border-border/50 px-1">
        {TABS.map(t => {
          const active = tab === t.key
          return (
            <button
              key={t.key}
              ref={el => { tabRefs.current[t.key] = el }}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.key)}
              className={cn(
                'relative min-h-[44px] shrink-0 px-3.5 text-[13.5px] font-bold transition-colors',
                active ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              {t.label}
              {active && (
                <motion.span
                  layoutId="stat-tab-underline"
                  transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                  className="absolute inset-x-3 -bottom-px h-[2.5px] rounded-full bg-primary"
                />
              )}
            </button>
          )
        })}
      </div>

      {/* ===== Content ===== */}
      {loading ? (
        <div className="space-y-5" aria-busy="true">
          <div className="h-56 animate-pulse rounded-[1.8rem] bg-secondary/60" />
          <div className="h-64 animate-pulse rounded-[1.6rem] bg-secondary/40" />
        </div>
      ) : (
        <>
          {tab === 'cashflow' && <CashFlowTab d={data} />}
          {tab === 'spending' && <SpendingTab d={data} />}
          {tab === 'income' && <IncomeTab d={data} />}
          {tab === 'credit' && <CreditTab d={data} />}
          {tab === 'reports' && <ReportsTab d={data} />}
          {tab === 'assets' && <AssetsTab d={data} />}
        </>
      )}

      <ExportSheet
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        transactions={allTx}
        accounts={accounts}
        currentRange={{ start: window.startYMD, end: window.endYMD, label: periodLabel }}
      />
    </div>
  )
}
