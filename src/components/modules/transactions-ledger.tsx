'use client'

import { HeroStars } from '@/components/ui/hero-stars'
import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowDownLeft, ArrowUpRight, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Plus, Receipt, Search, SearchX, SlidersHorizontal, X } from 'lucide-react'
import { db, type Transaction } from '@/db/schema'
import { getAppConfig } from '@/lib/app-config'
import { cn, formatCurrency } from '@/lib/utils'
import { BackButton } from '@/components/ui/back-button'
import { Amount } from '@/components/ui/amount'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useConfirm } from '@/components/ui/use-confirm'
import { useToast } from '@/components/ui/toast-notification'
import { useUndo } from '@/components/ui/undo-toast'
import { TransactionEditSheet } from '@/components/modules/transaction-edit-sheet'
import { DayCard, type RowContext } from '@/components/modules/ledger/ledger-row'
import { LedgerCalendar } from '@/components/modules/ledger/ledger-calendar'
import { LedgerMonthly } from '@/components/modules/ledger/ledger-monthly'
import { LedgerTotal } from '@/components/modules/ledger/ledger-total'
import { LedgerNotes } from '@/components/modules/ledger/ledger-notes'
import { FilterSheet, MonthPickerSheet, RowActionSheet } from '@/components/modules/ledger/ledger-sheets'
import { EmptyBlock, Panel } from '@/components/modules/ledger/ledger-ui'
import { deleteRow, duplicateRow, rowTitle } from '@/components/modules/ledger/ledger-actions'
import {
  EMPTY_FILTERS, activeFilterCount, applyFilters, buildRows, flowColors, groupByDay, inRange, isTransferRow, makePeriod,
  matchesQuery, periodContaining, periodLabel, rangeLabel, shiftPeriod, sortRows, summarize, tap, todayISO, weekStartIndex,
  TRANSFER, type Filters, type LedgerRow,
} from '@/components/modules/ledger/ledger-utils'

type ViewTab = 'daily' | 'calendar' | 'monthly' | 'total' | 'note'
const TAB_OPTIONS: { value: ViewTab; label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'calendar', label: 'Calendar' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'total', label: 'Total' },
  { value: 'note', label: 'Notes' },
]
const SEARCH_PAGE = 120

export function TransactionsLedger({ onNavigateToTab, onQuickAdd }: {
  onNavigateToTab?: (tab: string) => void
  onQuickAdd?: () => void
} = {}) {
  const { showUndo } = useUndo()
  const { showToast } = useToast()

  // Settings are read once per visit; changing them in Settings remounts this screen on return.
  const cfg = useMemo(() => getAppConfig(), [])
  const startDay = Math.min(28, Math.max(1, Number(cfg.monthlyStartDate) || 1))
  const weekStart = weekStartIndex(cfg.weekStartDay)
  const colors = useMemo(() => flowColors(cfg.incomeExpenseColorStyle), [cfg.incomeExpenseColorStyle])

  const [period, setPeriod] = useState(() => periodContaining(todayISO(), startDay))
  // More > Day / Calendar shortcuts leave a one-time hint of which tab to open.
  const [viewTab, setViewTab] = useState<ViewTab>(() => {
    try {
      const hint = sessionStorage.getItem('pennyflow:ledger-view')
      if (hint) {
        sessionStorage.removeItem('pennyflow:ledger-view')
        if (hint === 'daily' || hint === 'calendar') return hint
      }
    } catch {}
    return cfg.startScreen === 'calendar' ? 'calendar' : 'daily'
  })
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS)
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(() => {
    try {
      if (sessionStorage.getItem('pennyflow:open-ledger-search')) { sessionStorage.removeItem('pennyflow:open-ledger-search'); return true }
    } catch {}
    return false
  })
  const [searchLimit, setSearchLimit] = useState(SEARCH_PAGE)
  const [filterOpen, setFilterOpen] = useState(false)
  const [monthPickerOpen, setMonthPickerOpen] = useState(false)
  // Direction of the last ‹ / › tap, so the month label slides the matching way.
  const [pageDir, setPageDir] = useState<1 | -1>(1)
  const [editingTx, setEditingTx] = useState<Transaction | null>(null)
  const [actionRow, setActionRow] = useState<LedgerRow | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<LedgerRow | null>(null)
  const [receipt, setReceipt] = useState<string | null>(null)

  // ---- data ----
  const rawLive = useLiveQuery(() => db.transactions.toArray())
  const accountsLive = useLiveQuery(() => db.accounts.toArray())
  const budgetsLive = useLiveQuery(() => db.budgets.toArray())
  const customLive = useLiveQuery(() => db.customCategories.toArray())
  const loading = rawLive === undefined

  const raw = useMemo(() => (Array.isArray(rawLive) ? rawLive : []), [rawLive])
  const accounts = useMemo(() => (Array.isArray(accountsLive) ? accountsLive : []), [accountsLive])
  const budgets = useMemo(() => (Array.isArray(budgetsLive) ? budgetsLive : []), [budgetsLive])
  const accountsById = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts])
  const customByName = useMemo(
    () => new Map((Array.isArray(customLive) ? customLive : []).map(c => [`${c.type}:${c.name.toLowerCase()}`, c])),
    [customLive]
  )

  const allRows = useMemo(() => buildRows(raw), [raw])
  const filteredAll = useMemo(() => applyFilters(allRows, filters), [allRows, filters])
  const periodRows = useMemo(
    () => sortRows(filteredAll.filter(r => inRange(r.date, period.start, period.end)), cfg.ledgerSort),
    [filteredAll, period.start, period.end, cfg.ledgerSort]
  )
  const totals = useMemo(() => summarize(periodRows), [periodRows])
  const dayGroups = useMemo(() => groupByDay(periodRows), [periodRows])

  // Money carried in from earlier periods (opt-in in Settings). Ignores filters: it is a balance.
  const carried = useMemo(() => {
    if (!cfg.carryOverEnabled) return 0
    const t = summarize(allRows.filter(r => r.date < period.start))
    return t.net
  }, [allRows, period.start, cfg.carryOverEnabled])
  // Same rule as Overview: Money in − Money out (investing and lending included).
  const net = totals.net + carried

  const categories = useMemo(
    () => Array.from(new Set(allRows.filter(r => r.tx.category !== TRANSFER).map(r => r.tx.category))).sort((a, b) => a.localeCompare(b)),
    [allRows]
  )
  // Every label used on a transaction, with how many, most used first.
  const labels = useMemo(() => {
    const counts = new Map<string, { name: string; count: number }>()
    for (const r of allRows) for (const raw of r.tx.tags ?? []) {
      const name = raw.trim(); if (!name) continue
      const k = name.toLowerCase()
      counts.set(k, { name: counts.get(k)?.name ?? name, count: (counts.get(k)?.count ?? 0) + 1 })
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  }, [allRows])
  const activeKeys = useMemo(() => {
    const s = new Set<string>()
    for (const r of allRows) { const p = periodContaining(r.date, startDay); s.add(`${p.year}-${p.month}`) }
    return s
  }, [allRows, startDay])

  const searching = query.trim().length > 0
  const searchRows = useMemo(
    () => (searching ? sortRows(filteredAll.filter(r => matchesQuery(r, query, accountsById)), cfg.ledgerSort) : []),
    [searching, filteredAll, query, accountsById, cfg.ledgerSort]
  )
  const searchTotals = useMemo(() => summarize(searchRows), [searchRows])
  const searchGroups = useMemo(() => groupByDay(searchRows.slice(0, searchLimit)), [searchRows, searchLimit])

  const filterCount = activeFilterCount(filters)
  const isCurrentPeriod = period.start === periodContaining(todayISO(), startDay).start

  // ---- actions ----
  const runDelete = async (row: LedgerRow) => {
    try {
      await deleteRow(row, showUndo)
    } catch (error) {
      console.error(error)
      showToast(error instanceof Error ? error.message : 'Could not delete this transaction', 'error')
    }
  }
  const { confirm, dialog: confirmDuplicateDialog } = useConfirm()
  const askDuplicate = async (row: LedgerRow) => {
    const ok = await confirm({
      title: 'Duplicate this transaction?',
      message: `A copy of "${rowTitle(row)}" for ${formatCurrency(row.amount)} will be added today.`,
      confirmLabel: 'Duplicate',
      variant: 'warning',
    })
    if (ok) void runDuplicate(row)
  }
  const runDuplicate = async (row: LedgerRow) => {
    try {
      await duplicateRow(row, showUndo)
    } catch (error) {
      console.error(error)
      showToast(error instanceof Error ? error.message : 'Could not duplicate this transaction', 'error')
    }
  }

  const ctx: RowContext = {
    cfg, colors, accountsById, customByName,
    onOpen: row => setEditingTx(row.tx),
    onActions: row => setActionRow(row),
    onSwipeDelete: row => setConfirmDelete(row),
    onSwipeDuplicate: row => { void askDuplicate(row) },
  }

  const changePeriod = (delta: number) => { tap(8); setPageDir(delta < 0 ? -1 : 1); setPeriod(p => shiftPeriod(p, delta, startDay)) }
  const goToday = () => { tap(8); setPeriod(periodContaining(todayISO(), startDay)) }
  const closeSearch = () => { setSearchOpen(false); setQuery(''); setSearchLimit(SEARCH_PAGE) }

  const emptyPeriod = (
    <EmptyBlock
      icon={filterCount > 0 ? SearchX : Receipt}
      title={filterCount > 0 ? 'No matches' : 'No transactions'}
      text={filterCount > 0 ? 'Nothing in this month fits your filters.' : `Nothing recorded for ${periodLabel(period)} yet.`}
      action={
        filterCount > 0 ? (
          <button onClick={() => setFilters(EMPTY_FILTERS)} className="rounded-full bg-primary px-5 py-2.5 text-[13px] font-bold text-primary-foreground active:scale-95">Clear filters</button>
        ) : onQuickAdd ? (
          <button onClick={onQuickAdd} className="flex items-center gap-1.5 rounded-full bg-primary px-5 py-2.5 text-[13px] font-bold text-primary-foreground active:scale-95">
            <Plus className="h-4 w-4" /> Add transaction
          </button>
        ) : undefined
      }
    />
  )

  return (
    <div className="-mx-5 -mt-6 min-h-full bg-background pb-6">
      {/* ── Header ─────────────────────────────────────────────── */}
      <header className="hero-gradient isolate relative overflow-hidden rounded-b-[28px] px-5 pb-5 pt-6 text-white">
        <HeroStars />
        <div className="pointer-events-none absolute -right-10 -top-14 h-44 w-44 rounded-full bg-white/10 blur-2xl" />

        <div className="relative flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <BackButton variant="hero" />
            <div className="min-w-0">
              <h1 className="text-[22px] font-bold leading-tight">Transactions</h1>
              <p className="text-[12px] text-white/70">Everything you earned and spent</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
              aria-label={searchOpen ? 'Close search' : 'Search transactions'}
              className={cn('flex h-10 w-10 items-center justify-center rounded-full transition-colors active:scale-95', searchOpen ? 'bg-white text-[#4c3fd6]' : 'bg-white/15 hover:bg-white/25')}
            >
              {searchOpen ? <X className="h-5 w-5" /> : <Search className="h-5 w-5" />}
            </button>
            <button
              onClick={() => setFilterOpen(true)}
              aria-label="Filter transactions"
              className="relative flex h-10 w-10 items-center justify-center rounded-full bg-white/15 transition-colors hover:bg-white/25 active:scale-95"
            >
              <SlidersHorizontal className="h-5 w-5" />
              {filterCount > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-white px-1 text-[9px] font-bold leading-none text-[#4c3fd6]">{filterCount}</span>
              )}
            </button>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {searchOpen && (
            <motion.div
              initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2 }} className="relative overflow-hidden"
            >
              <div className="relative mt-4">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/70" />
                <input
                  autoFocus
                  type="search"
                  value={query}
                  onChange={e => { setQuery(e.target.value); setSearchLimit(SEARCH_PAGE) }}
                  placeholder="Search note, category, tag, account, amount, date…"
                  aria-label="Search transactions"
                  className="h-11 w-full rounded-2xl bg-white/15 pl-10 pr-10 text-[14px] text-white outline-none ring-1 ring-white/20 placeholder:text-white/60 focus:bg-white/20 focus:ring-white/50 [&::-webkit-search-cancel-button]:hidden"
                />
                {query && (
                  <button onClick={() => setQuery('')} aria-label="Clear search" className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-white/80 active:scale-90">
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Month pager: glass bar with raised round arrows; the label slides on change */}
        <div
          className="relative mt-5 flex items-center justify-between gap-2 rounded-[22px] p-1.5 ring-1 ring-white/25 backdrop-blur-md"
          style={{
            background: 'linear-gradient(180deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.10) 100%)',
            boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.35), 0 8px 20px -10px rgba(20, 10, 60, 0.55)',
          }}
        >
          <PagerArrow dir={-1} onClick={() => changePeriod(-1)} />
          <button
            onClick={() => setMonthPickerOpen(true)}
            aria-label="Choose month"
            className="relative h-11 min-w-0 flex-1 overflow-hidden rounded-xl active:scale-[0.98]"
          >
            <AnimatePresence initial={false} custom={pageDir} mode="popLayout">
              <motion.span
                key={period.start}
                custom={pageDir}
                variants={{
                  enter: (d: number) => ({ x: d * 36, opacity: 0 }),
                  center: { x: 0, opacity: 1 },
                  exit: (d: number) => ({ x: d * -36, opacity: 0 }),
                }}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                className="absolute inset-0 flex flex-col items-center justify-center"
              >
                <span className="flex items-center gap-1 text-[16px] font-bold leading-tight">
                  {periodLabel(period)}
                  <ChevronDown className="h-4 w-4 opacity-80" />
                </span>
                <span className="text-[10.5px] font-medium text-white/70">{rangeLabel(period.start, period.end)}</span>
              </motion.span>
            </AnimatePresence>
          </button>
          <AnimatePresence initial={false}>
            {!isCurrentPeriod && (
              <motion.button
                initial={{ opacity: 0, scale: 0.8, width: 0 }}
                animate={{ opacity: 1, scale: 1, width: 'auto' }}
                exit={{ opacity: 0, scale: 0.8, width: 0 }}
                onClick={() => { setPageDir(period.start < periodContaining(todayISO(), startDay).start ? 1 : -1); goToday() }}
                className="flex h-8 flex-shrink-0 items-center gap-1 overflow-hidden whitespace-nowrap rounded-full bg-white px-2.5 text-[11px] font-bold text-[#4c3fd6] shadow-sm active:scale-95"
              >
                <CalendarDays className="h-3.5 w-3.5" /> Today
              </motion.button>
            )}
          </AnimatePresence>
          <PagerArrow dir={1} onClick={() => changePeriod(1)} />
        </div>

        {/* Summary: net in the middle, then income | expenses with a spend bar */}
        <div className="relative mt-5 flex flex-col items-center text-center">
          <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-white/75">
            {cfg.carryOverEnabled ? 'Balance' : 'Net this month'}{filterCount > 0 ? ' · filtered' : ''}
            <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10.5px] font-semibold text-white">
              {totals.count} {totals.count === 1 ? 'entry' : 'entries'}
            </span>
          </span>
          <div className="mt-1.5 [text-shadow:0_2px_12px_rgba(20,10,60,0.35)]" style={{ color: net < 0 ? colors.expenseOnDark : '#fff' }}>
            <Amount value={net} size="hero" signed className="font-extrabold tracking-tight" />
          </div>
          {cfg.carryOverEnabled && (
            <p className="mt-1 text-[11px] text-white/70">
              Includes {carried < 0 ? '-' : ''}{formatCurrency(Math.abs(carried))} carried forward
            </p>
          )}
        </div>

        <div
          className="relative mt-4 rounded-[20px] p-3.5 ring-1 ring-white/15"
          style={{ background: 'linear-gradient(180deg, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.06) 100%)' }}
        >
          <div className="relative grid grid-cols-2">
            <div className="pointer-events-none absolute bottom-0 left-1/2 top-0 w-px -translate-x-1/2 bg-white/20" />
            {([
              { label: 'Income', value: totals.income, color: colors.incomeOnDark, Icon: ArrowDownLeft },
              { label: 'Expenses', value: totals.expense, color: colors.expenseOnDark, Icon: ArrowUpRight },
            ] as const).map(c => (
              <div key={c.label} className="flex min-w-0 flex-col items-center px-2">
                <span className="flex items-center gap-1.5 text-[11px] font-medium text-white/75">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full" style={{ backgroundColor: `${c.color}33`, color: c.color }}>
                    <c.Icon className="h-3 w-3" strokeWidth={2.8} />
                  </span>
                  {c.label}
                </span>
                <div className="mt-1" style={{ color: c.color }}><Amount value={c.value} size="md" /></div>
              </div>
            ))}
          </div>
          {(totals.income > 0 || totals.expense > 0) && (() => {
            const pct = totals.income > 0 ? (totals.expense / totals.income) * 100 : 100
            return (
              <div className="mt-3">
                <div className="h-1.5 overflow-hidden rounded-full bg-white/15">
                  <motion.div
                    className="h-full rounded-full"
                    style={{ background: pct >= 100 ? colors.expenseOnDark : `linear-gradient(90deg, ${colors.incomeOnDark}, #fde68a)` }}
                    initial={false}
                    animate={{ width: `${Math.min(100, Math.max(3, pct))}%` }}
                    transition={{ type: 'spring', stiffness: 200, damping: 30 }}
                  />
                </div>
                <p className="mt-1.5 text-center text-[10.5px] font-medium text-white/70">
                  {totals.income > 0
                    ? pct >= 100
                      ? `Spent ${(pct / 100).toFixed(pct >= 1000 ? 0 : 1)}× your income`
                      : `Spent ${Math.round(pct)}% of your income`
                    : 'No income recorded this month'}
                </p>
              </div>
            )
          })()}
        </div>
      </header>

      {/* Active filters */}
      <AnimatePresence initial={false}>
        {filterCount > 0 && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="no-scrollbar flex items-center gap-2 overflow-x-auto px-4 pt-3">
              {filters.type !== 'all' && <ActiveChip label={filters.type} onRemove={() => setFilters(f => ({ ...f, type: 'all' }))} />}
              {filters.accountId && <ActiveChip label={accountsById.get(filters.accountId)?.name ?? 'Account'} onRemove={() => setFilters(f => ({ ...f, accountId: '' }))} />}
              {filters.category && <ActiveChip label={filters.category} onRemove={() => setFilters(f => ({ ...f, category: '' }))} />}
              {filters.label && <ActiveChip label={`#${filters.label}`} onRemove={() => setFilters(f => ({ ...f, label: '' }))} />}
              <button onClick={() => setFilters(EMPTY_FILTERS)} className="flex-shrink-0 px-1 text-[12px] font-bold text-primary">Clear all</button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Search results (all time) ─────────────────────────── */}
      {searching ? (
        <div className="space-y-4 px-4 pt-4">
          <Panel className="flex items-center justify-between gap-3 p-3.5">
            <div className="min-w-0">
              <p className="text-[13px] font-bold text-foreground">{searchRows.length} {searchRows.length === 1 ? 'result' : 'results'}</p>
              <p className="text-[11px] text-muted-foreground">Across all months</p>
            </div>
            <div className="flex flex-col items-end gap-0.5">
              {searchTotals.expense > 0 && <span style={{ color: colors.expense }}>-<Amount value={searchTotals.expense} size="sm" className="font-bold" /></span>}
              {searchTotals.income > 0 && <span style={{ color: colors.income }}>+<Amount value={searchTotals.income} size="sm" className="font-bold" /></span>}
            </div>
          </Panel>
          {searchRows.length === 0 ? (
            <EmptyBlock icon={SearchX} title="No results" text={`Nothing matches “${query.trim()}”. Try a note, category, tag, account, amount or date.`} />
          ) : (
            <>
              {searchGroups.map((g, i) => <DayCard key={g.date} group={g} ctx={ctx} index={i} showYear />)}
              {searchRows.length > searchLimit && (
                <button onClick={() => setSearchLimit(l => l + SEARCH_PAGE)} className="h-12 w-full rounded-2xl bg-primary/10 text-[13.5px] font-bold text-primary active:scale-[0.98]">
                  Show more ({searchRows.length - searchLimit} left)
                </button>
              )}
            </>
          )}
        </div>
      ) : (
        <>
          {/* ── Tabs ───────────────────────────────────────────── */}
          <div className="sticky top-0 z-30 bg-background/90 px-4 pb-2 pt-[calc(0.75rem+env(safe-area-inset-top))] backdrop-blur-md">
            <SegmentedControl<ViewTab> size="sm" ariaLabel="Transactions view" value={viewTab} onChange={setViewTab} options={TAB_OPTIONS} />
          </div>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={`${viewTab}-${viewTab === 'monthly' ? period.year : period.start}`}
              initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
            >
              {loading ? (
                <div className="space-y-4 px-4 pt-4" aria-busy="true">
                  {[0, 1].map(i => <div key={i} className="h-44 animate-pulse rounded-[20px] bg-secondary" />)}
                </div>
              ) : viewTab === 'daily' ? (
                dayGroups.length === 0 ? emptyPeriod : (
                  <div className="space-y-4 px-4 pt-3">
                    {dayGroups.map((g, i) => <DayCard key={g.date} group={g} ctx={ctx} index={i} />)}
                    <p className="pb-2 pt-1 text-center text-[11px] text-muted-foreground">
                      {cfg.swipeActionsEnabled ? 'Swipe right to duplicate, left to delete. Long-press for more.' : 'Tap ⋯ on a row for more actions.'}
                    </p>
                  </div>
                )
              ) : viewTab === 'calendar' ? (
                <LedgerCalendar period={period} rows={periodRows} ctx={ctx} weekStart={weekStart} />
              ) : viewTab === 'monthly' ? (
                <LedgerMonthly
                  period={period}
                  rows={filteredAll}
                  startDay={startDay}
                  weekStart={weekStart}
                  colors={colors}
                  onChangeYear={d => setPeriod(p => makePeriod(p.year + d, p.month, startDay))}
                  onOpenMonth={m => { setPeriod(makePeriod(period.year, m, startDay)); setViewTab('daily') }}
                />
              ) : viewTab === 'total' ? (
                <LedgerTotal
                  period={period}
                  startDay={startDay}
                  rows={periodRows}
                  allRows={filteredAll}
                  accounts={accounts}
                  budgets={budgets}
                  rawTransactions={raw}
                  colors={colors}
                  filtered={filterCount > 0}
                  onNavigate={onNavigateToTab}
                  onToast={m => showToast(m, 'success')}
                />
              ) : (
                <LedgerNotes noteRows={periodRows.filter(r => !isTransferRow(r) && !!r.tx.notes?.trim())} ctx={ctx} />
              )}
            </motion.div>
          </AnimatePresence>
        </>
      )}

      {/* ── Sheets & dialogs ───────────────────────────────────── */}
      <AnimatePresence>
        {filterOpen && (
          <FilterSheet key="filter" filters={filters} categories={categories} labels={labels} accounts={accounts} onApply={setFilters} onClose={() => setFilterOpen(false)} />
        )}
        {monthPickerOpen && (
          <MonthPickerSheet key="month" period={period} startDay={startDay} activeKeys={activeKeys} onPick={(y, m) => setPeriod(makePeriod(y, m, startDay))} onClose={() => setMonthPickerOpen(false)} />
        )}
        {actionRow && (
          <RowActionSheet
            key="actions"
            row={actionRow}
            onClose={() => setActionRow(null)}
            onEdit={() => setEditingTx(actionRow.tx)}
            onDuplicate={() => { void askDuplicate(actionRow) }}
            onDelete={() => setConfirmDelete(actionRow)}
          />
        )}
        {editingTx && (
          <TransactionEditSheet key={editingTx.id} tx={editingTx} onClose={() => setEditingTx(null)} onViewReceipt={setReceipt} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {receipt && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[9500] flex items-center justify-center bg-black/90 p-4"
            onClick={() => setReceipt(null)}
          >
            <motion.img
              initial={{ scale: 0.92 }} animate={{ scale: 1 }} exit={{ scale: 0.92 }}
              src={receipt} alt="Receipt" className="max-h-[80vh] max-w-full rounded-2xl object-contain shadow-2xl"
            />
            <button onClick={() => setReceipt(null)} aria-label="Close receipt" className="absolute right-5 top-[max(1.5rem,env(safe-area-inset-top))] flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20">
              <X className="h-5 w-5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <ConfirmDialog
        isOpen={!!confirmDelete}
        title={confirmDelete?.kind === 'transfer' ? 'Delete transfer?' : 'Delete transaction?'}
        message={confirmDelete ? deleteMessage(confirmDelete) : ''}
        confirmLabel="Delete"
        cancelLabel="Cancel"
        variant="danger"
        onConfirm={() => { const r = confirmDelete; setConfirmDelete(null); if (r) void runDelete(r) }}
        onCancel={() => setConfirmDelete(null)}
      />
      {confirmDuplicateDialog}
    </div>
  )
}

function deleteMessage(row: LedgerRow) {
  const name = `“${rowTitle(row)}” (${formatCurrency(row.amount)})`
  if (row.kind === 'transfer') return `Delete the transfer ${name}? Both account balances will be restored.`
  if (row.tx.source === 'imported') return `Remove ${name} from your transactions? It came from your bank, so your balance will not change and it will not be imported again.`
  return `Delete ${name}? Your account balance will be restored. You can undo right after.`
}

function ActiveChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="flex flex-shrink-0 items-center gap-1 rounded-full bg-primary/10 py-1 pl-3 pr-1.5 text-[12px] font-semibold capitalize text-primary">
      {label}
      <button onClick={onRemove} aria-label={`Remove ${label} filter`} className="flex h-5 w-5 items-center justify-center rounded-full hover:bg-primary/15">
        <X className="h-3 w-3" />
      </button>
    </span>
  )
}

/* Raised round ‹ / › for the purple header; presses down when tapped. */
function PagerArrow({ dir, onClick }: { dir: -1 | 1; onClick: () => void }) {
  const Icon = dir < 0 ? ChevronLeft : ChevronRight
  return (
    <motion.button
      type="button"
      onClick={onClick}
      aria-label={dir < 0 ? 'Previous month' : 'Next month'}
      whileTap={{ y: 1, scale: 0.92 }}
      transition={{ type: 'spring', stiffness: 600, damping: 30 }}
      className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full text-white ring-1 ring-white/30"
      style={{
        background: 'linear-gradient(180deg, rgba(255,255,255,0.32) 0%, rgba(255,255,255,0.12) 100%)',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.45), 0 4px 10px -2px rgba(20, 10, 60, 0.45)',
      }}
    >
      <Icon className="h-5 w-5" strokeWidth={2.4} />
    </motion.button>
  )
}
