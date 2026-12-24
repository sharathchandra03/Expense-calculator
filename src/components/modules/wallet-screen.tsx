'use client'

import { SegmentedControl } from '@/components/ui/segmented-control'
import { CalendarDatePicker } from '@/components/ui/calendar-date-picker'
import React, { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { motion, AnimatePresence, useReducedMotion, useMotionValue, useTransform } from 'framer-motion'
import { Area, AreaChart, CartesianGrid, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowDownToLine, ArrowDownRight, ArrowLeftRight, ArrowUpRight, CalendarRange, HandCoins, Plus, Search, Settings, Wallet, Banknote, Eye, EyeOff, Fingerprint, Landmark, CreditCard, Bitcoin, TrendingUp, LayoutGrid, ChevronRight } from 'lucide-react'
import { isBiometricAvailable, verifyWithBiometric } from '@/lib/biometric'
import { useToast } from '@/components/ui/toast-notification'
import { db } from '@/db/schema'
import { formatCurrency, getCurrencySymbol, cn } from '@/lib/utils'
import { getCategoryConfig } from '@/lib/category-icons'
import { BudgetManagementService } from '@/services/BudgetManagementService'
import { cardOutstanding, isCard } from '@/services/AccountBalanceService'
import { NetWorthService } from '@/services/NetWorthService'
import { WealthHistoryService } from '@/services/WealthHistoryService'
import { isConsumption } from '@/services/LedgerAccountingService'
import {
  HeaderIconButton,
  ListCard,
  SectionHeader,
  TransactionRow,
  formatTxStamp,
} from '@/components/ui/fintech'

type QuickMode = 'expense' | 'income' | 'transfer'
type TxFilter = 'all' | 'income' | 'expense'
type WealthRange = '7d' | '1m' | '6m' | '1y' | 'max' | 'custom'

const WEALTH_RANGES: { value: Exclude<WealthRange, 'custom'>; label: string; days?: number }[] = [
  { value: '7d', label: '7D', days: 7 },
  { value: '1m', label: '1M', days: 30 },
  { value: '6m', label: '6M', days: 182 },
  { value: '1y', label: '1Y', days: 365 },
  { value: 'max', label: 'MAX' },
]

const toYMD = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

const formatChartDate = (date: string, includeYear = false) =>
  new Date(`${date}T00:00:00`).toLocaleDateString('en-US', {
    day: 'numeric',
    month: 'short',
    ...(includeYear ? { year: 'numeric' } : {}),
  })

const formatAxisDate = (date: string, includeYear: boolean) =>
  new Date(`${date}T00:00:00`).toLocaleDateString('en-US', includeYear
    ? { month: 'short', year: '2-digit' }
    : { day: 'numeric', month: 'short' })

const formatCompactMoney = (value: number) => {
  const absolute = Math.abs(value)
  const sign = value < 0 ? '-' : ''
  if (absolute >= 10_000_000) return `${sign}${(absolute / 10_000_000).toFixed(absolute >= 100_000_000 ? 0 : 1)}Cr`
  if (absolute >= 100_000) return `${sign}${(absolute / 100_000).toFixed(absolute >= 1_000_000 ? 0 : 1)}L`
  if (absolute >= 1_000) return `${sign}${(absolute / 1_000).toFixed(absolute >= 100_000 ? 0 : 1)}k`
  return `${sign}${Math.round(absolute)}`
}

interface WalletScreenProps {
  onNavigateToTab: (tab: string) => void
  onQuickAdd: (mode?: QuickMode) => void
  onSearch?: () => void
}

// Colour + icon per account type (same palette as the Accounts screen).
const TYPE_STYLE: Record<string, { icon: React.ElementType; color: string }> = {
  cash: { icon: Banknote, color: '#10b981' },
  bank: { icon: Landmark, color: '#3b82f6' },
  wallet: { icon: Wallet, color: '#8b5cf6' },
  card: { icon: CreditCard, color: '#f59e0b' },
  investment: { icon: TrendingUp, color: '#06b6d4' },
  crypto: { icon: Bitcoin, color: '#f97316' },
}

const GROUP_LABEL: Record<string, string> = {
  bank: 'Banks',
  card: 'Cards',
  cash: 'Cash',
  wallet: 'Wallets',
  investment: 'Investments',
  crypto: 'Crypto',
}
const GROUP_ORDER = ['bank', 'card', 'cash', 'wallet', 'investment', 'crypto']

const ACCOUNT_TYPE_LABEL: Record<string, string> = {
  cash: 'Cash',
  bank: 'Bank Account',
  card: 'Credit Card',
  investment: 'Investment',
  crypto: 'Crypto',
  wallet: 'Wallet',
}

/** Depth effect: as the page scrolls, the hero shrinks, tilts away, fades and lags behind the content. */
function useRecedeOnScroll(scrolled: ReturnType<typeof useMotionValue<number>>) {
  const reduce = useReducedMotion()
  React.useEffect(() => {
    if (reduce) return
    const el = document.querySelector<HTMLElement>('.app-scroll')
    if (!el) return
    const onScroll = () => scrolled.set(el.scrollTop)
    onScroll()
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [reduce, scrolled])

  const scale = useTransform(scrolled, [0, 360], [1, 0.86], { clamp: true })
  const opacity = useTransform(scrolled, [0, 120, 380], [1, 0.85, 0], { clamp: true })
  const y = useTransform(scrolled, [0, 360], [0, 70], { clamp: true })
  const rotateX = useTransform(scrolled, [0, 360], [0, 14], { clamp: true })
  const blurPx = useTransform(scrolled, [0, 380], [0, 6], { clamp: true })
  const filter = useTransform(blurPx, v => `blur(${v}px)`)
  if (reduce) return undefined
  return { scale, opacity, y, rotateX, filter, transformOrigin: '50% 100%', transformPerspective: 900, willChange: 'transform, opacity' } as const
}

export function WalletScreen({ onNavigateToTab, onQuickAdd, onSearch }: WalletScreenProps) {
  // The wealth chart slides back like a card when the page scrolls up, and returns when it scrolls down again.
  const scrolled = useMotionValue(0)
  const recede = useRecedeOnScroll(scrolled)
  const accounts = useLiveQuery(() => db.accounts.toArray(), [], [])
  const transactions = useLiveQuery(() => db.transactions.orderBy('date').reverse().toArray(), [], [])
  const budgets = useLiveQuery(() => db.budgets.toArray(), [], [])
  const assets = useLiveQuery(() => db.assets.toArray(), [], [])
  const investments = useLiveQuery(() => db.investments.toArray(), [], [])
  const lending = useLiveQuery(() => db.lending.toArray(), [], [])
  const goals = useLiveQuery(() => db.goals.toArray(), [], [])
  const debts = useLiveQuery(() => db.debts.toArray(), [], [])

  const [wealthRange, setWealthRange] = useState<WealthRange>('1m')
  const [customPicker, setCustomPicker] = useState<null | 'start' | 'end'>(null)
  const [customRange, setCustomRange] = useState(() => {
    const end = new Date()
    const start = new Date(end)
    start.setDate(start.getDate() - 29)
    return { start: toYMD(start), end: toYMD(end) }
  })
  const [selectedType, setSelectedType] = useState<string>('all')
  const [selectedId, setSelectedId] = useState<string>('all')
  const [filter, setFilter] = useState<TxFilter>('all')
  const [filterOpen, setFilterOpen] = useState(false)
  const [typesOpen, setTypesOpen] = useState(false)
  const reduceMotion = useReducedMotion()
  // Gentle breathing + a little shake every few seconds while the type list is closed.
  const nudge = !typesOpen && !reduceMotion

  // Balances start hidden every visit; revealing needs the device fingerprint /
  // screen lock when available (same flow as the Accounts screen).
  const { showToast } = useToast()
  const [showBalance, setShowBalance] = useState(false)
  const [bioAvailable, setBioAvailable] = useState(false)
  const [verifying, setVerifying] = useState(false)
  useEffect(() => { isBiometricAvailable().then(setBioAvailable) }, [])
  const toggleBalance = async () => {
    if (showBalance) { setShowBalance(false); return }
    if (bioAvailable) {
      setVerifying(true)
      const ok = await verifyWithBiometric()
      setVerifying(false)
      if (!ok) { showToast('Authentication failed', 'error'); return }
    }
    setShowBalance(true)
  }
  const masked = `${getCurrencySymbol()}••••••`
  const money = (v: number) => (showBalance ? formatCurrency(v) : masked)

  const wealthInput = useMemo(
    () => ({ accounts, transactions, assets, investments, lending, goals, debts }),
    [accounts, transactions, assets, investments, lending, goals, debts]
  )
  const currentWealth = useMemo(
    () => NetWorthService.compute(accounts, assets, investments, lending, goals, debts).netWorth,
    [accounts, assets, investments, lending, goals, debts]
  )
  const todayKey = toYMD(new Date())
  const firstWealthDate = useMemo(
    () => WealthHistoryService.earliestKnownDate(wealthInput, todayKey),
    [wealthInput, todayKey]
  )
  const wealthWindow = useMemo(() => {
    if (wealthRange === 'custom') {
      return customRange.start <= customRange.end
        ? customRange
        : { start: customRange.end, end: customRange.start }
    }

    const end = new Date(`${todayKey}T00:00:00`)
    if (wealthRange === 'max') {
      let start = firstWealthDate > todayKey ? todayKey : firstWealthDate
      if (start === todayKey) {
        const prior = new Date(end)
        prior.setDate(prior.getDate() - 1)
        start = toYMD(prior)
      }
      return { start, end: todayKey }
    }

    const days = WEALTH_RANGES.find(item => item.value === wealthRange)?.days ?? 30
    const start = new Date(end)
    start.setDate(start.getDate() - (days - 1))
    return { start: toYMD(start), end: todayKey }
  }, [wealthRange, customRange, firstWealthDate, todayKey])
  const wealthSeries = useMemo(
    () => WealthHistoryService.buildSeries(
      wealthInput,
      wealthWindow.start,
      wealthWindow.end,
      wealthRange === 'max' ? 180 : 370,
    ),
    [wealthInput, wealthWindow, wealthRange]
  )
  const endingWealth = wealthWindow.end === todayKey
    ? currentWealth
    : (wealthSeries.at(-1)?.value ?? currentWealth)
  const startingWealth = wealthSeries[0]?.value ?? endingWealth
  const wealthChange = endingWealth - startingWealth
  const wealthChangePct = startingWealth !== 0 ? (wealthChange / Math.abs(startingWealth)) * 100 : null
  const wealthAmountText = formatCurrency(endingWealth)
  const wealthAmountSize =
    wealthAmountText.length <= 12 ? 'text-[38px]' : wealthAmountText.length <= 15 ? 'text-[32px]' : wealthAmountText.length <= 18 ? 'text-[27px]' : 'text-[23px]'
  const wealthRangeLabel = `${formatChartDate(wealthWindow.start, wealthWindow.start.slice(0, 4) !== wealthWindow.end.slice(0, 4))} – ${formatChartDate(wealthWindow.end, true)}`
  const chartDomain = useMemo<[number, number]>(() => {
    const values = wealthSeries.map(point => point.value)
    const min = values.length ? Math.min(...values) : 0
    const max = values.length ? Math.max(...values) : 0
    const spread = max - min
    const padding = Math.max(spread * 0.1, Math.max(Math.abs(min), Math.abs(max)) * 0.02, 100)

    // Keep zero as a natural floor/ceiling when every point has the same sign.
    // This prevents a positive wealth history from showing misleading negative ticks.
    const lower = min >= 0 ? Math.max(0, min - padding) : min - padding
    const upper = max <= 0 ? Math.min(0, max + padding) : max + padding
    return [Math.floor(lower), Math.ceil(upper === lower ? upper + Math.max(padding, 1) : upper)]
  }, [wealthSeries])
  const chartTicks = useMemo(() => {
    const [min, max] = chartDomain
    return Array.from({ length: 4 }, (_, index) =>
      Math.round(min + ((max - min) * index) / 3)
    )
  }, [chartDomain])

  // Accounts grouped by type (Banks, Cards, Cash…), in a fixed order.
  const groups = useMemo(() => {
    const map = new Map<string, typeof accounts>()
    accounts.forEach(a => {
      const key = TYPE_STYLE[a.type] ? a.type : 'bank'
      map.set(key, [...(map.get(key) || []), a])
    })
    return GROUP_ORDER.filter(k => map.has(k)).map(k => ({ type: k, items: map.get(k)! }))
  }, [accounts])

  const activeType = groups.some(g => g.type === selectedType) ? selectedType : 'all'
  const groupItems = useMemo(
    () => activeType === 'all' ? accounts : groups.find(g => g.type === activeType)!.items,
    [activeType, accounts, groups]
  )
  // A group with one account selects that account directly.
  const selected = useMemo(
    () => accounts.find(a => a.id === selectedId && (activeType === 'all' || groupItems.includes(a))) ??
      (activeType !== 'all' && groupItems.length === 1 ? groupItems[0] : undefined),
    [accounts, selectedId, activeType, groupItems]
  )
  const activeId = selected ? selected.id : 'all'
  const scope = useMemo(() => selected ? [selected] : groupItems, [selected, groupItems])
  const scopeIds = useMemo(() => new Set(scope.map(a => a.id)), [scope])
  const scoped = activeType !== 'all' || !!selected

  // Cards are credit, not money you hold: their dues are shown separately.
  const cardsInScope = scope.filter(isCard)
  const moneyInScope = scope.filter(a => !isCard(a))
  const cardsOnly = moneyInScope.length === 0 && cardsInScope.length > 0
  const dues = cardsInScope.reduce((s, a) => s + cardOutstanding(a), 0)
  const creditLeft = cardsInScope.reduce((s, a) => s + Math.max(0, a.balance || 0), 0)
  const balance = cardsOnly ? dues : moneyInScope.reduce((sum, account) => sum + (account.balance || 0), 0)

  const pickType = (type: string) => {
    setSelectedType(type)
    setSelectedId('all')
  }

  // Monthly limit = the active monthly budgets' combined limit (same source as Home).
  const monthlyLimit = useMemo(
    () =>
      budgets
        .filter(b => b.isActive && b.period === 'monthly' && BudgetManagementService.getTiming(b) === 'active')
        .reduce((s, b) => s + b.limit, 0),
    [budgets]
  )

  const monthSpent = useMemo(() => {
    const now = new Date()
    return transactions
      .filter(tx => {
        if (!isConsumption(tx)) return false
        if (scoped && !scopeIds.has(tx.accountId)) return false
        const d = new Date(tx.date + 'T00:00:00')
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
      })
      .reduce((s, tx) => s + tx.amount, 0)
  }, [transactions, scoped, scopeIds])

  const visibleTx = useMemo(
    () =>
      transactions
        .filter(tx => (!scoped || scopeIds.has(tx.accountId)) && (filter === 'all' || tx.type === filter))
        .slice(0, 6),
    [transactions, scoped, scopeIds, filter]
  )

  const balanceText = formatCurrency(balance)
  const balanceSize =
    balanceText.length <= 11 ? 'text-[34px]' : balanceText.length <= 14 ? 'text-[29px]' : balanceText.length <= 17 ? 'text-[24px]' : 'text-[20px]'

  const accountName = (id: string) => accounts.find(a => a.id === id)?.name
  const cardTitle = selected ? selected.name : activeType === 'all' ? 'All Accounts' : `All ${GROUP_LABEL[activeType]}`
  const cardSubtitle = selected
    ? ACCOUNT_TYPE_LABEL[selected.type] || 'Account'
    : activeType === 'all'
      ? `All accounts · ${accounts.length}`
      : `${groupItems.length} accounts`

  const actions = [
    { label: 'Add', icon: Plus, onClick: () => onQuickAdd('income') },
    { label: 'Withdraw', icon: ArrowDownToLine, onClick: () => onQuickAdd('expense') },
    { label: 'Transfer', icon: ArrowLeftRight, onClick: () => onQuickAdd('transfer') },
    { label: 'Request', icon: HandCoins, onClick: () => onNavigateToTab('lending') },
  ]

  return (
    <div className="flex flex-col bg-background pb-6">
      <div className="space-y-6 px-5 pt-4">
        {/* Wealth header: title and all three actions share one row. */}
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0 pt-0.5">
            <h1 className="whitespace-nowrap text-[25px] font-bold tracking-tight text-foreground">Overall Wealth</h1>
            <p className="mt-1 text-[11.5px] font-medium text-muted-foreground">{wealthRangeLabel}</p>
          </div>
          <div className="flex flex-shrink-0 items-center gap-2">
            {onSearch && (
              <HeaderIconButton label="Search" onClick={onSearch}>
                <Search className="h-[18px] w-[18px]" strokeWidth={2} />
              </HeaderIconButton>
            )}
            <HeaderIconButton label="Settings" onClick={() => onNavigateToTab('settings')}>
              <Settings className="h-[18px] w-[18px]" strokeWidth={2} />
            </HeaderIconButton>
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              onClick={toggleBalance}
              disabled={verifying}
              aria-label={showBalance ? 'Hide wealth' : 'Show wealth'}
              aria-pressed={showBalance}
              className={cn(
                'flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full border shadow-card transition-colors disabled:opacity-60',
                showBalance ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-primary'
              )}
            >
              {verifying
                ? <Fingerprint className="h-[18px] w-[18px] animate-pulse" strokeWidth={2.1} />
                : showBalance
                  ? <EyeOff className="h-[18px] w-[18px]" strokeWidth={2.1} />
                  : <Eye className="h-[18px] w-[18px]" strokeWidth={2.1} />}
            </motion.button>
          </div>
        </header>

        {/* App-wide net worth, viewed across time. */}
        <motion.section aria-label="Wealth history" className="relative z-0 -mt-2" style={recede}>
          <SegmentedControl<WealthRange>
            ariaLabel="Wealth date range"
            size="sm"
            className="-ml-2 w-[calc(100%+0.5rem)]"
            value={wealthRange}
            onChange={(value) => {
              setWealthRange(value)
              if (value === 'custom') setCustomPicker('start')
            }}
            options={[
              ...WEALTH_RANGES.map(item => ({ value: item.value as WealthRange, label: item.label })),
              {
                value: 'custom',
                label: (
                  <>
                    <CalendarRange className="h-[17px] w-[17px]" strokeWidth={2.2} aria-hidden />
                    <span className="sr-only">Custom</span>
                  </>
                ),
              },
            ]}
          />

          <AnimatePresence initial={false}>
            {wealthRange === 'custom' && (
              <motion.div
                initial={{ opacity: 0, height: 0, y: -6 }}
                animate={{ opacity: 1, height: 'auto', y: 0 }}
                exit={{ opacity: 0, height: 0, y: -6 }}
                transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}
                className="overflow-hidden"
              >
                <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCustomPicker('start')}
                    className="min-w-0 rounded-2xl border border-border/70 bg-card px-3 py-2.5 text-left shadow-card"
                  >
                    <span className="block text-[9.5px] font-bold uppercase tracking-wider text-muted-foreground">From</span>
                    <span className="block truncate text-[12.5px] font-semibold text-foreground">{formatChartDate(customRange.start, true)}</span>
                  </button>
                  <span className="text-[12px] font-bold text-muted-foreground">→</span>
                  <button
                    type="button"
                    onClick={() => setCustomPicker('end')}
                    className="min-w-0 rounded-2xl border border-border/70 bg-card px-3 py-2.5 text-left shadow-card"
                  >
                    <span className="block text-[9.5px] font-bold uppercase tracking-wider text-muted-foreground">To</span>
                    <span className="block truncate text-[12.5px] font-semibold text-foreground">{formatChartDate(customRange.end, true)}</span>
                  </button>
                </div>
                <div className="mt-2 flex gap-2 overflow-x-auto pb-1 no-scrollbar" aria-label="Quick custom ranges">
                  {[
                    { label: 'YTD', start: `${new Date().getFullYear()}-01-01` },
                    { label: 'Since 2024', start: '2024-01-01' },
                    { label: 'Full history', start: firstWealthDate > todayKey ? todayKey : firstWealthDate },
                  ].map(option => (
                    <button
                      key={option.label}
                      type="button"
                      onClick={() => setCustomRange({ start: option.start, end: todayKey })}
                      className="h-8 flex-shrink-0 rounded-full border border-border bg-card px-3 text-[11px] font-semibold text-muted-foreground transition-colors hover:text-foreground"
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <p className={cn('mt-5 whitespace-nowrap font-bold leading-none tracking-tight tabular-nums text-foreground', wealthAmountSize)}>
            {showBalance ? wealthAmountText : masked}
          </p>
          <div className="mt-2 min-h-6">
            {showBalance ? (
              <span className={cn(
                'inline-flex items-center gap-1.5 text-[14px] font-semibold tabular-nums',
                wealthChange > 0 ? 'text-positive' : wealthChange < 0 ? 'text-negative' : 'text-muted-foreground'
              )}>
                {wealthChange >= 0
                  ? <ArrowUpRight className="h-4 w-4" strokeWidth={2.4} />
                  : <ArrowDownRight className="h-4 w-4" strokeWidth={2.4} />}
                {wealthChange > 0 ? '+' : wealthChange < 0 ? '-' : ''}{formatCurrency(Math.abs(wealthChange))}
                <span className="font-medium text-muted-foreground">
                  {wealthChangePct === null ? 'in this range' : `(${Math.abs(wealthChangePct).toFixed(1)}%)`}
                </span>
              </span>
            ) : (
              <button type="button" onClick={toggleBalance} disabled={verifying} className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-primary">
                <Fingerprint className="h-3.5 w-3.5" />
                {verifying ? 'Verifying…' : bioAvailable ? 'Verify to view your wealth' : 'Tap to view your wealth'}
              </button>
            )}
          </div>

          <div className="relative mt-3 h-[230px] w-full" aria-label={showBalance ? `Wealth chart from ${wealthRangeLabel}` : 'Wealth chart hidden'}>
            {showBalance ? (
              <div className="-ml-2 h-full w-[calc(100%+0.5rem)]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={wealthSeries} margin={{ top: 16, right: 4, left: -12, bottom: 8 }}>
                  <defs>
                    <linearGradient id="wealth-area-fill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#6d5efc" stopOpacity={0.28} />
                      <stop offset="100%" stopColor="#6d5efc" stopOpacity={0.015} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.65} />
                  <XAxis
                    dataKey="date"
                    axisLine={false}
                    tickLine={false}
                    height={34}
                    tickMargin={11}
                    minTickGap={48}
                    padding={{ left: 8, right: 4 }}
                    tick={{ fill: 'var(--muted-foreground)', fontSize: 10.5 }}
                    tickFormatter={(date) => formatAxisDate(String(date), wealthWindow.start.slice(0, 4) !== wealthWindow.end.slice(0, 4))}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    width={52}
                    tickMargin={6}
                    ticks={chartTicks}
                    allowDecimals={false}
                    domain={chartDomain}
                    tick={{ fill: 'var(--muted-foreground)', fontSize: 10.5 }}
                    tickFormatter={(value) => formatCompactMoney(Number(value))}
                  />
                  <Tooltip
                    cursor={{ stroke: '#6d5efc', strokeWidth: 1.5, strokeOpacity: 0.42, strokeDasharray: '4 4' }}
                    wrapperStyle={{ outline: 'none', pointerEvents: 'none', zIndex: 20 }}
                    content={({ active, payload, label }) => {
                      if (!active || !payload?.length) return null
                      const value = Number(payload[0].value)
                      if (!Number.isFinite(value)) return null
                      return (
                        <div className="min-w-[142px] rounded-[14px] border border-border bg-card px-3.5 py-3 text-left shadow-elevated">
                          <p className="text-[10.5px] font-semibold text-muted-foreground">{formatChartDate(String(label), true)}</p>
                          <p className="mt-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Total wealth</p>
                          <p className="mt-0.5 whitespace-nowrap text-[14px] font-bold tabular-nums text-foreground">{formatCurrency(value)}</p>
                        </div>
                      )
                    }}
                  />
                  <Area
                    key={`${wealthRange}-${wealthWindow.start}-${wealthWindow.end}`}
                    type="monotone"
                    dataKey="value"
                    stroke="#6d5efc"
                    strokeWidth={3}
                    fill="url(#wealth-area-fill)"
                    dot={false}
                    activeDot={{ r: 5, fill: 'var(--card)', stroke: '#6d5efc', strokeWidth: 3 }}
                    animationDuration={520}
                    animationEasing="ease-out"
                  />
                  {wealthSeries.length > 0 && (
                    <ReferenceDot
                      x={wealthSeries.at(-1)!.date}
                      y={wealthSeries.at(-1)!.value}
                      r={4.5}
                      fill="var(--card)"
                      stroke="#6d5efc"
                      strokeWidth={3}
                      ifOverflow="visible"
                    />
                  )}
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <button
                type="button"
                onClick={toggleBalance}
                disabled={verifying}
                className="absolute inset-0 flex w-full items-center justify-center overflow-hidden rounded-[20px] border border-border/60 bg-gradient-to-b from-primary/[0.07] to-transparent"
              >
                <svg viewBox="0 0 340 150" className="absolute inset-x-3 bottom-3 h-[150px] w-[calc(100%-1.5rem)] text-primary/20" aria-hidden>
                  <path d="M4 118 C42 113, 70 120, 106 93 S174 82, 205 61 S273 70, 336 28" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
                  <path d="M4 118 C42 113, 70 120, 106 93 S174 82, 205 61 S273 70, 336 28 L336 150 L4 150 Z" fill="currentColor" opacity="0.25" />
                </svg>
                <span className="relative flex items-center gap-2 rounded-full border border-border bg-card/95 px-4 py-2 text-[12.5px] font-semibold text-primary shadow-card">
                  <Eye className="h-4 w-4" /> Reveal wealth history
                </span>
              </button>
            )}
          </div>

        </motion.section>

        <CalendarDatePicker
          open={customPicker === 'start'}
          value={customRange.start}
          onConfirm={(date) => {
            const nextDate = date > todayKey ? todayKey : date
            setCustomRange(range => ({ start: nextDate, end: nextDate > range.end ? nextDate : range.end }))
            setCustomPicker('end')
          }}
          onCancel={() => setCustomPicker(null)}
        />
        <CalendarDatePicker
          open={customPicker === 'end'}
          value={customRange.end}
          onConfirm={(date) => {
            const nextDate = date > todayKey ? todayKey : date
            setCustomRange(range => ({ start: nextDate < range.start ? nextDate : range.start, end: nextDate }))
            setCustomPicker(null)
          }}
          onCancel={() => setCustomPicker(null)}
        />

        <div className="flex items-end justify-between gap-3 pt-1">
          <h2 className="text-[25px] font-bold tracking-tight text-foreground">Accounts</h2>
          <p className={cn(
            'max-w-[58%] whitespace-nowrap text-right font-bold leading-tight tracking-tight tabular-nums text-foreground',
            balanceText.length <= 12 ? 'text-[20px]' : balanceText.length <= 15 ? 'text-[17px]' : 'text-[14px]'
          )}>
            {showBalance ? balanceText : masked}
          </p>
        </div>

        {/* Account switcher: account types first, then the accounts inside the chosen type */}
        {accounts.length > 1 && (
          <div className="-mt-2 mb-2 space-y-1">
            <div className="relative -mx-5">
              <div className="no-scrollbar flex gap-2 overflow-x-auto px-5 pb-3 pt-2" role="tablist" aria-label="Account types">
                {[{ type: 'all', count: accounts.length }, ...groups.map(g => ({ type: g.type, count: g.items.length }))].map((g, idx) => {
                  const active = g.type === activeType
                  if (!active && !typesOpen) return null
                  const st = g.type === 'all' ? { icon: LayoutGrid, color: '#6d5efc' } : TYPE_STYLE[g.type]
                  const Icon = st.icon
                  const label = g.type === 'all' ? 'All' : GROUP_LABEL[g.type]
                  return (
                    <motion.button
                      key={g.type}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      aria-expanded={active ? typesOpen : undefined}
                      layout
                      initial={active ? false : { opacity: 0, x: -24, scale: 0.6 }}
                      animate={
                        active && nudge
                          ? { opacity: 1, x: 0, scale: [1, 1.045, 1, 1, 1, 1, 1], rotate: [0, 0, 0, -3, 3, -2, 0] }
                          : { opacity: 1, x: 0, scale: 1, rotate: 0 }
                      }
                      transition={
                        active && nudge
                          ? {
                              scale: { duration: 3, repeat: Infinity, ease: 'easeInOut', times: [0, 0.25, 0.5, 0.62, 0.7, 0.78, 1] },
                              rotate: { duration: 3, repeat: Infinity, ease: 'easeInOut', times: [0, 0.25, 0.5, 0.62, 0.7, 0.78, 1] },
                              default: { type: 'spring', stiffness: 420, damping: 28 },
                            }
                          : { type: 'spring', stiffness: 420, damping: 28, delay: active ? 0 : idx * 0.06 }
                      }
                      whileTap={{ scale: 0.94 }}
                      onClick={() => {
                        if (active) setTypesOpen(o => !o)
                        else { pickType(g.type); setTypesOpen(false) }
                      }}
                      className="relative flex h-10 flex-shrink-0 items-center gap-2 whitespace-nowrap rounded-full pl-1.5 pr-1.5 text-[12.5px] font-semibold transition-shadow"
                      style={
                        active
                          ? { background: `linear-gradient(135deg, ${st.color}, ${st.color}cc)`, color: '#fff', boxShadow: `0 4px 10px ${st.color}45` }
                          : { backgroundColor: `${st.color}14`, color: st.color, boxShadow: `inset 0 0 0 1px ${st.color}2e` }
                      }
                    >
                      <motion.span
                        className="flex h-7 w-7 items-center justify-center rounded-full"
                        style={{ backgroundColor: active ? 'rgba(255,255,255,0.22)' : `${st.color}22` }}
                        animate={active ? { rotate: [0, -12, 10, 0], scale: [1, 1.15, 1] } : { rotate: 0, scale: 1 }}
                        transition={{ duration: 0.5, ease: 'easeOut' }}
                      >
                        <Icon className="h-3.5 w-3.5" strokeWidth={2.3} />
                      </motion.span>
                      {label}
                      <span
                        className="flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[10.5px] font-bold"
                        style={{ backgroundColor: active ? 'rgba(255,255,255,0.25)' : `${st.color}1f` }}
                      >
                        {g.count}
                      </span>
                      {active && (
                        <motion.span
                          animate={typesOpen ? { rotate: 180, x: 0 } : nudge ? { rotate: 0, x: [0, 3, 0] } : { rotate: 0, x: 0 }}
                          transition={typesOpen || !nudge ? { duration: 0.25 } : { duration: 1.2, repeat: Infinity, ease: 'easeInOut' }}
                          className="flex h-5 w-5 items-center justify-center rounded-full bg-white/20"
                        >
                          <ChevronRight className="h-3.5 w-3.5" strokeWidth={2.8} />
                        </motion.span>
                      )}
                    </motion.button>
                  )
                })}
                <AnimatePresence initial={false}>
                  {!typesOpen && (
                    <motion.button
                      key="types-hint"
                      type="button"
                      onClick={() => setTypesOpen(true)}
                      initial={{ opacity: 0, x: -10 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: -10, transition: { duration: 0.12 } }}
                      transition={{ duration: 0.25, delay: 0.1 }}
                      className="flex h-10 flex-shrink-0 items-center whitespace-nowrap pl-1 pr-2 text-left"
                    >
                      <span className="leading-tight">
                        <span className="block text-[12px] font-semibold text-foreground">View by account type</span>
                        <span className="block text-[10.5px] text-muted-foreground">Tap to see {groups.map(g => GROUP_LABEL[g.type]).slice(0, 3).join(', ')}</span>
                      </span>
                    </motion.button>
                  )}
                </AnimatePresence>
              </div>
              {/* fade on the right edge hints that the row scrolls */}
              <div className="pointer-events-none absolute bottom-3 right-0 top-2 w-8 bg-gradient-to-l from-background to-transparent" />
            </div>

            <AnimatePresence initial={false}>
              {activeType !== 'all' && groupItems.length > 1 && (
                <motion.div
                  key={activeType}
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}
                  className="relative -mx-5 overflow-hidden"
                >
                  <div className="no-scrollbar flex gap-2 overflow-x-auto px-5 pb-3" role="tablist" aria-label={`${GROUP_LABEL[activeType]} accounts`}>
                    {[{ id: 'all', name: `All ${GROUP_LABEL[activeType]}` }, ...groupItems.map(a => ({ id: a.id, name: a.name }))].map(a => {
                      const active = a.id === activeId
                      const color = TYPE_STYLE[activeType].color
                      return (
                        <button
                          key={a.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setSelectedId(a.id)}
                          className={cn(
                            'flex h-8 flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-[12px] font-medium transition-colors',
                            active ? 'border-transparent bg-card text-foreground shadow-card' : 'border-border bg-transparent text-muted-foreground'
                          )}
                          style={active ? { boxShadow: `inset 0 0 0 1.5px ${color}` } : undefined}
                        >
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color, opacity: active ? 1 : 0.5 }} />
                          {a.name}
                        </button>
                      )
                    })}
                  </div>
                  <div className="pointer-events-none absolute bottom-3 right-0 top-0 w-8 bg-gradient-to-l from-background to-transparent" />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {/* Account summary card */}
        <section className="rounded-[24px] border border-border bg-card p-5 shadow-card" aria-label="Account summary">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-[12px] font-medium text-muted-foreground">{cardTitle}</p>
              <p className="mt-0.5 truncate text-[12.5px] text-muted-foreground">{cardSubtitle}</p>
            </div>
            <div className="flex flex-shrink-0 items-center gap-2">
              <motion.button
                type="button"
                whileTap={{ scale: 0.92 }}
                onClick={toggleBalance}
                disabled={verifying}
                aria-label={showBalance ? 'Hide balance' : 'Show balance'}
                aria-pressed={showBalance}
                className={cn(
                  'flex h-10 w-10 items-center justify-center rounded-xl transition-colors disabled:opacity-60',
                  showBalance ? 'bg-primary text-primary-foreground' : 'bg-accent text-primary'
                )}
              >
                {verifying
                  ? <Fingerprint className="h-[18px] w-[18px] animate-pulse" strokeWidth={2.1} />
                  : showBalance
                    ? <EyeOff className="h-[18px] w-[18px]" strokeWidth={2.1} />
                    : <Eye className="h-[18px] w-[18px]" strokeWidth={2.1} />}
              </motion.button>
              <button
                type="button"
                onClick={() => onNavigateToTab('accounts')}
                aria-label="Manage accounts"
                className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-primary"
              >
                <Wallet className="h-[18px] w-[18px]" strokeWidth={2.1} />
              </button>
            </div>
          </div>
          <p className="mt-4 text-[11.5px] font-medium text-muted-foreground">
            {cardsOnly ? 'Amount owed' : cardsInScope.length ? 'Money you have (cards excluded)' : 'Balance'}
          </p>
          <p
            className={cn(
              'mt-0.5 whitespace-nowrap font-bold leading-tight tracking-tight tabular-nums',
              showBalance && (cardsOnly ? dues > 0 : balance < 0) ? 'text-negative' : 'text-foreground',
              balanceSize
            )}
          >
            {showBalance ? balanceText : masked}
          </p>
          {!showBalance && (
            <button type="button" onClick={toggleBalance} disabled={verifying} className="mt-1 flex items-center gap-1 text-[11.5px] font-medium text-primary">
              <Fingerprint className="h-3.5 w-3.5" />
              {verifying ? 'Verifying…' : bioAvailable ? 'Tap the eye and verify to view' : 'Tap the eye to view'}
            </button>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-3 text-[12px] text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-positive" />
              <span className="font-medium text-foreground">Active</span>
            </span>
            {cardsInScope.length > 0 && (
              <span className="flex items-center gap-1.5">
                <CreditCard className="h-3.5 w-3.5" />
                {cardsOnly
                  ? <>Credit left: <span className="font-medium text-foreground">{money(creditLeft)}</span></>
                  : <>Card dues: <span className={cn('font-medium', dues > 0 ? 'text-negative' : 'text-foreground')}>{money(dues)}</span></>}
              </span>
            )}
            <span className="flex items-center gap-1.5">
              <Banknote className="h-3.5 w-3.5" />
              {monthlyLimit > 0 ? (
                <>Monthly Limit: <span className="font-medium text-foreground">{money(monthlyLimit)}</span></>
              ) : (
                <>Spent this month: <span className="font-medium text-foreground">{money(monthSpent)}</span></>
              )}
            </span>
          </div>
        </section>

        {/* Wallet actions */}
        <section className="grid grid-cols-4 gap-3" aria-label="Wallet actions">
          {actions.map(a => (
            <motion.button
              key={a.label}
              type="button"
              whileTap={{ scale: 0.94 }}
              onClick={a.onClick}
              className="flex min-h-[44px] flex-col items-center gap-2"
            >
              <span className="flex h-[52px] w-[52px] items-center justify-center rounded-2xl border border-border bg-card shadow-card">
                <a.icon className="h-5 w-5 text-primary" strokeWidth={2.1} />
              </span>
              <span className="text-[11.5px] font-medium text-muted-foreground">{a.label}</span>
            </motion.button>
          ))}
        </section>

        {/* Transactions */}
        <section aria-label="Transactions">
          <SectionHeader
            title="Transactions"
            action={filter === 'all' ? 'Filter' : `Filter · ${filter === 'income' ? 'Income' : 'Expense'}`}
            onAction={() => setFilterOpen(v => !v)}
          />
          {filterOpen && (
            <SegmentedControl
              ariaLabel="Filter transactions"
              size="sm"
              className="mb-3"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all' as TxFilter, label: 'All' },
                { value: 'income' as TxFilter, label: 'Income', color: '#10b981' },
                { value: 'expense' as TxFilter, label: 'Expense', color: '#f43f5e' },
              ]}
            />
          )}
          {visibleTx.length > 0 ? (
            <>
              <ListCard>
                {visibleTx.map(tx => {
                  const acct = accountName(tx.accountId)
                  const parts = [getCategoryConfig(tx.category).label, formatTxStamp(tx)]
                  if (!selected && acct) parts.push(acct)
                  return (
                    <TransactionRow key={tx.id} tx={tx} subtitle={parts.join(' · ')} onClick={() => onNavigateToTab('ledger')} />
                  )
                })}
              </ListCard>
              <button
                type="button"
                onClick={() => onNavigateToTab('ledger')}
                className="mt-3 flex min-h-[44px] w-full items-center justify-center rounded-[14px] border border-border bg-card text-[13px] font-medium text-primary shadow-card"
              >
                View all transactions
              </button>
            </>
          ) : (
            <div className="rounded-[20px] border border-border bg-card px-4 py-8 text-center shadow-card">
              <p className="text-[13px] font-medium text-foreground">No transactions to show</p>
              <p className="mt-1 text-[12px] text-muted-foreground">Use the + button below to add one.</p>
            </div>
          )}
        </section>
      </div>

    </div>
  )
}
