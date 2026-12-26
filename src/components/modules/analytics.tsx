'use client'

import { InfoTip } from '@/components/ui/info-tip'
import { FitAmount } from '@/components/ui/fit-amount'
import React, { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Transaction } from '@/db/schema'
import { formatCurrency, cn } from '@/lib/utils'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import { ChartNoAxesCombined, ChevronDown, ChevronLeft, ChevronRight, Download, CalendarRange, ArrowUpRight, ArrowDownRight, Banknote, Landmark, CreditCard, Wallet, TrendingUp, Bitcoin, Handshake, PiggyBank, ShoppingBag } from 'lucide-react'
import { ProfileAvatar, SectionHeader, useProfileIdentity } from '@/components/ui/fintech'
import { CategoryBreakdown } from '@/components/ui/category-breakdown'
import { ExportSheet } from '@/components/modules/export-sheet'
import { BudgetOverview } from '@/components/ui/budget-overview'
import { BudgetManagementService } from '@/services/BudgetManagementService'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { carryForwardBefore, cashFlowEffect, cashFlowTransactions, incomeAmount, isConsumption, isInvestmentBuy, moneyFlow, summarizeCashFlow, type MoneyFlow } from '@/services/LedgerAccountingService'
import { getAppConfig } from '@/lib/app-config'

/* ------------------------------------------------------------------ *
 * Types & constants
 * ------------------------------------------------------------------ */
type Period = 'week' | 'month' | 'year' | 'all' | 'custom'
type CatMode = 'spending' | 'income' | 'daily'
type PayMode = 'spending' | 'income' | 'transfers'


const toYMD = (d: Date) => {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

const startOfWeek = (d: Date) => {
  const x = new Date(d)
  const day = (x.getDay() + 6) % 7 // Monday = 0
  x.setDate(x.getDate() - day)
  x.setHours(0, 0, 0, 0)
  return x
}

const PAY_ICONS: Record<string, { Icon: React.ElementType; color: string; plural: string; singular: string }> = {
  cash: { Icon: Banknote, color: '#10b981', plural: 'Cash', singular: 'Cash' },
  bank: { Icon: Landmark, color: '#6366f1', plural: 'Bank accounts', singular: 'Bank account' },
  card: { Icon: CreditCard, color: '#d946ef', plural: 'Credit cards', singular: 'Credit card' },
  wallet: { Icon: Wallet, color: '#f59e0b', plural: 'Wallets', singular: 'Wallet' },
  investment: { Icon: TrendingUp, color: '#0ea5e9', plural: 'Investments', singular: 'Investment' },
  crypto: { Icon: Bitcoin, color: '#eab308', plural: 'Crypto', singular: 'Crypto' },
}
function PayModeIcon({ type, size = 'lg' }: { type: string; size?: 'lg' | 'sm' }) {
  const { Icon, color } = PAY_ICONS[type] ?? PAY_ICONS.cash
  return (
    <div
      className={cn('flex flex-shrink-0 items-center justify-center', size === 'lg' ? 'h-11 w-11 rounded-2xl' : 'h-8 w-8 rounded-xl')}
      style={{ background: `color-mix(in srgb, ${color} 15%, transparent)`, color }}
    >
      <Icon className={size === 'lg' ? 'h-5 w-5' : 'h-4 w-4'} strokeWidth={2.2} />
    </div>
  )
}
/** One group of payment modes (same account type) with a total and an optional breakdown dropdown. */
function PayModeGroup({ group, total }: { group: { type: string; value: number; items: { name: string; value: number }[] }; total: number }) {
  const [open, setOpen] = useState(false)
  const meta = PAY_ICONS[group.type] ?? PAY_ICONS.cash
  const multi = group.items.length > 1
  const share = total > 0 ? (group.value / total) * 100 : 0
  const label = multi ? meta.plural : group.items[0]?.name ?? meta.singular
  const Row = multi ? 'button' : 'div'
  return (
    <div className="border-b border-border/40 last:border-0">
      <Row
        {...(multi ? { type: 'button' as const, onClick: () => setOpen(o => !o), 'aria-expanded': open } : {})}
        className="flex w-full items-center gap-3 py-3 text-left"
      >
        <PayModeIcon type={group.type} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold text-foreground">{label}</p>
          <p className="truncate text-[11.5px] text-muted-foreground">
            {multi ? `${group.items.length} accounts · ` : ''}{Math.round(share)}% of total
          </p>
        </div>
        <span className="flex-shrink-0 text-[15px] font-extrabold tabular-nums text-foreground">{formatCurrency(group.value)}</span>
        {multi && <ChevronDown className={cn('h-4 w-4 flex-shrink-0 text-muted-foreground transition-transform duration-200', open && 'rotate-180')} />}
      </Row>
      <AnimatePresence initial={false}>
        {multi && open && (
          <motion.ul
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}
            className="mb-3 ml-[22px] overflow-hidden border-l-2 pl-4"
            style={{ borderColor: `color-mix(in srgb, ${meta.color} 30%, transparent)` }}
          >
            {group.items.map(it => (
              <li key={it.name} className="flex items-center gap-2 py-2">
                <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full" style={{ background: meta.color }} />
                <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-foreground">{it.name}</span>
                <span className="flex-shrink-0 text-[14px] font-bold tabular-nums text-foreground">{formatCurrency(it.value)}</span>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  )
}
/* ------------------------------------------------------------------ *
 * Component
 * ------------------------------------------------------------------ */
export function Analytics({ onNavigateToTab }: { onNavigateToTab?: (tab: 'budgets' | 'statistics' | 'lending' | 'investments' | 'goals' | 'debtplanner') => void } = {}) {
  const { displayName, avatar } = useProfileIdentity()
  const [period, setPeriod] = useState<Period>('month')
  const [selectedDay, setSelectedDay] = useState<number | null>(null)
  const [anchor, setAnchor] = useState(() => new Date())
  // Direction of the last ‹ / › tap, so the period label slides the matching way.
  const [navDir, setNavDir] = useState<1 | -1>(1)
  const [customRange, setCustomRange] = useState(() => {
    const now = new Date()
    const start = new Date(now.getFullYear(), now.getMonth(), 1)
    return { start: toYMD(start), end: toYMD(now) }
  })
  const [catMode, setCatMode] = useState<CatMode>('spending')
  const [payMode, setPayMode] = useState<PayMode>('spending')
  // Today's date, fixed for this visit (used for days left in a budget).
  const [today] = useState(() => toYMD(new Date()))

  const transactions = useLiveQuery(() => db.transactions.toArray()) ?? []
  const accounts = useLiveQuery(() => db.accounts.toArray()) ?? []
  const budgets = useLiveQuery(() => db.budgets.toArray()) ?? []

  const safeTx = Array.isArray(transactions) ? transactions : []
  const safeAccounts = Array.isArray(accounts) ? accounts : []
  const safeBudgets = Array.isArray(budgets) ? budgets : []

  /* ---- Date range for the selected period ---- */
  const range = React.useMemo(() => {
    if (period === 'week') {
      const start = startOfWeek(anchor)
      const end = new Date(start)
      end.setDate(start.getDate() + 6)
      end.setHours(23, 59, 59, 999)
      return { start, end }
    }
    if (period === 'year') {
      const start = new Date(anchor.getFullYear(), 0, 1)
      const end = new Date(anchor.getFullYear(), 11, 31, 23, 59, 59, 999)
      return { start, end }
    }
    if (period === 'custom') {
      const start = new Date(customRange.start + 'T00:00:00')
      const end = new Date(customRange.end + 'T23:59:59')
      return { start, end }
    }
    if (period === 'all') {
      const end = new Date(); end.setHours(23, 59, 59, 999)
      const first = safeTx.reduce((min, t) => (t.date < min ? t.date : min), toYMD(end))
      return { start: new Date(first + 'T00:00:00'), end }
    }
    // month
    const start = new Date(anchor.getFullYear(), anchor.getMonth(), 1)
    const end = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0, 23, 59, 59, 999)
    return { start, end }
  }, [period, anchor, customRange, safeTx])

  /* ---- Navigation ---- */
  const navigate = (dir: -1 | 1) => {
    if (period === 'all' || period === 'custom') return
    setNavDir(dir)
    setAnchor(prev => {
      const d = new Date(prev)
      if (period === 'week') d.setDate(d.getDate() + dir * 7)
      else if (period === 'year') d.setFullYear(d.getFullYear() + dir)
      else d.setMonth(d.getMonth() + dir) // month
      return d
    })
  }

  const rangeLabel = React.useMemo(() => {
    if (period === 'week') {
      const s = range.start
      const e = range.end
      const sameMonth = s.getMonth() === e.getMonth()
      const sFmt = s.toLocaleDateString('en-US', { day: 'numeric', month: 'short' })
      const eFmt = e.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })
      return sameMonth ? `${s.getDate()} – ${eFmt}` : `${sFmt} – ${eFmt}`
    }
    if (period === 'year') return String(anchor.getFullYear())
    if (period === 'all') return 'All time'
    if (period === 'custom') {
      const s = new Date(customRange.start + 'T00:00:00')
      const e = new Date(customRange.end + 'T00:00:00')
      return `${s.toLocaleDateString('en-US', { day: 'numeric', month: 'short' })} – ${e.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })}`
    }
    return anchor.toLocaleString('en-US', { month: 'long', year: 'numeric' })
  }, [period, anchor, range, customRange])

  /* ---- Transactions within the range ---- */
  const periodTx = React.useMemo(() => {
    return safeTx.filter(tx => {
      const d = new Date(tx.date + 'T00:00:00')
      return d >= range.start && d <= range.end
    })
  }, [safeTx, range])

  // Settings > "Count investments as spending" (display only; Net balance is the same either way).
  const investAsSpending = React.useMemo(() => getAppConfig().investmentsAsSpending, [])
  const counted = React.useCallback((t: Transaction) => isConsumption(t) || (investAsSpending && isInvestmentBuy(t)), [investAsSpending])
  const spendingTx = React.useMemo(
    () => investAsSpending ? periodTx.filter(counted) : cashFlowTransactions(periodTx, 'expense'),
    [periodTx, investAsSpending, counted],
  )
  const incomeTx = React.useMemo(() => cashFlowTransactions(periodTx, 'income'), [periodTx])

  /* ---- Summary: one canonical treatment for transfers, principal and refunds. ---- */
  // Settings > "Carry forward balance": leftover (or shortfall) from before this period.
  const carryOn = React.useMemo(() => getAppConfig().carryOverEnabled, [])
  const carry = React.useMemo(
    () => (carryOn ? carryForwardBefore(safeTx, toYMD(range.start)) : 0),
    [carryOn, safeTx, range.start],
  )
  const summary = React.useMemo(() => {
    const f = summarizeCashFlow(periodTx)
    const buys = moneyFlow(periodTx).out.invested
    // Net balance = real change in your money (Total in − Total out).
    return {
      spending: f.expenses + (investAsSpending ? buys : 0),
      income: f.income,
      invested: investAsSpending ? 0 : f.invested,
      net: f.leftover + carry,
    }
  }, [periodTx, investAsSpending, carry])

  /* ---- Labels: spending and income grouped by the labels you put on records ---- */
  const labelData = React.useMemo(() => {
    const map = new Map<string, { name: string; spent: number; income: number; count: number }>()
    for (const t of periodTx) {
      const e = cashFlowEffect(t)
      if (!(e.expenses > 0) && !(e.income > 0)) continue
      for (const raw of t.tags ?? []) {
        const name = raw.trim(); if (!name) continue
        const k = name.toLowerCase()
        const row = map.get(k) ?? { name, spent: 0, income: 0, count: 0 }
        row.spent += Math.max(0, e.expenses); row.income += e.income; row.count += 1
        map.set(k, row)
      }
    }
    const list = [...map.values()].sort((a, b) => (b.spent + b.income) - (a.spent + a.income))
    return { list, max: Math.max(1, ...list.map(l => Math.max(l.spent, l.income))) }
  }, [periodTx])
  /* ---- Money in / Money out (lending, borrowing, investing, goals) ---- */
  const flow = React.useMemo(() => moneyFlow(periodTx), [periodTx])
  const lending = useLiveQuery(() => db.lending.toArray()) ?? []
  const outstanding = React.useMemo(() => {
    let owedToYou = 0, youOwe = 0
    for (const l of lending) {
      if (l.status !== 'active') continue
      if (l.type === 'lent') owedToYou += Number(l.amount) || 0
      else youOwe += Number(l.amount) || 0
    }
    return { owedToYou, youOwe }
  }, [lending])
  /* ---- Previous period (same length, directly before) for the % change and ghost bars ---- */
  const prevRange = React.useMemo(() => {
    if (period === 'all') return null
    const start = new Date(range.start)
    const end = new Date(range.end)
    if (period === 'week') { start.setDate(start.getDate() - 7); end.setDate(end.getDate() - 7) }
    else if (period === 'month') {
      return {
        start: new Date(range.start.getFullYear(), range.start.getMonth() - 1, 1),
        end: new Date(range.start.getFullYear(), range.start.getMonth(), 0, 23, 59, 59, 999),
      }
    } else if (period === 'year') {
      return {
        start: new Date(range.start.getFullYear() - 1, 0, 1),
        end: new Date(range.start.getFullYear() - 1, 11, 31, 23, 59, 59, 999),
      }
    } else {
      const len = range.end.getTime() - range.start.getTime()
      return { start: new Date(range.start.getTime() - len - 1), end: new Date(range.start.getTime() - 1) }
    }
    return { start, end }
  }, [period, range])

  const prevSpendingTx = React.useMemo(() => {
    if (!prevRange) return []
    return safeTx.filter(t => {
      if (!counted(t)) return false
      const d = new Date(t.date + 'T00:00:00')
      return d >= prevRange.start && d <= prevRange.end
    })
  }, [safeTx, prevRange, counted])

  const changePct = React.useMemo(() => {
    if (!prevRange) return null
    const prev = prevSpendingTx.reduce((s, t) => s + t.amount, 0)
    if (prev <= 0) return null
    return ((summary.spending - prev) / prev) * 100
  }, [prevRange, prevSpendingTx, summary.spending])

  /* ---- Daily spending by weekday (Mon–Sun) ---- */
  const weekdayData = React.useMemo(() => {
    const cur = Array(7).fill(0) as number[]
    const prev = Array(7).fill(0) as number[]
    const idx = (ymdStr: string) => (new Date(ymdStr + 'T00:00:00').getDay() + 6) % 7
    spendingTx.forEach(t => { cur[idx(t.date)] += t.amount })
    prevSpendingTx.forEach(t => { prev[idx(t.date)] += t.amount })
    const max = Math.max(...cur, ...prev, 1)
    return { cur, prev, max }
  }, [spendingTx, prevSpendingTx])

  /* ---- Days in the selected range (for per-day averages) ---- */
  const daysInRange = React.useMemo(() => {
    const ms = range.end.getTime() - range.start.getTime()
    return Math.max(1, Math.round(ms / 86_400_000) + 1)
  }, [range])

  /* ---- Budgets: the same ones set in the Budgets screen ----
   * Any budget whose own window (e.g. "November 2026") overlaps the selected
   * range is shown, measured with its own categories, window and "start fresh"
   * date, so the numbers match the Budgets screen exactly. */
  const budgetData = React.useMemo(() => {
    const rangeStart = toYMD(range.start)
    const rangeEnd = toYMD(range.end)
    const items = safeBudgets
      .filter(b => b.isActive)
      .map(b => {
        const win = BudgetManagementService.getCurrentPeriod(b)
        return { budget: b, win }
      })
      // window is [start, end): overlaps when it starts by the range end and ends after the range start
      .filter(({ win }) => win.start <= rangeEnd && win.end > rangeStart)
      .map(({ budget, win }) => {
        const spent = BudgetManagementService.calculateBudgetSpend(safeTx, budget, win.start, win.end)
        const timing = BudgetManagementService.getTiming(budget)
        return {
          id: budget.id,
          name: budget.name,
          label: BudgetManagementService.getPeriodLabel(budget),
          limit: budget.limit,
          spent,
          pct: budget.limit > 0 ? Math.min(100, (spent / budget.limit) * 100) : 0,
          over: spent > budget.limit,
          timing,
          safePerDay: timing === 'active' ? BudgetManagementService.getSafeToSpend(budget, safeTx) : 0,
          daysLeft: timing === 'active'
            ? Math.max(1, Math.round((new Date(win.end + 'T00:00:00').getTime() - new Date(today + 'T00:00:00').getTime()) / 86_400_000))
            : 0,
        }
      })
      .sort((a, b) => b.pct - a.pct)

    const limit = items.reduce((s, i) => s + i.limit, 0)
    const spent = items.reduce((s, i) => s + i.spent, 0)
    const hasActive = items.some(i => i.timing === 'active')
    return {
      items,
      limit,
      spent,
      remaining: limit - spent,
      pct: limit > 0 ? Math.min(100, (spent / limit) * 100) : 0,
      safePerDay: items.reduce((s, i) => s + i.safePerDay, 0),
      hasActive,
      hasBudget: items.length > 0,
    }
  }, [safeBudgets, safeTx, range, today])
  /* ---- Categories (donut + ranked list) ---- */
  const categoryData = React.useMemo(() => {
    const src = catMode === 'income' ? incomeTx : spendingTx
    // Income uses the counted part (a sale only adds its profit).
    const value = (t: Transaction) => (catMode === 'income' ? incomeAmount(t) : t.amount)
    const total = src.reduce((s, t) => s + value(t), 0)
    const map: Record<string, number> = {}
    src.forEach(t => { map[t.category] = (map[t.category] || 0) + value(t) })
    const list = Object.entries(map)
      .map(([name, value]) => ({ name, value, pct: total > 0 ? (value / total) * 100 : 0 }))
      .sort((a, b) => b.value - a.value)
    return { list, total }
  }, [spendingTx, incomeTx, catMode])

  /* ---- Payment modes ---- */
  const paymentData = React.useMemo(() => {
    let src = periodTx
    if (payMode === 'spending') src = periodTx.filter(isConsumption)
    else if (payMode === 'income') src = periodTx.filter(t => incomeAmount(t) > 0)
    else src = periodTx.filter(t => t.category === 'Transfer')

    const map: Record<string, { value: number; type: string }> = {}
    src.forEach(t => {
      const acct = safeAccounts.find(a => a.id === t.accountId)
      const name = acct?.name || 'Cash'
      map[name] = map[name] || { value: 0, type: acct?.type || 'cash' }
      map[name].value += payMode === 'income' ? incomeAmount(t) : t.amount
    })
    const groups: Record<string, { type: string; value: number; items: { name: string; value: number }[] }> = {}
    Object.entries(map).forEach(([name, m]) => {
      const g = (groups[m.type] = groups[m.type] || { type: m.type, value: 0, items: [] })
      g.value += m.value
      g.items.push({ name, value: m.value })
    })
    return Object.values(groups)
      .map(g => ({ ...g, items: g.items.sort((a, b) => b.value - a.value) }))
      .sort((a, b) => b.value - a.value)
  }, [periodTx, payMode, safeAccounts])

  /* ---- Stats (averages recompute per period) ---- */
  const stats = React.useMemo(() => {
    const spendPerDay = summary.spending / daysInRange
    const spendPerTx = spendingTx.length > 0 ? summary.spending / spendingTx.length : 0
    const incomePerDay = summary.income / daysInRange
    const incomePerTx = incomeTx.length > 0 ? summary.income / incomeTx.length : 0
    return { spendPerDay, spendPerTx, incomePerDay, incomePerTx }
  }, [summary, daysInRange, spendingTx.length, incomeTx.length])

  const [exportOpen, setExportOpen] = useState(false)

  const PERIODS: { key: Period; label: string }[] = [
    { key: 'week', label: 'Week' },
    { key: 'month', label: 'Month' },
    { key: 'year', label: 'Year' },
    { key: 'all', label: 'All' },
  ]

  return (
    <div className="flex flex-col space-y-6 pb-8">
      {/* ===== Header ===== */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <ProfileAvatar name={displayName} avatar={avatar} size={40} />
          <h1 className="text-[18px] font-semibold tracking-tight text-foreground">Overview</h1>
        </div>
        <div className="flex items-center gap-2">
          {onNavigateToTab && (
            <button
              onClick={() => onNavigateToTab('statistics')}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-primary/30 bg-primary/10 text-primary shadow-card transition-transform active:scale-90"
              aria-label="Open statistics"
            >
              <ChartNoAxesCombined className="h-[18px] w-[18px]" strokeWidth={2.2} />
            </button>
          )}
          <button
            onClick={() => setPeriod(p => (p === 'custom' ? 'month' : 'custom'))}
            className={cn(
              'flex h-10 w-10 items-center justify-center rounded-full border shadow-card transition-colors',
              period === 'custom' ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground'
            )}
            aria-label="Pick a custom date range"
            aria-pressed={period === 'custom'}
          >
            <CalendarRange className="h-[18px] w-[18px]" strokeWidth={2} />
          </button>
          <button
            onClick={() => setExportOpen(true)}
            className="flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-card"
            aria-label="Export transactions"
          >
            <Download className="h-[18px] w-[18px]" strokeWidth={2} />
          </button>
        </div>
      </div>

      {/* ===== Period selector ===== */}
      <SegmentedControl
        ariaLabel="Period"
        value={period === 'custom' ? 'custom' : period}
        onChange={v => setPeriod(v as Period)}
        options={PERIODS.map(p => ({ value: p.key, label: p.label }))}
      />

      {/* ===== Period navigator / custom range ===== */}
      {period === 'custom' ? (
        <RangeCalendar
          start={customRange.start}
          end={customRange.end}
          onChange={(start, end) => setCustomRange({ start, end })}
        />
      ) : period !== 'all' ? (
        <div
          className="relative flex items-center justify-between rounded-[22px] border border-[#dcd6f3] px-2 py-1.5 dark:border-white/10"
          style={{
            background: 'linear-gradient(180deg, var(--card) 0%, color-mix(in srgb, var(--secondary) 70%, var(--card)) 100%)',
            boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.9), 0 1px 2px rgba(36, 26, 82, 0.08), 0 8px 18px -8px rgba(76, 63, 214, 0.28)',
          }}
        >
          <NavArrow dir={-1} onClick={() => navigate(-1)} />
          <div className="relative h-[42px] min-w-0 flex-1 overflow-hidden">
            <AnimatePresence initial={false} custom={navDir} mode="popLayout">
              <motion.div
                key={rangeLabel}
                custom={navDir}
                variants={{
                  enter: (d: number) => ({ x: d * 40, opacity: 0, filter: 'blur(2px)' }),
                  center: { x: 0, opacity: 1, filter: 'blur(0px)' },
                  exit: (d: number) => ({ x: d * -40, opacity: 0, filter: 'blur(2px)' }),
                }}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                className="absolute inset-0 flex flex-col items-center justify-center text-center"
              >
                <p className="text-[15px] font-bold leading-tight tracking-tight text-foreground">{rangeLabel}</p>
                <p className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                  <span className="h-1.5 w-1.5 rounded-full bg-gradient-to-b from-[#8a7dff] to-[#4c3fd6]" />
                  {periodTx.length} {periodTx.length === 1 ? 'transaction' : 'transactions'}
                </p>
              </motion.div>
            </AnimatePresence>
          </div>
          <NavArrow dir={1} onClick={() => navigate(1)} />
        </div>
      ) : null}

      {/* ===== Total spent (centred hero) + Income / Net / Budget ===== */}
      <section
        className="relative overflow-hidden rounded-[24px] border border-border bg-card px-5 pb-5 pt-6 shadow-card"
        aria-label="Spending summary"
      >
        <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-primary/10 to-transparent" />
        <div className="pointer-events-none absolute -right-12 -top-12 h-36 w-36 rounded-full bg-[#a78bfa]/20 blur-2xl" />

        <div className="relative flex flex-col items-center text-center">
          <p className="text-[12.5px] font-medium text-muted-foreground">
            Total Spent {({ week: 'this Week', month: 'this Month', year: 'this Year', all: 'in All Time', custom: 'in this Range' } as Record<Period, string>)[period]}
          </p>
          {(() => {
            const spendStr = formatCurrency(summary.spending)
            const sizeCls = spendStr.length <= 11 ? 'text-[36px]' : spendStr.length <= 14 ? 'text-[30px]' : spendStr.length <= 17 ? 'text-[25px]' : 'text-[20px]'
            return (
              <p className={cn('mt-1 whitespace-nowrap font-bold leading-tight tracking-tight text-foreground tabular-nums', sizeCls)}>{spendStr}</p>
            )
          })()}
          {changePct !== null ? (
            <span
              className={cn(
                'mt-2 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-semibold',
                changePct > 0 ? 'bg-negative/10 text-negative' : 'bg-positive/10 text-positive'
              )}
            >
              {changePct > 0 ? <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2.4} /> : <ArrowDownRight className="h-3.5 w-3.5" strokeWidth={2.4} />}
              {Math.abs(changePct).toFixed(1)}% {changePct > 0 ? 'more' : 'less'} than last {period === 'custom' ? 'period' : period}
            </span>
          ) : (
            <span className="mt-2 inline-flex rounded-full bg-secondary px-2.5 py-1 text-[11.5px] font-medium text-muted-foreground">
              {periodTx.length} {periodTx.length === 1 ? 'transaction' : 'transactions'}
            </span>
          )}
        </div>

        {/* Income | (Invested) | Net balance: open split, no boxes */}
        {(() => {
          const income = formatCurrency(summary.income)
          const net = `${summary.net < 0 ? '-' : ''}${formatCurrency(Math.abs(summary.net))}`
          const showInvested = Math.abs(summary.invested) >= 0.005
          const invested = `${summary.invested < 0 ? '-' : ''}${formatCurrency(Math.abs(summary.invested))}`
          const longest = Math.max(income.length, net.length, showInvested ? invested.length : 0)
          const size = showInvested
            ? (longest <= 10 ? 'text-[16px]' : longest <= 12 ? 'text-[14px]' : 'text-[12.5px]')
            : (longest <= 11 ? 'text-[19px]' : longest <= 13 ? 'text-[17px]' : longest <= 15 ? 'text-[15px]' : 'text-[13px]')
          const netPos = summary.net >= 0
          const cols = [
            { label: 'Income', value: income, icon: ArrowDownRight, dot: 'bg-positive/12 text-positive', fg: 'text-positive' },
            ...(showInvested
              ? [{ label: summary.invested >= 0 ? 'Invested' : 'Cashed out', value: invested, icon: TrendingUp, dot: 'bg-sky-500/12 text-sky-600', fg: 'text-sky-600 dark:text-sky-400' }]
              : []),
            { label: 'Net balance', value: net, icon: Wallet, dot: netPos ? 'bg-primary/12 text-primary' : 'bg-negative/12 text-negative', fg: netPos ? 'text-primary' : 'text-negative' },
          ]
          return (
            <div className={cn('relative mt-6 grid border-t border-border pt-5', cols.length === 3 ? 'grid-cols-3' : 'grid-cols-2')}>
              {cols.slice(1).map((_, i) => (
                <div
                  key={i}
                  className="pointer-events-none absolute bottom-1 top-5 w-px bg-border"
                  style={{ left: `${((i + 1) / cols.length) * 100}%` }}
                />
              ))}
              {cols.map(c => (
                <div key={c.label} className="flex min-w-0 flex-col items-center px-1.5 text-center">
                  <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-muted-foreground">
                    <span className={cn('flex h-5 w-5 items-center justify-center rounded-full', c.dot)}>
                      <c.icon className="h-3 w-3" strokeWidth={2.6} />
                    </span>
                    {c.label}
                  </span>
                  <p className={cn('mt-1.5 whitespace-nowrap font-bold leading-tight tracking-tight tabular-nums', size, c.fg)} title={c.value}>
                    {c.value}
                  </p>
                </div>
              ))}
            </div>
          )
        })()}

        {Math.abs(carry) >= 0.005 && (
          <p className="mt-3 text-center text-[11.5px] text-muted-foreground">
            Net balance includes {carry < 0 ? '-' : ''}{formatCurrency(Math.abs(carry))} carry forward
          </p>
        )}
        {/* Money in / Money out breakdown, folded away under the totals */}
        <MoneyFlowBreakdown flow={flow} carry={carry} investAsSpending={investAsSpending} outstanding={outstanding} onOpen={onNavigateToTab} />
      </section>

      {/* ===== Budget ===== */}
      <div>
        <h2 className="text-[17px] font-semibold tracking-tight text-foreground mb-3">Budget</h2>
        {budgetData.hasBudget ? (
          <BudgetOverview
            items={budgetData.items}
            onManage={onNavigateToTab ? () => onNavigateToTab('budgets') : undefined}
          />
        ) : (
          <div className="flex items-center justify-between gap-3 rounded-[20px] border border-dashed border-border bg-card px-4 py-4">
            <div className="min-w-0">
              <p className="text-[14px] font-semibold text-foreground">No budget covers these dates</p>
              <p className="mt-0.5 text-[12px] text-muted-foreground">Budgets show up here for the months they cover.</p>
            </div>
            {onNavigateToTab && (
              <button
                type="button"
                onClick={() => onNavigateToTab('budgets')}
                className="h-8 flex-shrink-0 rounded-full bg-primary/10 px-3 text-[12px] font-semibold text-primary hover:bg-primary/15"
              >
                Create
              </button>
            )}
          </div>
        )}
      </div>

      {/* ===== Breakdown ===== */}
      <section aria-label="Breakdown">
        <SectionHeader title="Breakdown" />
        <div className="overflow-hidden rounded-[20px] border border-border bg-card shadow-card">
          <div className="border-b border-border p-2">
            <SegmentedControl
              ariaLabel="Breakdown view"
              size="sm"
              value={catMode}
              onChange={setCatMode}
              options={[
                { value: 'spending' as CatMode, label: 'Spending', color: '#f43f5e' },
                { value: 'income' as CatMode, label: 'Income', color: '#10b981' },
                { value: 'daily' as CatMode, label: 'Daily' },
              ]}
            />
          </div>
          <div className="p-4">
            {catMode === 'daily' ? (
              <div>
          <div className="flex items-center justify-between">
            <p className="text-[12px] font-medium text-muted-foreground">Spending by day of week</p>
            <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
              <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-primary" />Current</span>
              {prevRange && <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-border" />Previous</span>}
            </div>
          </div>
          <div className="relative mt-4 h-[176px]">
            {/* grid */}
            <div className="pointer-events-none absolute inset-0 flex flex-col justify-between">
              {[0, 1, 2, 3].map(i => <div key={i} className="h-px w-full bg-border/70" />)}
            </div>
            {/* bars */}
            <div className="relative flex h-full items-end gap-2.5">
              {WEEKDAY_LABELS.map((_, i) => {
                const cur = weekdayData.cur[i]
                const prev = weekdayData.prev[i]
                const curH = (cur / weekdayData.max) * 100
                const prevH = (prev / weekdayData.max) * 100
                const isSel = selectedDay === i
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setSelectedDay(isSel ? null : i)}
                    aria-label={`${WEEKDAY_LABELS[i]}: ${formatCurrency(cur)}`}
                    aria-pressed={isSel}
                    className="relative flex h-full flex-1 items-end justify-center"
                  >
                    {prevH > 0 && <div className="absolute bottom-0 w-full rounded-t-[10px] bg-secondary" style={{ height: `${prevH}%` }} />}
                    <motion.div
                      className={cn('relative w-full rounded-t-[10px] bg-gradient-to-t from-primary to-[#a78bfa] transition-opacity', selectedDay !== null && !isSel && 'opacity-50')}
                      initial={{ height: 0 }}
                      animate={{ height: `${curH}%` }}
                      transition={{ type: 'spring', stiffness: 220, damping: 26, delay: i * 0.03 }}
                      style={{ minHeight: cur > 0 ? 4 : 0 }}
                    />
                    {isSel && (
                      <span className="absolute -top-6 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-md bg-foreground px-1.5 py-0.5 text-[10px] font-semibold text-background">
                        {formatCurrency(cur)}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="mt-2 flex gap-2.5">
            {WEEKDAY_LABELS.map(d => (
              <span key={d} className="flex-1 text-center text-[10px] font-medium text-muted-foreground">{d}</span>
            ))}
          </div>
              </div>
            ) : (
              <CategoryBreakdown
                key={catMode}
                items={categoryData.list.map(c => ({ name: c.name, value: c.value }))}
                type={catMode === 'spending' ? 'expense' : 'income'}
                variant="donut"
                emptyText={`No ${catMode} in this period.`}
              />
            )}
          </div>
        </div>
      </section>

      {/* ===== Labels ===== */}
      {labelData.list.length > 0 && (
        <section aria-label="Labels">
          <SectionHeader title="Labels" />
          <div className="overflow-hidden rounded-[20px] border border-border bg-card shadow-card">
            {labelData.list.map((l, i) => (
              <div key={l.name} className={cn('px-4 py-3', i > 0 && 'border-t border-border/60')}>
                <div className="flex items-center justify-between gap-3">
                  <span className="min-w-0 truncate text-[14px] font-semibold text-foreground">#{l.name}</span>
                  <span className="flex-shrink-0 text-[11.5px] text-muted-foreground">{l.count} {l.count === 1 ? 'record' : 'records'}</span>
                </div>
                {l.spent > 0 && (
                  <div className="mt-2">
                    <div className="flex items-center justify-between text-[12px]"><span className="text-muted-foreground">Spent</span><span className="font-bold tabular-nums text-negative">{formatCurrency(l.spent)}</span></div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-secondary"><div className="h-full rounded-full bg-negative" style={{ width: `${Math.max(3, (l.spent / labelData.max) * 100)}%` }} /></div>
                  </div>
                )}
                {l.income > 0 && (
                  <div className="mt-2">
                    <div className="flex items-center justify-between text-[12px]"><span className="text-muted-foreground">Income</span><span className="font-bold tabular-nums text-positive">{formatCurrency(l.income)}</span></div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-secondary"><div className="h-full rounded-full bg-positive" style={{ width: `${Math.max(3, (l.income / labelData.max) * 100)}%` }} /></div>
                  </div>
                )}
              </div>
            ))}
          </div>
          <p className="mt-2 flex items-center gap-1 px-1 text-[11.5px] text-muted-foreground">Multi-label records count under each label<InfoTip title="Labels">A record with several labels is counted under each one. To see the records, filter Transactions by label.</InfoTip></p>
        </section>
      )}
      {/* ===== Payment modes ===== */}
      <div>
        <h2 className="text-[17px] font-semibold tracking-tight text-foreground mb-3">Payment modes</h2>
        <div className="rounded-[20px] bg-card border border-border/70 p-5 shadow-card space-y-4">
          <SegmentedControl
            ariaLabel="Payment modes"
            size="sm"
            value={payMode}
            onChange={setPayMode}
            options={[
              { value: 'spending' as PayMode, label: 'Spending', color: '#f43f5e' },
              { value: 'income' as PayMode, label: 'Income', color: '#10b981' },
              { value: 'transfers' as PayMode, label: 'Transfers', color: '#0ea5e9' },
            ]}
          />

          {paymentData.length > 0 ? (
            <div className="space-y-1">
              {paymentData.map(g => <PayModeGroup key={g.type} group={g} total={paymentData.reduce((x, y) => x + y.value, 0)} />)}
            </div>
          ) : (
            <p className="text-center text-[13px] text-muted-foreground py-4">No {payMode} in this period.</p>
          )}
        </div>
      </div>

      {/* ===== Stats ===== */}
      <div>
        <h2 className="text-[17px] font-semibold tracking-tight text-foreground mb-3">Stats</h2>
        <div className="rounded-[20px] bg-card border border-border/70 p-5 shadow-card space-y-5">
          {/* Average spending */}
          <div>
            <p className="text-[12px] font-bold uppercase tracking-wider text-negative mb-3">Average Spending</p>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-[13px] text-muted-foreground">Per day</p>
                <FitAmount max={20} min={12} className="mt-0.5 font-extrabold leading-tight text-foreground">{formatCurrency(stats.spendPerDay)}</FitAmount>
              </div>
              <div>
                <p className="text-[13px] text-muted-foreground">Per transaction</p>
                <FitAmount max={20} min={12} className="mt-0.5 font-extrabold leading-tight text-foreground">{formatCurrency(stats.spendPerTx)}</FitAmount>
              </div>
            </div>
          </div>
          <div className="h-px bg-border/60" />
          {/* Average income */}
          <div>
            <p className="text-[12px] font-bold uppercase tracking-wider text-positive mb-3">Average Income</p>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-[13px] text-muted-foreground">Per day</p>
                <FitAmount max={20} min={12} className="mt-0.5 font-extrabold leading-tight text-foreground">{formatCurrency(stats.incomePerDay)}</FitAmount>
              </div>
              <div>
                <p className="text-[13px] text-muted-foreground">Per transaction</p>
                <FitAmount max={20} min={12} className="mt-0.5 font-extrabold leading-tight text-foreground">{formatCurrency(stats.incomePerTx)}</FitAmount>
              </div>
            </div>
          </div>
        </div>
      </div>
      <ExportSheet
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        transactions={safeTx}
        accounts={safeAccounts}
        currentRange={{ start: toYMD(range.start), end: toYMD(range.end), label: period === 'all' ? 'All time' : rangeLabel }}
      />
    </div>
  )
}

/* Raised round ‹ / › button that presses down when tapped. */
type FlowTab = 'lending' | 'investments' | 'goals' | 'debtplanner'
interface FlowRow { key: string; label: string; value: number; hint: string; color: string; Icon: React.ElementType; tab?: FlowTab; always?: boolean }

const EASE_OUT = [0.22, 1, 0.36, 1] as const
const pctOf = (v: number, total: number) => (total > 0 ? Math.max(0, Math.min(100, (v / total) * 100)) : 0)
const fmtPct = (v: number) => (v > 0 && v < 1 ? '<1%' : `${Math.round(v)}%`)

/** One coloured bar split into the rows' shares. */
function StackBar({ rows, total }: { rows: FlowRow[]; total: number }) {
  return (
    <div className="flex h-2 w-full gap-[3px] overflow-hidden rounded-full bg-secondary">
      {rows.filter(r => r.value > 0).map((r, i) => (
        <motion.span
          key={r.key}
          className="h-full rounded-full"
          style={{ background: r.color }}
          initial={{ width: 0 }}
          animate={{ width: `${pctOf(r.value, total)}%` }}
          transition={{ duration: 0.6, delay: 0.08 + i * 0.06, ease: EASE_OUT }}
        />
      ))}
    </div>
  )
}

function FlowGroup({ title, tone, rows, total, onOpen }: { title: string; tone: 'in' | 'out'; rows: FlowRow[]; total: number; onOpen?: (tab: FlowTab) => void }) {
  const visible = rows.filter(r => r.always || r.value >= 0.005)
  const accent = tone === 'in' ? 'var(--positive)' : 'var(--negative)'
  const Arrow = tone === 'in' ? ArrowDownRight : ArrowUpRight
  return (
    <motion.section
      variants={{ hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0 } }}
      className="rounded-[20px] border border-border/70 bg-secondary/40 p-3.5"
    >
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl" style={{ background: `color-mix(in srgb, ${accent} 15%, transparent)`, color: accent }}>
          <Arrow className="h-[18px] w-[18px]" strokeWidth={2.4} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{title}</p>
          <p className="truncate text-[18px] font-bold leading-tight tabular-nums" style={{ color: accent }}>
            {tone === 'in' ? '+' : '−'}{formatCurrency(total)}
          </p>
        </div>
        <span className="flex-shrink-0 rounded-full bg-card px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
          {visible.length} {tone === 'in' ? (visible.length === 1 ? 'source' : 'sources') : (visible.length === 1 ? 'item' : 'items')}
        </span>
      </div>
      <div className="mt-3"><StackBar rows={visible} total={total} /></div>
      <ul className="mt-2">
        {visible.map(r => {
          const share = pctOf(r.value, total)
          const tappable = !!(r.tab && onOpen)
          const body = (
            <>
              <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl" style={{ background: `color-mix(in srgb, ${r.color} 14%, transparent)`, color: r.color }}>
                <r.Icon className="h-[17px] w-[17px]" strokeWidth={2.2} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-[13.5px] font-semibold text-foreground">{r.label}</span>
                  <span className="flex-shrink-0 text-[13.5px] font-semibold tabular-nums text-foreground">{formatCurrency(r.value)}</span>
                </span>
                <span className="mt-0.5 flex items-baseline justify-between gap-3">
                  <span className="truncate text-[11.5px] text-muted-foreground">{r.hint}</span>
                  <span className="flex-shrink-0 text-[11.5px] font-medium tabular-nums text-muted-foreground">{fmtPct(share)}</span>
                </span>
              </span>
              <span className="flex w-4 flex-shrink-0 justify-end">
                {tappable && <ChevronRight className="h-4 w-4 text-muted-foreground/70" />}
              </span>
            </>
          )
          const cls = 'flex w-full items-center gap-3 rounded-2xl px-1.5 py-2.5 text-left'
          return (
            <li key={r.key}>
              {tappable
                ? <button type="button" onClick={() => onOpen!(r.tab!)} className={cn(cls, 'transition-colors active:bg-card')}>{body}</button>
                : <div className={cls}>{body}</div>}
            </li>
          )
        })}
      </ul>
    </motion.section>
  )
}

/**
 * Money in / Money out, folded under the summary totals. Income stays earned
 * income (market standard); lending, borrowing, investing and goals are
 * listed too so nothing that moved through your accounts is hidden.
 */
function MoneyFlowBreakdown({ flow, carry, investAsSpending, outstanding, onOpen }: {
  flow: MoneyFlow
  /** Carry forward from before this period (negative = shortfall). 0 when the setting is off. */
  carry: number
  investAsSpending: boolean
  outstanding: { owedToYou: number; youOwe: number }
  onOpen?: (tab: FlowTab) => void
}) {
  const [open, setOpen] = useState(false)
  const reduce = useReducedMotion()
  const carryIn = Math.max(0, carry)
  const carryOut = Math.max(0, -carry)
  const totalIn = flow.totalIn + carryIn
  const totalOut = flow.totalOut + carryOut
  const spent = flow.out.spent + (investAsSpending ? flow.out.invested : 0)
  const inRows: FlowRow[] = [
    { key: 'carry', label: 'Carry forward', value: carryIn, color: '#8b5cf6', Icon: Wallet, hint: 'Left over from earlier' },
    { key: 'income', label: 'Income', value: flow.in.income, always: true, color: '#22c55e', Icon: Banknote,
      hint: flow.in.lendingInterest > 0 ? `Incl. ${formatCurrency(flow.in.lendingInterest)} lending interest` : 'Salary, payouts, profit, interest' },
    { key: 'repaid', label: 'Repaid to you', value: flow.in.repaidToYou, tab: 'lending', color: '#14b8a6', Icon: Handshake,
      hint: outstanding.owedToYou > 0 ? `${formatCurrency(outstanding.owedToYou)} still owed` : 'Loans paid back' },
    { key: 'borrowed', label: 'Borrowed', value: flow.in.borrowed, tab: 'lending', color: '#f59e0b', Icon: Landmark, hint: 'To be paid back' },
    { key: 'invback', label: 'From investments', value: flow.in.investmentsBack, tab: 'investments', color: '#0ea5e9', Icon: TrendingUp, hint: 'Your money from sales' },
    { key: 'goalsback', label: 'From goals', value: flow.in.savingsBack, tab: 'goals', color: '#a855f7', Icon: PiggyBank, hint: 'Taken out of savings' },
    { key: 'otherin', label: 'Other', value: flow.in.other, color: '#94a3b8', Icon: Wallet, hint: 'Adjustments' },
  ]
  const outRows: FlowRow[] = [
    { key: 'carryout', label: 'Carry forward', value: carryOut, color: '#8b5cf6', Icon: Wallet, hint: 'Overspent earlier' },
    { key: 'spent', label: 'Spent', value: spent, always: true, color: '#f43f5e', Icon: ShoppingBag,
      hint: [investAsSpending && flow.out.invested > 0 ? `Incl. ${formatCurrency(flow.out.invested)} invested` : '', flow.out.refunds > 0 ? `After ${formatCurrency(flow.out.refunds)} refunds` : ''].filter(Boolean).join(' · ') || 'Everyday spending' },
    { key: 'invested', label: 'Invested', value: investAsSpending ? 0 : flow.out.invested, tab: 'investments', color: '#0ea5e9', Icon: TrendingUp, hint: 'Still yours, in your portfolio' },
    { key: 'lent', label: 'Lent out', value: flow.out.lentOut, tab: 'lending', color: '#14b8a6', Icon: Handshake, hint: 'You will get this back' },
    { key: 'repaidby', label: 'Repaid by you', value: flow.out.repaidByYou, tab: 'debtplanner', color: '#f59e0b', Icon: Landmark,
      hint: outstanding.youOwe > 0 ? `${formatCurrency(outstanding.youOwe)} still to pay` : 'Loan and EMI payments' },
    { key: 'goals', label: 'To goals', value: flow.out.savedToGoals, tab: 'goals', color: '#a855f7', Icon: PiggyBank, hint: 'Moved to savings' },
    { key: 'otherout', label: 'Other', value: flow.out.other, color: '#94a3b8', Icon: Wallet, hint: 'Adjustments' },
  ]
  const net = flow.net + carry
  const kept = pctOf(Math.max(0, net), totalIn)
  const inShare = totalIn + totalOut > 0 ? (totalIn / (totalIn + totalOut)) * 100 : 50

  return (
    <div className="relative mt-5 border-t border-border pt-4">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        className="group w-full rounded-2xl text-left"
      >
        <div className="flex items-center justify-between gap-3">
          <span className="text-[13px] font-semibold text-foreground">Money in &amp; out</span>
          <span className="flex items-center gap-1 rounded-full bg-primary/12 px-3 py-1.5 text-[12px] font-semibold text-primary transition-colors group-active:bg-primary/20">
            {open ? 'Hide' : 'Breakdown'}
            <motion.span animate={{ rotate: open ? 180 : 0 }} transition={{ duration: reduce ? 0 : 0.3, ease: EASE_OUT }} className="flex">
              <ChevronDown className="h-3.5 w-3.5" strokeWidth={2.6} />
            </motion.span>
          </span>
        </div>
        {/* In vs out at a glance */}
        <div className="mt-3 flex h-1.5 w-full gap-1 overflow-hidden rounded-full">
          <motion.span className="h-full rounded-full bg-positive" initial={false} animate={{ width: `${inShare}%` }} transition={{ duration: 0.5, ease: EASE_OUT }} />
          <span className="h-full flex-1 rounded-full bg-negative" />
        </div>
        <div className="mt-2 flex items-center justify-between text-[12px] tabular-nums">
          <span className="flex items-center gap-1.5 font-semibold text-positive"><span className="h-1.5 w-1.5 rounded-full bg-positive" />In {formatCurrency(totalIn)}</span>
          <span className="flex items-center gap-1.5 font-semibold text-negative">Out {formatCurrency(totalOut)}<span className="h-1.5 w-1.5 rounded-full bg-negative" /></span>
        </div>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="flow"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: reduce ? 0 : 0.38, ease: EASE_OUT }}
            className="overflow-hidden"
          >
            <motion.div
              className="space-y-3 pt-4"
              initial="hidden"
              animate="show"
              variants={{ hidden: {}, show: { transition: { staggerChildren: reduce ? 0 : 0.07 } } }}
            >
              <FlowGroup title="Money in" tone="in" rows={inRows} total={totalIn} onOpen={onOpen} />
              <FlowGroup title="Money out" tone="out" rows={outRows} total={totalOut} onOpen={onOpen} />

              <motion.div
                variants={{ hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0 } }}
                className="relative overflow-hidden rounded-[20px] border p-4"
                style={{
                  borderColor: `color-mix(in srgb, ${net >= 0 ? 'var(--primary)' : 'var(--negative)'} 30%, transparent)`,
                  background: `linear-gradient(135deg, color-mix(in srgb, ${net >= 0 ? 'var(--primary)' : 'var(--negative)'} 18%, transparent), transparent 70%)`,
                }}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Net balance</p>
                    <p className={cn('mt-0.5 truncate text-[22px] font-bold leading-tight tabular-nums', net >= 0 ? 'text-primary' : 'text-negative')}>
                      {net < 0 ? '−' : ''}{formatCurrency(Math.abs(net))}
                    </p>
                  </div>
                  {totalIn > 0 && (
                    <div className="relative h-14 w-14 flex-shrink-0">
                      <svg viewBox="0 0 36 36" className="h-full w-full -rotate-90">
                        <circle cx="18" cy="18" r="15.5" fill="none" stroke="currentColor" strokeWidth="3.5" className="text-secondary" />
                        <motion.circle
                          cx="18" cy="18" r="15.5" fill="none" strokeWidth="3.5" strokeLinecap="round"
                          stroke={net >= 0 ? 'var(--primary)' : 'var(--negative)'}
                          strokeDasharray={2 * Math.PI * 15.5}
                          initial={{ strokeDashoffset: 2 * Math.PI * 15.5 }}
                          animate={{ strokeDashoffset: 2 * Math.PI * 15.5 * (1 - (net >= 0 ? kept : 100) / 100) }}
                          transition={{ duration: 0.8, delay: 0.2, ease: EASE_OUT }}
                        />
                      </svg>
                      <span className="absolute inset-0 flex flex-col items-center justify-center leading-none">
                        <span className="text-[11px] font-bold tabular-nums text-foreground">
                          {net >= 0 ? fmtPct(kept) : `${Math.round((totalOut / totalIn) * 100)}%`}
                        </span>
                        <span className="mt-0.5 text-[8px] font-semibold uppercase text-muted-foreground">{net >= 0 ? 'kept' : 'out'}</span>
                      </span>
                    </div>
                  )}
                </div>
                <p className="mt-2 text-[12px] leading-snug text-muted-foreground">
                  {net >= 0
                    ? <>You kept <span className="font-semibold text-foreground">{fmtPct(kept)}</span> of the money that came in.</>
                    : <>Money out was <span className="font-semibold text-foreground">{Math.round((totalOut / Math.max(1, totalIn)) * 100)}%</span> of money in, {formatCurrency(Math.abs(net))} more than came in.</>}
                  {' '}Transfers between your accounts are left out. Card spends count when you pay the bill.
                </p>
              </motion.div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function NavArrow({ dir, onClick }: { dir: -1 | 1; onClick: () => void }) {
  const Icon = dir < 0 ? ChevronLeft : ChevronRight
  return (
    <motion.button
      type="button"
      onClick={onClick}
      aria-label={dir < 0 ? 'Previous period' : 'Next period'}
      whileHover={{ y: -1 }}
      whileTap={{ y: 1, scale: 0.94 }}
      transition={{ type: 'spring', stiffness: 600, damping: 30 }}
      className="relative flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full border border-[#d3ccf0] text-[#4c3fd6] dark:border-white/10 dark:text-[#c3b4ff]"
      style={{
        background: 'linear-gradient(180deg, var(--card) 0%, color-mix(in srgb, var(--secondary) 75%, var(--card)) 100%)',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,1), 0 1px 2px rgba(36,26,82,0.10), 0 4px 10px -2px rgba(76,63,214,0.25)',
      }}
    >
      <Icon className="h-[18px] w-[18px]" strokeWidth={2.6} />
    </motion.button>
  )
}

/* ------------------------------------------------------------------ *
 * Inline themed range calendar (pick start → end)
 * ------------------------------------------------------------------ */
const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

function ymd(y: number, m: number, d: number) {
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function RangeCalendar({ start, end, onChange }: { start: string; end: string; onChange: (start: string, end: string) => void }) {
  const [viewDate, setViewDate] = useState(() => new Date((start || toYMD(new Date())) + 'T00:00:00'))
  // Which endpoint the next tap sets. Starts fresh: the first tap sets a new
  // start date, the next tap sets the end. Then it cycles.
  const [picking, setPicking] = useState<'start' | 'end'>('start')
  // Day grid, or jump straight to a month / year.
  const [view, setView] = useState<'day' | 'month' | 'year'>('day')

  const year = viewDate.getFullYear()
  const month = viewDate.getMonth()
  const firstDay = new Date(year, month, 1).getDay()
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const yearPageStart = year - (year % 12)

  const startD = start ? new Date(start + 'T00:00:00') : null
  const endD = end ? new Date(end + 'T00:00:00') : null
  const now = new Date()

  const handleDay = (day: number) => {
    const picked = ymd(year, month, day)
    const pickedD = new Date(picked + 'T00:00:00')
    if (picking === 'start') {
      onChange(picked, picked)
      setPicking('end')
      return
    }
    if (startD && pickedD < startD) onChange(picked, start)
    else onChange(start, picked)
    setPicking('start')
  }

  const inRange = (day: number) => {
    if (!startD || !endD) return false
    const d = new Date(ymd(year, month, day) + 'T00:00:00')
    return d > startD && d < endD
  }
  const isStart = (day: number) => startD && ymd(year, month, day) === toYMD(startD)
  const isEnd = (day: number) => endD && ymd(year, month, day) === toYMD(endD)

  const cells: (number | null)[] = []
  for (let i = 0; i < firstDay; i++) cells.push(null)
  for (let d = 1; d <= daysInMonth; d++) cells.push(d)

  const fmt = (d: Date | null) => d ? d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'

  /* Quick ranges, including "Since <year>" for the last few years. */
  const todayYMD = toYMD(now)
  const presets: { label: string; start: string }[] = [
    { label: 'Last 30 days', start: toYMD(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29)) },
    { label: 'Last 3 months', start: toYMD(new Date(now.getFullYear(), now.getMonth() - 2, 1)) },
    { label: 'Last 6 months', start: toYMD(new Date(now.getFullYear(), now.getMonth() - 5, 1)) },
    { label: 'This year', start: toYMD(new Date(now.getFullYear(), 0, 1)) },
    ...[1, 2, 3].map(n => ({ label: `Since ${now.getFullYear() - n}`, start: toYMD(new Date(now.getFullYear() - n, 0, 1)) })),
  ]
  const applyPreset = (from: string) => {
    onChange(from, todayYMD)
    setPicking('start')
    setView('day')
    setViewDate(new Date(from + 'T00:00:00'))
  }

  const prev = () => setViewDate(view === 'day' ? new Date(year, month - 1, 1) : new Date(year - (view === 'year' ? 12 : 1), month, 1))
  const next = () => setViewDate(view === 'day' ? new Date(year, month + 1, 1) : new Date(year + (view === 'year' ? 12 : 1), month, 1))
  const title = view === 'day' ? `${MONTHS[month]} ${year}` : view === 'month' ? String(year) : `${yearPageStart} – ${yearPageStart + 11}`

  const focusEndpoint = (which: 'start' | 'end') => {
    setPicking(which)
    const d = which === 'start' ? startD : endD
    if (d) setViewDate(new Date(d.getFullYear(), d.getMonth(), 1))
    setView('day')
  }

  return (
    <div className="rounded-[20px] border border-border/70 bg-card p-5 shadow-card">
      {/* Selected range: tap either end to change it */}
      <div className="mb-4 flex items-center justify-center gap-2">
        {(['start', 'end'] as const).map((which, i) => (
          <React.Fragment key={which}>
            {i === 1 && <span className="text-[13px] font-bold text-muted-foreground">→</span>}
            <button
              type="button"
              onClick={() => focusEndpoint(which)}
              aria-pressed={picking === which}
              className={cn(
                'rounded-full px-3 py-1.5 text-[12px] font-bold transition-colors',
                picking === which ? 'bg-primary text-primary-foreground shadow-fab' : 'bg-secondary text-foreground hover:bg-accent'
              )}
            >
              {fmt(which === 'start' ? startD : endD)}
            </button>
          </React.Fragment>
        ))}
      </div>

      {/* Quick ranges */}
      <div className="no-scrollbar -mx-5 mb-4 flex gap-2 overflow-x-auto px-5">
        {presets.map(p => {
          const on = start === p.start && end === todayYMD
          return (
            <button
              key={p.label}
              type="button"
              onClick={() => applyPreset(p.start)}
              className={cn(
                'h-8 flex-shrink-0 whitespace-nowrap rounded-full border px-3 text-[12px] font-semibold transition-colors',
                on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:bg-secondary'
              )}
            >
              {p.label}
            </button>
          )
        })}
      </div>

      {/* Header: tap the title to jump to a month, then a year */}
      <div className="mb-3 flex items-center justify-between">
        <button type="button" onClick={prev} aria-label="Previous" className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary/60 transition-colors hover:bg-secondary">
          <ChevronLeft className="h-4 w-4" strokeWidth={2.4} />
        </button>
        <button
          type="button"
          onClick={() => setView(v => (v === 'day' ? 'month' : v === 'month' ? 'year' : 'day'))}
          className="flex items-center gap-1 rounded-full px-3 py-1.5 text-[15px] font-extrabold text-foreground transition-colors hover:bg-secondary"
          aria-label="Choose month or year"
        >
          {title}
          <ChevronDown className={cn('h-4 w-4 text-primary transition-transform', view !== 'day' && 'rotate-180')} strokeWidth={2.6} />
        </button>
        <button type="button" onClick={next} aria-label="Next" className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary/60 transition-colors hover:bg-secondary">
          <ChevronRight className="h-4 w-4" strokeWidth={2.4} />
        </button>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={view}
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.97 }}
          transition={{ duration: 0.16 }}
        >
          {view === 'day' && (
            <>
              <div className="mb-1 grid grid-cols-7">
                {WEEKDAYS.map((wd, i) => (
                  <div key={i} className="py-1 text-center text-[11px] font-bold text-muted-foreground">{wd}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-y-1">
                {cells.map((day, idx) => {
                  if (day === null) return <div key={idx} />
                  const st = isStart(day)
                  const en = isEnd(day)
                  const mid = inRange(day)
                  const endpoint = st || en
                  return (
                    <div key={idx} className={cn('flex justify-center', mid && 'bg-primary/12', st && !en && 'rounded-l-full bg-primary/12', en && !st && 'rounded-r-full bg-primary/12')}>
                      <button
                        type="button"
                        onClick={() => handleDay(day)}
                        className={cn(
                          'flex h-10 w-10 items-center justify-center rounded-full text-[13px] font-semibold transition-all',
                          endpoint ? 'bg-primary text-primary-foreground shadow-card' : mid ? 'font-semibold text-primary' : 'text-foreground hover:bg-secondary'
                        )}
                      >
                        {day}
                      </button>
                    </div>
                  )
                })}
              </div>
            </>
          )}

          {view === 'month' && (
            <div className="grid grid-cols-3 gap-2">
              {MONTHS.map((m, i) => {
                const on = i === month
                const isNow = i === now.getMonth() && year === now.getFullYear()
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => { setViewDate(new Date(year, i, 1)); setView('day') }}
                    className={cn(
                      'h-12 rounded-2xl text-[13.5px] font-semibold transition-colors',
                      on ? 'bg-primary text-primary-foreground shadow-fab' : isNow ? 'bg-primary/10 text-primary' : 'bg-secondary/50 text-foreground hover:bg-secondary'
                    )}
                  >
                    {m.slice(0, 3)}
                  </button>
                )
              })}
            </div>
          )}

          {view === 'year' && (
            <div className="grid grid-cols-3 gap-2">
              {Array.from({ length: 12 }, (_, i) => yearPageStart + i).map(y => {
                const on = y === year
                const isNow = y === now.getFullYear()
                return (
                  <button
                    key={y}
                    type="button"
                    onClick={() => { setViewDate(new Date(y, month, 1)); setView('month') }}
                    className={cn(
                      'h-12 rounded-2xl text-[13.5px] font-semibold tabular-nums transition-colors',
                      on ? 'bg-primary text-primary-foreground shadow-fab' : isNow ? 'bg-primary/10 text-primary' : 'bg-secondary/50 text-foreground hover:bg-secondary'
                    )}
                  >
                    {y}
                  </button>
                )
              })}
            </div>
          )}
        </motion.div>
      </AnimatePresence>

      <div className="mt-3 border-t border-border/60 pt-3 text-center">
        <p className="text-[12px] text-muted-foreground">
          {view !== 'day'
            ? `Pick a ${view} to jump to`
            : picking === 'start' ? 'Tap a day to set the start date' : 'Now tap a day to set the end date'}
        </p>
      </div>
    </div>
  )
}
