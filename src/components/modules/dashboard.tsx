'use client'

import React, { useState, useRef, useEffect, useCallback } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, Transaction, Lending, Asset, Goal, Bill, type Account, generateUUID, syncAccountToAsset } from '@/db/schema'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card'
import { formatCurrency, getCurrencySymbol, cn } from '@/lib/utils'
import { CurrencyIcon, CurrencyReceiptIcon } from '@/components/ui/currency-icon'
import { GripVertical, Bell, Search, Send, CreditCard, LineChart, ListChecks, ArrowDownToLine, ArrowLeftRight, ArrowUpRight, ArrowDownRight, Sparkles, Target, Calendar, ArrowRight, ShieldCheck, AlertCircle, ShoppingBag, Plus, Zap, TrendingUp, TrendingDown, Heart, Clock, UtensilsCrossed, Car, ShoppingCart, MoreHorizontal, X, Check, Settings, Wallet, ChevronRight, ChevronDown } from 'lucide-react'
import { motion, AnimatePresence, Reorder, useDragControls } from 'framer-motion'
import { DatePicker } from '@/components/ui/date-picker'
import { TimePicker } from '@/components/ui/time-picker'
import { HealthScoreService, HealthScoreBreakdown } from '@/services/HealthScoreService'
import { FinancialHealthService, FinancialHealthResult } from '@/services/FinancialHealthService'
import { SyncCard } from '@/components/ui/sync-card'
import { useUndo } from '@/components/ui/undo-toast'
import { SmartDefaultsService } from '@/services/SmartDefaultsService'
import { NetWorthService } from '@/services/NetWorthService'
import { InsightEngine } from '@/services/InsightEngine'
import { isCard, totalCardDues } from '@/services/AccountBalanceService'
import { PeriodDropdown, HERO_PERIODS, type HeroPeriod } from '@/components/ui/period-dropdown'
import { getCategoryConfig } from '@/lib/category-icons'
import { GoalService } from '@/services/GoalService'
import { DebtService } from '@/services/DebtService'
import { plannerDebts } from '@/services/DebtPlanService'
import { BudgetManagementService } from '@/services/BudgetManagementService'
import { InsightDeck } from '@/components/ui/insight-deck'
import { Amount } from '@/components/ui/amount'
import { QuickActions } from '@/components/modules/quick-actions'
import { BudgetPulse } from '@/components/modules/budget-pulse'
import { MonthSpendChart } from '@/components/modules/month-spend-chart'
import { ProfileAvatar, SectionHeader, TransactionRow, formatTxDay, formatTxTime, useProfileIdentity } from '@/components/ui/fintech'
import { isConsumption } from '@/services/LedgerAccountingService'
import { localDateKey } from '@/lib/planned-payment-schedule'

interface DashboardProps {
  onNavigateToTab: (tab: string) => void;
  /** Opens the global Quick Add sheet on the given tab. */
  onQuickAdd?: (mode?: 'expense' | 'income' | 'transfer') => void;
}

type DashCardId = 'spending' | 'health' | 'topcat' | 'month' | 'bills' | 'goals' | 'debt' | 'lending' | 'recent'

const DEFAULT_DASH_ORDER: DashCardId[] = ['spending', 'health', 'topcat', 'month', 'bills', 'goals', 'debt', 'lending', 'recent']

// Friendly names for the customizable Home cards ('recent' is shown above the
// cards already, so it isn't offered here).
const DASH_CARD_META: { id: DashCardId; label: string; desc: string; icon: React.ElementType; color: string }[] = [
  { id: 'spending', label: 'Spending pace', desc: 'Your average spend per day', icon: TrendingUp, color: '#6d5efc' },
  { id: 'health', label: 'Financial health', desc: 'Your overall money health score', icon: Heart, color: '#ec4899' },
  { id: 'topcat', label: 'Top categories', desc: 'Where most of your money went', icon: ShoppingBag, color: '#f59e0b' },
  { id: 'month', label: 'Monthly summary', desc: 'Income vs expenses this month', icon: Calendar, color: '#06b6d4' },
  { id: 'bills', label: 'Upcoming bills', desc: 'Bills due soon', icon: CurrencyReceiptIcon, color: '#f97316' },
  { id: 'goals', label: 'Savings goals', desc: 'Progress on your top goal', icon: Target, color: '#10b981' },
  { id: 'debt', label: 'Debt payoff', desc: 'Remaining debt and payoff plan', icon: TrendingDown, color: '#ef4444' },
  { id: 'lending', label: 'Lending', desc: 'Money lent and borrowed', icon: CurrencyIcon, color: '#8b5cf6' },
]

function getDashStoredOrder(): DashCardId[] {
  if (typeof window === 'undefined') return DEFAULT_DASH_ORDER
  try {
    const stored = localStorage.getItem('pennyflow-dash-order')
    if (stored) return JSON.parse(stored)
  } catch {}
  return DEFAULT_DASH_ORDER
}

export function Dashboard({ onNavigateToTab, onQuickAdd }: DashboardProps) {
  const { displayName, avatar } = useProfileIdentity()
  const unreadCount = useLiveQuery(async () => db.notifications.filter(n => !n.read).count(), [], 0) ?? 0
  // Read database live with null safety - use ?? for proper falsy handling
  const transactions = useLiveQuery(() => db.transactions.orderBy('date').reverse().limit(12).toArray()) ?? []
  const allTransactions = useLiveQuery(() => db.transactions.toArray()) ?? []
  const assets = useLiveQuery(() => db.assets.toArray()) ?? []
  const lending = useLiveQuery(() => db.lending.toArray()) ?? []
  const goals = useLiveQuery(() => db.goals.toArray()) ?? []
  const bills = useLiveQuery(() => db.bills.toArray()) ?? []
  const investments = useLiveQuery(() => db.investments.toArray()) ?? []
  const accounts = useLiveQuery(() => db.accounts.toArray()) ?? []
  const budgets = useLiveQuery(() => db.budgets.toArray()) ?? []
  const debts = useLiveQuery(() => db.debts.toArray()) ?? []

  // Quick-add state
  const [quickAddCategory, setQuickAddCategory] = useState<string | null>(null)
  const [quickAddAmount, setQuickAddAmount] = useState('')
  const [quickAddDate, setQuickAddDate] = useState(localDateKey())
  const [quickAddTime, setQuickAddTime] = useState(new Date().toTimeString().slice(0, 5))
  const [quickAddSaving, setQuickAddSaving] = useState(false)
  const [quickAddSuccess, setQuickAddSuccess] = useState(false)
  const quickAddInputRef = useRef<HTMLInputElement>(null)

  // Ensure arrays are never undefined
  const safeTransactions = Array.isArray(transactions) ? transactions : []
  const safeAllTransactions = Array.isArray(allTransactions) ? allTransactions : []
  const safeAssets = Array.isArray(assets) ? assets : []
  const safeLending = Array.isArray(lending) ? lending : []
  const safeGoals = Array.isArray(goals) ? goals : []
  const safeBills = Array.isArray(bills) ? bills : []
  const safeInvestments = Array.isArray(investments) ? investments : []
  const safeAccounts = Array.isArray(accounts) ? accounts : []
  const safeBudgets = Array.isArray(budgets) ? budgets : []
  const safeDebts = Array.isArray(debts) ? debts : []

  // === PHASE 0.1: Transaction-First Home Screen Data ===

  // Today's date string for filtering
  const todayStr = localDateKey()

  // Today's transactions
  const todayTransactions = React.useMemo(() => {
    return safeAllTransactions
      .filter(tx => tx.date === todayStr)
      .sort((a, b) => b.date.localeCompare(a.date))
  }, [safeAllTransactions, todayStr])

  // Monthly budget: for the currently-active monthly budgets, compute spend
  // across each budget's own categories (via the service) so the home bar
  // matches exactly what the Budgets screen shows. Upcoming budgets (a future
  // month) are excluded so the bar reflects the month in progress.
  const monthlyBudgetData = React.useMemo(() => {
    const activeBudgets = safeBudgets.filter(
      b => b.isActive && b.period === 'monthly' && BudgetManagementService.getTiming(b) === 'active'
    )

    const totalBudgetLimit = activeBudgets.reduce((sum, b) => sum + b.limit, 0)
    const monthlySpent = activeBudgets.reduce((sum, b) => {
      const { start, end } = BudgetManagementService.getCurrentPeriod(b)
      return sum + BudgetManagementService.calculateBudgetSpend(safeAllTransactions, b, start, end)
    }, 0)

    const remaining = totalBudgetLimit - monthlySpent
    const percentUsed = totalBudgetLimit > 0 ? Math.min(100, (monthlySpent / totalBudgetLimit) * 100) : 0

    return { totalBudgetLimit, monthlySpent, remaining, percentUsed, hasBudget: totalBudgetLimit > 0 }
  }, [safeBudgets, safeAllTransactions])

  // Today's total spending
  const todaySpent = React.useMemo(() => {
    return todayTransactions
      .filter(isConsumption)
      .reduce((sum, tx) => sum + tx.amount, 0)
  }, [todayTransactions])

  // Actual spending this calendar month, computed directly from transactions.
  // This is the source of truth for the "Spent" figures — it does NOT depend on
  // whether the user has set up budgets (budgets only drive the budget bar).
  // Internal transfers (category 'Transfer') are excluded so moving money
  // between your own accounts doesn't count as spending.
  const monthActualSpent = React.useMemo(() => {
    const now = new Date()
    return safeAllTransactions
      .filter(tx => {
        if (!isConsumption(tx)) return false
        const d = new Date(`${tx.date}T00:00:00`)
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
      })
      .reduce((sum, tx) => sum + tx.amount, 0)
  }, [safeAllTransactions])

  // Phase 2.7: Smart Insights
  // AI insights: full on-device analysis; Home shows the highest-priority few.
  const subscriptionsLive = useLiveQuery(() => db.subscriptions.toArray()) ?? []
  const plannedLive = useLiveQuery(() => db.plannedPayments.toArray()) ?? []
  const insightReport = React.useMemo(
    () => InsightEngine.analyse({
      transactions: safeAllTransactions, budgets: safeBudgets, accounts: safeAccounts, bills: safeBills,
      subscriptions: subscriptionsLive, goals: safeGoals, lending: safeLending, plannedPayments: plannedLive,
    }),
    [safeAllTransactions, safeBudgets, safeAccounts, safeBills, subscriptionsLive, safeGoals, safeLending, plannedLive]
  )
  const smartInsights = React.useMemo(
    () => insightReport.insights.filter(i => i.id !== 'need-data').slice(0, 6),
    [insightReport]
  )

  // Quick-add category definitions
  const QUICK_ADD_CATEGORIES = [
    { id: 'Food', label: 'Food', icon: UtensilsCrossed, color: 'text-orange-400', bg: 'bg-orange-500/10' },
    { id: 'Transport', label: 'Transport', icon: Car, color: 'text-blue-400', bg: 'bg-blue-500/10' },
    { id: 'Shopping', label: 'Shopping', icon: ShoppingCart, color: 'text-pink-400', bg: 'bg-pink-500/10' },
    { id: 'Utilities', label: 'Bills', icon: CurrencyReceiptIcon, color: 'text-amber-400', bg: 'bg-amber-500/10' },
  ]

  // Quick-add handler: save expense instantly
  const { showUndo } = useUndo()

  const handleQuickAddSave = useCallback(async () => {
    if (!quickAddCategory || !quickAddAmount || isNaN(Number(quickAddAmount)) || Number(quickAddAmount) <= 0) return

    setQuickAddSaving(true)
    const amount = parseFloat(quickAddAmount)

    try {
      // Smart default: use last-used account or first bank/cash
      const lastAccountId = SmartDefaultsService.getLastUsedAccount()
      const defaultAccount = (lastAccountId && safeAccounts.find(a => a.id === lastAccountId)) 
        || safeAccounts.find(a => a.type === 'bank') 
        || safeAccounts.find(a => a.type === 'cash') 
        || safeAccounts[0]

      const txId = generateUUID()

      await db.transaction('rw', [db.transactions, db.accounts, db.assets, db.systemLogs], async () => {
        await db.transactions.add({
          id: txId,
          date: quickAddDate,
          type: 'expense',
          category: quickAddCategory,
          accounting: 'expense',
          source: 'manual',
          amount,
          accountId: defaultAccount?.id || '',
          description: quickAddCategory,
          isRecurring: false,
        })

        // Deduct from account
        if (defaultAccount && !defaultAccount.linkedAccountId) {
          const newBalance = defaultAccount.balance - amount
          await db.accounts.update(defaultAccount.id, { balance: newBalance })
          await syncAccountToAsset(defaultAccount.name, newBalance)
          SmartDefaultsService.setLastUsedAccount(defaultAccount.id)
        }

        await db.systemLogs.add({
          id: generateUUID(),
          timestamp: new Date().toISOString(),
          type: 'transaction',
          description: `Quick-logged ${quickAddCategory}: ${formatCurrency(amount)}`,
          amount: -amount,
        })
      })

      setQuickAddSuccess(true)

      // Phase 0.6: Show undo toast
      showUndo(`${quickAddCategory} ${formatCurrency(amount)} logged`, async () => {
        await db.transaction('rw', [db.transactions, db.accounts, db.assets], async () => {
          await db.transactions.delete(txId)
          if (defaultAccount && !defaultAccount.linkedAccountId) {
            const acc = await db.accounts.get(defaultAccount.id)
            if (acc) {
              const revert = acc.balance + amount
              await db.accounts.update(defaultAccount.id, { balance: revert })
              await syncAccountToAsset(defaultAccount.name, revert)
            }
          }
        })
      })

      setTimeout(() => {
        setQuickAddCategory(null)
        setQuickAddAmount('')
        setQuickAddDate(localDateKey())
        setQuickAddTime(new Date().toTimeString().slice(0, 5))
        setQuickAddSuccess(false)
        setQuickAddSaving(false)
      }, 1200)
    } catch (err) {
      console.error('Quick-add failed:', err)
      setQuickAddSaving(false)
    }
  }, [quickAddCategory, quickAddAmount, quickAddDate, safeAccounts, todayStr])

  // Focus input when quick-add category opens
  useEffect(() => {
    if (quickAddCategory && quickAddInputRef.current) {
      setTimeout(() => quickAddInputRef.current?.focus(), 100)
    }
  }, [quickAddCategory])

  // Total live value of tracked investments (stocks/crypto/funds)
  const investmentsValue = React.useMemo(
    () => safeInvestments.reduce((sum, inv) => sum + (inv.currentValue || 0), 0),
    [safeInvestments]
  )

  // Calculate health score (legacy — kept for spending trend/cash utilities)
  const healthScore = React.useMemo(() => {
    return HealthScoreService.calculateHealthScore(safeAllTransactions, safeLending, safeAssets, safeBills)
  }, [safeAllTransactions, safeLending, safeAssets, safeBills])

  // Calculate metrics (legacy)
  const metrics = React.useMemo(() => {
    return HealthScoreService.calculateMetrics(safeAllTransactions, safeLending, safeAssets, safeBills)
  }, [safeAllTransactions, safeLending, safeAssets, safeBills])

  // NEW: Financial Health (redesigned service)
  const financialHealth: FinancialHealthResult = React.useMemo(() => {
    return FinancialHealthService.calculate({
      transactions: safeAllTransactions,
      lending: safeLending,
      assets: safeAssets,
      bills: safeBills,
      budgets: safeBudgets,
      goals: safeGoals,
      investments: safeInvestments,
      accounts: safeAccounts,
      debts: safeDebts,
    })
  }, [safeAllTransactions, safeLending, safeAssets, safeBills, safeBudgets, safeGoals, safeInvestments, safeAccounts, safeDebts])

  // Net worth: same shared definition used by Assets, Investments and Statistics,
  // so every screen shows the same figure.
  const netWorth = React.useMemo(
    () => NetWorthService.compute(safeAccounts, safeAssets, safeInvestments, safeLending, safeGoals, safeDebts).netWorth,
    [safeAccounts, safeAssets, safeInvestments, safeLending, safeGoals, safeDebts]
  )

  // Spending trend
  const spendingTrend = React.useMemo(() => {
    return HealthScoreService.getMonthlySpendingTrend(safeAllTransactions)
  }, [safeAllTransactions])

  // Cash analysis - use accounts for liquid assets
  const liquidAssets = safeAccounts
    .filter(a => a.type === 'cash' || a.type === 'bank')
    .reduce((sum, a) => sum + (a.balance || 0), 0)
  const { monthlyRecurring, monthlyExpenses } = metrics
  // Invested assets include investment accounts + tracked investments portfolio
  const investedAssets = safeAccounts
    .filter(a => a.type === 'investment' || a.type === 'crypto')
    .reduce((sum, a) => sum + (a.balance || 0), 0) + investmentsValue
  const availableCash = HealthScoreService.getAvailableCash(liquidAssets, monthlyRecurring)
  const isLowCash = HealthScoreService.isLowCash(liquidAssets, monthlyExpenses)
  const cashStatus = liquidAssets > monthlyRecurring ? 'healthy' : liquidAssets > monthlyRecurring * 0.5 ? 'warning' : 'critical'

  // Card order for reordering
  const [dashOrder, setDashOrder] = React.useState<DashCardId[]>(getDashStoredOrder)
  const [hiddenCards, setHiddenCards] = React.useState<DashCardId[]>(() => {
    if (typeof window === 'undefined') return []
    try {
      const s = localStorage.getItem('pennyflow-dash-hidden')
      if (s) {
        const parsed = JSON.parse(s)
        // Filter out old card IDs that no longer exist
        return parsed.filter((id: string) => DEFAULT_DASH_ORDER.includes(id as DashCardId))
      }
    } catch {}
    return []
  })
  const [compactMode, setCompactMode] = React.useState(() => {
    if (typeof window === 'undefined') return false
    return localStorage.getItem('pennyflow-dash-compact') === 'true'
  })
  const [showDashSettings, setShowDashSettings] = React.useState(false)
  // Insight cards stay folded away until the user opens them, so Home stays clean.
  const [insightsOpen, setInsightsOpen] = React.useState(false)

  const handleDashReorder = (newOrder: DashCardId[]) => {
    setDashOrder(newOrder)
    try { localStorage.setItem('pennyflow-dash-order', JSON.stringify(newOrder)) } catch {}
  }
  const toggleCardVisibility = (id: DashCardId) => {
    const updated = hiddenCards.includes(id) ? hiddenCards.filter(c => c !== id) : [...hiddenCards, id]
    setHiddenCards(updated)
    try { localStorage.setItem('pennyflow-dash-hidden', JSON.stringify(updated)) } catch {}
  }
  const toggleCompactMode = () => {
    const newVal = !compactMode
    setCompactMode(newVal)
    try { localStorage.setItem('pennyflow-dash-compact', String(newVal)) } catch {}
  }
  const resetDashLayout = () => {
    setDashOrder(DEFAULT_DASH_ORDER)
    setHiddenCards([])
    setCompactMode(false)
    try {
      localStorage.setItem('pennyflow-dash-order', JSON.stringify(DEFAULT_DASH_ORDER))
      localStorage.removeItem('pennyflow-dash-hidden')
      localStorage.removeItem('pennyflow-dash-compact')
    } catch {}
    setShowDashSettings(false)
  }

  const visibleDashOrder = dashOrder.filter(id => !hiddenCards.includes(id))
  // Order shown in the Customize panel: saved order first, then any cards the
  // saved order doesn't know about yet.
  const panelOrder: DashCardId[] = [
    ...dashOrder.filter(id => DASH_CARD_META.some(c => c.id === id)),
    ...DASH_CARD_META.map(c => c.id).filter(id => !dashOrder.includes(id)),
  ]

  // Category Icon Resolver
  const getCategoryIcon = (category: string, type: 'income' | 'expense') => {
    switch (category.toLowerCase()) {
      case 'salary': return <ShieldCheck className="h-4.5 w-4.5 text-emerald-500" />
      case 'food': return <ShoppingBag className="h-4.5 w-4.5 text-orange-400" />
      case 'entertainment': return <Sparkles className="h-4.5 w-4.5 text-indigo-400" />
      case 'shopping': return <ShoppingBag className="h-4.5 w-4.5 text-pink-400" />
      case 'utilities': return <Calendar className="h-4.5 w-4.5 text-blue-400" />
      case 'transport': return <ArrowRight className="h-4.5 w-4.5 text-yellow-500" />
      default: return type === 'income' 
        ? <ArrowUpRight className="h-4.5 w-4.5 text-emerald-500" /> 
        : <ArrowDownRight className="h-4.5 w-4.5 text-rose-500" />
    }
  }

  // Upcoming bills
  const upcomingBills = safeBills
    .filter(b => !b.isPaid)
    .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime())
    .slice(0, 2)

  const totalBillsThisMonth = safeBills
    .filter(b => {
      const dueDate = new Date(b.dueDate)
      const now = new Date()
      return dueDate.getMonth() === now.getMonth() && dueDate.getFullYear() === now.getFullYear()
    })
    .reduce((sum, b) => sum + b.amount, 0)

  // Primary Goal — highest-priority goal that isn't finished yet (falls back
  // to the first goal), with pacing so the card can show on-track status.
  const primaryGoal = React.useMemo(() => {
    const active = GoalService.sortByPriority(safeGoals.filter(g => g.currentAmount < g.targetAmount))
    return active[0] || safeGoals[0]
  }, [safeGoals])
  const primaryGoalPacing = primaryGoal ? GoalService.getPacing(primaryGoal) : null
  const goalProgress = primaryGoalPacing ? Math.round(primaryGoalPacing.progress) : 0

  // Debt summary for the debt card
  const debtSummary = React.useMemo(() => DebtService.summarize(plannerDebts(safeDebts, safeAccounts)), [safeDebts, safeAccounts])

  // Lending summary
  const totalLent = metrics.totalDebt === 0 ? 0 : metrics.totalDebt
  const activeLendingCount = safeLending.filter(l => l.status === 'active').length

  // Month income / net for hero trend line. Exclude internal transfers so the
  // income figure reflects real money coming in, mirroring the spend logic.
  const monthIncomeTotal = safeAllTransactions.filter(tx => {
    if (tx.type !== 'income' || tx.category === 'Transfer') return false
    const d = new Date(tx.date)
    return d.getMonth() === new Date().getMonth() && d.getFullYear() === new Date().getFullYear()
  }).reduce((sum, tx) => sum + tx.amount, 0)
  const monthNet = monthIncomeTotal - monthActualSpent
  const monthTrendPct = monthIncomeTotal > 0 ? Math.round((monthNet / monthIncomeTotal) * 100) : 0

  // Hero card period (This month / This year / All time), remembered between visits.
  const [heroPeriod, setHeroPeriodState] = React.useState<HeroPeriod>(() => {
    if (typeof window === 'undefined') return 'month'
    const v = localStorage.getItem('pennyflow-hero-period')
    return v === 'year' || v === 'all' ? v : 'month'
  })
  const setHeroPeriod = (v: HeroPeriod) => {
    setHeroPeriodState(v)
    try { localStorage.setItem('pennyflow-hero-period', v) } catch {}
  }

  // "Balance after expenses" is CASH based:
  //  - purchases/refunds made on a credit card are skipped (they live in Card dues),
  //  - paying a card bill (a transfer INTO a card) counts as the expense instead,
  //  - other transfers between your own accounts are ignored.
  // Budgets, Analytics and Insights still count card purchases when they happen.
  const heroStats = React.useMemo(() => {
    const cardIds = new Set(safeAccounts.filter(isCard).map(a => a.id))
    const now = new Date()
    const y = String(now.getFullYear())
    const ym = `${y}-${String(now.getMonth() + 1).padStart(2, '0')}`
    const inPeriod = (d: string) => heroPeriod === 'all' || d.startsWith(heroPeriod === 'year' ? `${y}-` : ym)
    let income = 0, spent = 0, cardBills = 0, skippedCardSpend = 0
    for (const tx of safeAllTransactions) {
      if (!tx.date || !inPeriod(tx.date)) continue
      const onCard = cardIds.has(tx.accountId)
      if (tx.category === 'Transfer') {
        if (tx.type === 'income' && onCard) cardBills += tx.amount
        continue
      }
      if (onCard) { if (tx.type === 'expense') skippedCardSpend += tx.amount; continue }
      if (tx.type === 'income') income += tx.amount
      else spent += tx.amount
    }
    const totalOut = spent + cardBills
    const net = income - totalOut
    return { income, spent: totalOut, cardBills, skippedCardSpend, net, pct: income > 0 ? Math.round((net / income) * 100) : 0, hasCards: cardIds.size > 0 }
  }, [safeAllTransactions, safeAccounts, heroPeriod])
  const heroLabel = heroPeriod === 'all' ? 'overall' : HERO_PERIODS.find(p => p.value === heroPeriod)!.label.toLowerCase()

  return (
    <div className="flex flex-col pb-6 bg-background">
      {/* === REFERENCE HOME: greeting → balance → AI insights → quick actions → recent === */}
      <div className="px-5 pt-4 space-y-6">
        {/* Greeting */}
        <header className="flex items-center justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <ProfileAvatar name={displayName} avatar={avatar} size={40} onClick={() => onNavigateToTab('more')} />
            <div className="min-w-0">
              <p className="text-[11.5px] leading-tight text-muted-foreground">Welcome back,</p>
              <p className="truncate text-[15px] font-semibold leading-tight text-foreground">{displayName}</p>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => { try { sessionStorage.setItem('pennyflow:open-ledger-search', '1') } catch {} onNavigateToTab('ledger') }}
            aria-label="Search transactions"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card shadow-card active:scale-95"
          >
            <Search className="h-[18px] w-[18px] text-foreground" strokeWidth={2} />
          </button>
          <button
            type="button"
            onClick={() => onNavigateToTab('notifications')}
            aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
            className="relative flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card shadow-card"
          >
            <Bell className="h-[18px] w-[18px] text-foreground" strokeWidth={2} />
            {unreadCount > 0 && <span className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full bg-primary ring-2 ring-card" />}
          </button>
          </div>
        </header>

        {/* Purple hero card — same horizontal margins as report card */}
        <div className="hero-gradient relative z-20 p-6 rounded-[1.75rem] text-white">
          <div className="flex h-8 items-center justify-between gap-2 mb-3">
            <div className="flex min-w-0 items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 flex-shrink-0 text-white/75" strokeWidth={2} />
              <span className="truncate text-[13px] font-medium text-white/75">Balance after Spend</span>
            </div>
            <div className="flex flex-shrink-0 items-center gap-2">
            <div className="-translate-x-[7px]"><PeriodDropdown value={heroPeriod} onChange={setHeroPeriod} /></div>
            <button
              onClick={() => onNavigateToTab('settings')}
              className="flex h-8 w-8 items-center justify-center rounded-full ring-1 ring-white/30 backdrop-blur-md"
              style={{ background: 'linear-gradient(180deg, rgba(255,255,255,0.26) 0%, rgba(255,255,255,0.12) 100%)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.4), 0 4px 12px -4px rgba(20,10,60,0.45)' }}
              aria-label="Settings"
            >
              <Settings className="h-3.5 w-3.5 text-white" />
            </button>
            </div>
          </div>

          {/* Balance after expenses (income this month − expenses this month) */}
          {(() => {
            const full = formatCurrency(heroStats.net)
            const dot = full.lastIndexOf('.')
            const main = dot > -1 ? full.slice(0, dot) : full
            const dec = dot > -1 ? full.slice(dot) : ''
            return (
              <motion.h1
                key={heroPeriod}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25 }}
                className={cn(
                  // -ml offsets the rupee glyph's built-in left bearing so it lines up with the text above
                  '-ml-[0.05em] whitespace-nowrap text-left leading-none font-bold tracking-tight tabular-nums',
                  full.length <= 12 ? 'text-[42px]' : full.length <= 15 ? 'text-[36px]' : full.length <= 18 ? 'text-[30px]' : 'text-[26px]'
                )}
              >
                {main}<span className="text-[0.62em] text-white/60 font-semibold">{dec}</span>
              </motion.h1>
            )
          })()}

          {/* Trend line */}
          <p className={cn("text-left text-[12px] font-medium mt-3", heroStats.net >= 0 ? "text-emerald-300" : "text-rose-300")}>
            {heroStats.net >= 0 ? '+' : ''}{heroStats.pct}% · {heroStats.net >= 0 ? `You crushed it ${heroLabel}. Keep going!` : `Spending outpaced income ${heroLabel}.`}
          </p>
          {heroStats.hasCards && (heroStats.cardBills > 0 || heroStats.skippedCardSpend > 0) && (
            <p className="mt-1 text-[11px] leading-snug text-white/65">
              {heroStats.cardBills > 0 ? `Includes ${formatCurrency(heroStats.cardBills)} paid on card bills. ` : ''}
              Card purchases count here once you pay the bill.
            </p>
          )}

          {/* Income this month */}
          <div className="mt-4 flex h-11 items-center justify-between gap-3 rounded-full bg-gradient-to-r from-white/[0.16] to-white/[0.06] pl-1.5 pr-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] ring-1 ring-white/15 backdrop-blur-md">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-emerald-300/25 ring-1 ring-emerald-200/30">
                <CurrencyIcon className="h-4 w-4 text-emerald-300" strokeWidth={2.4} />
              </span>
              <span className="truncate text-[12.5px] font-medium tracking-wide text-white/70">Income</span>
            </div>
            <span className="flex-shrink-0 whitespace-nowrap text-[15px] font-bold tabular-nums text-white">{formatCurrency(heroStats.income)}</span>
          </div>
          {/* Add / Transfer — open Quick Add on the matching tab */}
          <div className="mt-2.5 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => (onQuickAdd ? onQuickAdd('transfer') : onNavigateToTab('wallet'))}
              className="flex h-10 items-center justify-center gap-1.5 rounded-full bg-white text-[13px] font-semibold text-[#5b3df5] shadow-[0_6px_16px_-6px_rgba(20,10,80,0.55)] transition-transform active:scale-[0.97]"
            >
              <ArrowLeftRight className="h-4 w-4" strokeWidth={2.2} />
              Transfer
            </button>
            <button
              type="button"
              onClick={() => (onQuickAdd ? onQuickAdd('income') : onNavigateToTab('wallet'))}
              className="flex h-10 items-center justify-center gap-1.5 rounded-full bg-white/[0.14] text-[13px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] ring-1 ring-white/20 backdrop-blur-md transition-transform active:scale-[0.97]"
            >
              <Plus className="h-4 w-4" strokeWidth={2.4} />
              Add Funds
            </button>
          </div>

        </div>

        {/* Credit cards: spending counts now, the bank pays later */}
        {(() => {
          const cards = safeAccounts.filter(isCard)
          if (!cards.length) return null
          const cardIds = new Set(cards.map(c => c.id))
          const now = new Date()
          const prefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
          const onCards = safeAllTransactions
            .filter(t => t.type === 'expense' && t.category !== 'Transfer' && cardIds.has(t.accountId) && t.date.startsWith(prefix))
            .reduce((sum, t) => sum + t.amount, 0)
          const dues = totalCardDues(safeAccounts)
          const share = monthActualSpent > 0 ? Math.round((onCards / monthActualSpent) * 100) : 0
          return (
            <button
              type="button"
              onClick={() => onNavigateToTab('wallet')}
              className="-mt-2 flex w-full items-center gap-3 rounded-[20px] border border-amber-500/25 bg-amber-500/[0.07] px-4 py-3 text-left"
            >
              <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-[14px] bg-amber-500/15">
                <CreditCard className="h-[18px] w-[18px] text-amber-600" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="text-[13px] font-semibold text-foreground">Card dues</span>
                  <span className={cn('whitespace-nowrap text-[14px] font-bold tabular-nums', dues > 0 ? 'text-negative' : 'text-foreground')}>{formatCurrency(dues)}</span>
                </span>
                <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">
                  {onCards > 0
                    ? `${formatCurrency(onCards)} spent on cards this month (${share}% of spending). It's added to your balance above when you pay the bill.`
                    : 'Card purchases build up here. When you pay the bill, that payment counts as an expense above.'}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
            </button>
          )
        })()}

        {/* AI Insights */}
        <section aria-label="AI insights">
          <SectionHeader
            title="AI Insights"
            action={insightReport.insights.length ? `View all ${insightReport.insights.length}` : undefined}
            onAction={() => onNavigateToTab('insights')}
          />
          {smartInsights.length === 0 ? (
            <div className="flex items-start gap-3 rounded-[20px] border border-border bg-card p-4 shadow-card">
              <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-[#8b5cf6]/10">
                <Sparkles className="h-4 w-4 text-[#8b5cf6]" />
              </div>
              <div className="min-w-0">
                <p className="text-[13.5px] font-semibold text-foreground">No insights yet</p>
                <p className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">Log a few transactions and tips about your spending will appear here.</p>
              </div>
            </div>
          ) : (
            <InsightDeck insights={smartInsights} />
          )}
        </section>

        {/* Quick Actions */}
        <QuickActions onQuickAdd={onQuickAdd} onNavigateToTab={onNavigateToTab} />

        {/* Report card — overlaps hero, same horizontal grid */}
        <div className="card-surface relative z-10 overflow-hidden p-5">
        <div aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-primary/15 blur-3xl" />
        <div className="relative flex items-start justify-between mb-4">
          <div>
            <h3 className="text-[16px] font-bold text-foreground">Report this month</h3>
            <p className="text-[11.5px] text-muted-foreground">{new Date().toLocaleString('en-IN', { month: 'long', year: 'numeric' })}</p>
          </div>
          <button onClick={() => onNavigateToTab('analytics')} className="flex items-center gap-0.5 rounded-full bg-primary/10 px-3 py-1.5 text-[11.5px] font-semibold text-primary">
            Details <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
        {/* Spent / Income tiles */}
        <div className="grid grid-cols-2 gap-3 mb-4">
          <div className="min-w-0 rounded-2xl bg-gradient-to-br from-emerald-500/[0.16] to-emerald-500/[0.04] p-3.5 border border-emerald-500/20">
            <div className="mb-2 flex items-center gap-1.5">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500/15"><ArrowUpRight className="h-3.5 w-3.5 text-emerald-500" /></span>
              <span className="text-[11.5px] font-medium text-muted-foreground">Income</span>
            </div>
            <Amount value={monthIncomeTotal} size="md" className="font-bold text-foreground" />
          </div>
          <div className="min-w-0 rounded-2xl bg-gradient-to-br from-rose-500/[0.16] to-rose-500/[0.04] p-3.5 border border-rose-500/20">
            <div className="mb-2 flex items-center gap-1.5">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-rose-500/15"><ArrowDownRight className="h-3.5 w-3.5 text-rose-500" /></span>
              <span className="text-[11.5px] font-medium text-muted-foreground">Spent</span>
            </div>
            <Amount value={monthActualSpent} size="md" className="font-bold text-foreground" />
          </div>
        </div>
        <MonthSpendChart transactions={safeAllTransactions} />
        {/* Net worth — total net value across accounts, investments & lending */}
        <button
          onClick={() => onNavigateToTab('assets')}
          className="mt-3 flex w-full items-center justify-between gap-3 rounded-2xl bg-gradient-to-r from-primary/[0.16] to-primary/[0.05] p-3.5 text-left border border-primary/20 transition-colors hover:from-primary/[0.2]"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-primary/15">
              <Wallet className="h-4 w-4 text-primary" />
            </div>
            <div className="min-w-0">
              <p className="text-[12px] font-semibold text-foreground leading-tight">Net worth</p>
              <p className="text-[10.5px] text-muted-foreground leading-tight">Tap to see total assets</p>
            </div>
          </div>
          <Amount value={netWorth} size="md" signed className="font-bold text-foreground" />
        </button>
        {/* Monthly budget — tap to open Budgets */}
        {monthlyBudgetData.hasBudget && (
          <BudgetPulse
            spent={monthlyBudgetData.monthlySpent}
            limit={monthlyBudgetData.totalBudgetLimit}
            onClick={() => onNavigateToTab('budgets')}
          />
        )}
      </div>{/* end report card */}
        {/* Recent Transactions */}
        <section aria-label="Recent transactions" className="-mt-2">
          <SectionHeader title="Recent Transactions" />
          {safeTransactions.length > 0 ? (
            <div className="overflow-hidden rounded-[24px] border border-border bg-card shadow-card">
              <div className="pt-1 [&>*+*]:relative [&>*+*]:before:absolute [&>*+*]:before:left-[76px] [&>*+*]:before:right-4 [&>*+*]:before:top-0 [&>*+*]:before:h-px [&>*+*]:before:bg-border/70">
                {[...safeTransactions]
                  .sort((x, y) => (y.date + (y.time || '')).localeCompare(x.date + (x.time || '')))
                  .slice(0, 3)
                  .map(tx => {
                    const label = getCategoryConfig(tx.category).label
                    const title = tx.description || tx.category
                    const when = [formatTxDay(tx.date), formatTxTime(tx.time)].filter(Boolean).join(' · ')
                    const sub = when
                    return (
                      <TransactionRow
                        key={tx.id}
                        tx={tx}
                        subtitle={sub}
                        meta={title.toLowerCase() === label.toLowerCase() ? safeAccounts.find(a => a.id === tx.accountId)?.name : label}
                        onClick={() => onNavigateToTab('ledger')}
                        spacious
                      />
                    )
                  })}
              </div>

              <div className="p-3 pt-2">
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.98 }}
                  onClick={() => onNavigateToTab('ledger')}
                  className="flex w-full items-center gap-3 rounded-[18px] bg-gradient-to-r from-primary/10 to-[#8b5cf6]/10 px-4 py-3 text-left border border-primary/20 transition-colors hover:from-primary/15 hover:to-[#8b5cf6]/15"
                >
                  <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-fab">
                    <CurrencyReceiptIcon className="h-4 w-4" strokeWidth={2.2} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13.5px] font-semibold text-foreground">See all transactions</span>
                    <span className="block truncate text-[11.5px] text-muted-foreground">
                      {safeAllTransactions.length > 3
                        ? `${safeAllTransactions.length - 3} more in your history`
                        : 'Search, filter and edit your history'}
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 flex-shrink-0 text-primary" strokeWidth={2.4} />
                </motion.button>
              </div>
            </div>
          ) : (
            <div className="rounded-[20px] border border-border bg-card px-4 py-8 text-center shadow-card">
              <p className="text-[13px] font-medium text-foreground">No transactions yet</p>
              <button type="button" onClick={() => onQuickAdd?.('expense')} className="mt-1 text-[12px] font-medium text-primary">
                Add your first transaction
              </button>
            </div>
          )}
        </section>
      </div>{/* end hero + report composition */}

      {/* Remaining content — same px-5 margin */}
      <div className="px-5 pt-4 space-y-4">
        <SyncCard compact />

      {/* Insight cards header + customize panel */}
      <div className="flex items-center justify-between pt-2">
        <div>
          <h2 className="text-[17px] font-semibold tracking-tight text-foreground">Your Insights</h2>
          <p className="text-[11.5px] text-muted-foreground">
            {DASH_CARD_META.filter(c => !hiddenCards.includes(c.id)).length} of {DASH_CARD_META.length} cards shown
          </p>
        </div>
        <div className="flex items-center gap-2">
        <motion.button
          type="button"
          onClick={() => setInsightsOpen(o => !o)}
          whileTap={{ scale: 0.9 }}
          aria-expanded={insightsOpen}
          aria-label={insightsOpen ? 'Hide insight cards' : 'Show insight cards'}
          className="relative flex h-9 w-9 items-center justify-center rounded-full border border-primary/40 bg-primary/[0.07] text-primary"
          animate={insightsOpen ? { scale: 1, boxShadow: '0 0 0 0 rgba(109,94,252,0)' } : { scale: [1, 1.08, 1], boxShadow: ['0 0 0 0 rgba(109,94,252,0.35)', '0 0 0 9px rgba(109,94,252,0)', '0 0 0 0 rgba(109,94,252,0)'] }}
          transition={insightsOpen ? { duration: 0.2 } : { duration: 2.4, ease: 'easeInOut', repeat: Infinity }}
        >
          <motion.span
            animate={insightsOpen ? { rotate: 180, y: 0 } : { rotate: 0, y: [0, 2.5, 0] }}
            transition={insightsOpen ? { type: 'spring', stiffness: 300, damping: 20 } : { duration: 2.4, ease: 'easeInOut', repeat: Infinity }}
            className="flex"
          >
            <ChevronDown className="h-[18px] w-[18px]" strokeWidth={2.4} />
          </motion.span>
        </motion.button>
        <motion.button
          type="button"
          onClick={() => { if (!showDashSettings) setInsightsOpen(true); setShowDashSettings(!showDashSettings) }}
          whileTap={{ scale: 0.95 }}
          aria-expanded={showDashSettings}
          className={cn(
            'relative flex h-9 items-center gap-1.5 overflow-hidden rounded-full px-3.5 text-[12.5px] font-semibold transition-colors',
            showDashSettings
              ? 'bg-primary text-primary-foreground shadow-fab'
              : 'bg-primary/10 text-primary ring-1 ring-primary/20 hover:bg-primary/15'
          )}
        >
          {!showDashSettings && (
            <motion.span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 bg-gradient-to-r from-transparent via-white/60 to-transparent"
              animate={{ x: ['0%', '400%'] }}
              transition={{ duration: 2.4, repeat: Infinity, repeatDelay: 3.5, ease: 'easeInOut' }}
            />
          )}
          {showDashSettings ? <Check className="h-3.5 w-3.5" strokeWidth={2.6} /> : <Sparkles className="h-3.5 w-3.5" strokeWidth={2.2} />}
          <span className="relative">{showDashSettings ? 'Done' : 'Customize'}</span>
        </motion.button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {showDashSettings && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.25, ease: [0.32, 0.72, 0, 1] }}
            className="overflow-hidden"
          >
            <div className="overflow-hidden rounded-[22px] border border-border bg-card shadow-card">
              <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold text-foreground">Choose your Home cards</p>
                  <p className="text-[11.5px] text-muted-foreground">Switch cards on or off. Drag the handle to reorder.</p>
                </div>
                <button
                  type="button"
                  onClick={resetDashLayout}
                  className="flex min-h-[36px] flex-shrink-0 items-center rounded-full bg-secondary px-3 text-[11.5px] font-semibold text-muted-foreground hover:text-foreground"
                >
                  Reset
                </button>
              </div>

              <div className="divide-y divide-border">
                <Reorder.Group
                  axis="y"
                  values={panelOrder}
                  onReorder={(next: DashCardId[]) => handleDashReorder([...next, ...dashOrder.filter(id => !next.includes(id))])}
                  className="divide-y divide-border"
                >
                  {panelOrder.map(id => {
                    const card = DASH_CARD_META.find(c => c.id === id)!
                    return (
                      <CustomizeCardRow
                        key={id}
                        card={card}
                        on={!hiddenCards.includes(id)}
                        onToggle={() => toggleCardVisibility(id)}
                      />
                    )
                  })}
                </Reorder.Group>

                <button
                  type="button"
                  role="switch"
                  aria-checked={compactMode}
                  onClick={toggleCompactMode}
                  className="flex min-h-[60px] w-full items-center gap-3 bg-secondary/30 px-4 py-2.5 text-left"
                >
                  <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-[12px] bg-foreground/5">
                    <Zap className="h-[18px] w-[18px] text-foreground/70" strokeWidth={2.1} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-semibold text-foreground">Compact mode</span>
                    <span className="block truncate text-[11.5px] text-muted-foreground">Tighter spacing between cards</span>
                  </span>
                  <span className={cn('relative block h-6 w-11 flex-shrink-0 rounded-full transition-colors', compactMode ? 'bg-primary' : 'bg-muted-foreground/30')}>
                    <motion.span
                      className="absolute left-0 top-0.5 block h-5 w-5 rounded-full bg-white shadow-sm"
                      animate={{ x: compactMode ? 22 : 2 }}
                      transition={{ type: 'spring', stiffness: 500, damping: 30 }}
                    />
                  </span>
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Folded stack hint */}
      <AnimatePresence initial={false}>
        {!insightsOpen && visibleDashOrder.length > 0 && (
          <motion.button
            type="button"
            onClick={() => setInsightsOpen(true)}
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.12 } }}
            aria-label="Show insight cards"
            className="relative mt-1 block h-[46px] w-full"
          >
            <span className="absolute inset-x-9 top-0 h-8 rounded-2xl border border-border/50 bg-card/40" />
            <span className="absolute inset-x-5 top-1.5 h-8 rounded-2xl border border-border/60 bg-card/70" />
            <span className="absolute inset-x-0 top-3 flex h-8 items-center justify-center rounded-2xl border border-border bg-card text-[11.5px] font-semibold text-muted-foreground shadow-card">
              {DASH_CARD_META.filter(c => !hiddenCards.includes(c.id)).length} insight cards · tap to reveal
            </span>
          </motion.button>
        )}
      </AnimatePresence>
      <AnimatePresence initial={false}>
      {insightsOpen && (
      <motion.div
        key="insight-stack"
        initial={{ height: 0 }}
        animate={{ height: 'auto', transition: { duration: 0.35, ease: [0.32, 0.72, 0, 1] } }}
        exit={{ height: 0, transition: { duration: 0.3, delay: 0.1 + visibleDashOrder.length * 0.05, ease: [0.32, 0.72, 0, 1] } }}
        className="-mx-1 overflow-hidden px-1"
      >
      <InsightStackContext.Provider value={visibleDashOrder}>
      <div className={cn("space-y-4 pb-1", compactMode && "space-y-2")}>
        {visibleDashOrder.map((cardId) => {
          switch (cardId) {
            case 'spending':
              return (
                <DashReorderCard key="spending" cardId="spending">
                  <Card>
                    <CardContent className="pt-6">
                      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">Spending Pace</p>
                      <div className="flex items-baseline gap-2 mb-4">
                        <span className="text-2xl font-bold text-foreground">{formatCurrency(Math.round(monthActualSpent / Math.max(1, new Date().getDate())))}</span>
                        <span className="text-xs text-muted-foreground">/day avg</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {[
                          { label: 'Spent', value: monthActualSpent, cls: 'text-foreground' },
                          { label: 'Income', value: monthIncomeTotal, cls: 'text-positive' },
                          { label: monthNet >= 0 ? 'Saved' : 'Overspent', value: Math.abs(monthNet), cls: monthNet >= 0 ? 'text-positive' : 'text-negative' },
                        ].map(t => {
                          const txt = formatCurrency(t.value)
                          const size = txt.length <= 9 ? 'text-[14px]' : txt.length <= 11 ? 'text-[12.5px]' : txt.length <= 13 ? 'text-[11px]' : 'text-[10px]'
                          return (
                            <div key={t.label} className="min-w-0 rounded-xl bg-secondary/50 px-2 py-2.5">
                              <p className="text-[9.5px] font-medium uppercase tracking-wide text-muted-foreground">{t.label}</p>
                              <p className={cn('mt-0.5 whitespace-nowrap font-bold tabular-nums tracking-tight', size, t.cls)} title={txt}>{txt}</p>
                            </div>
                          )
                        })}
                      </div>
                    </CardContent>
                  </Card>
                </DashReorderCard>
              )

            case 'topcat':
              {
                const now = new Date()
                const monthExpenses = safeAllTransactions.filter(tx => {
                  const d = new Date(tx.date)
                  return tx.type === 'expense' && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
                })
                const catMap: Record<string, number> = {}
                monthExpenses.forEach(tx => { catMap[tx.category] = (catMap[tx.category] || 0) + tx.amount })
                const topCats = Object.entries(catMap).sort(([,a], [,b]) => b - a).slice(0, 5)
                const totalExp = monthExpenses.reduce((s, t) => s + t.amount, 0)

                if (topCats.length === 0) return null
                return (
                  <DashReorderCard key="topcat" cardId="topcat">
                    <div className="overflow-hidden rounded-[24px] border border-border bg-card p-5 shadow-card">
                      {(() => {
                        const PALETTE = [
                          ['#7c5cff', '#a78bfa'],
                          ['#0ea5e9', '#38bdf8'],
                          ['#f59e0b', '#fbbf24'],
                          ['#10b981', '#34d399'],
                          ['#ec4899', '#f472b6'],
                        ]
                        return (
                          <>
                            <div className="mb-5 flex items-start justify-between">
                              <div>
                                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Top Categories</p>
                                <p className="mt-1 text-[22px] font-bold leading-none text-foreground">{formatCurrency(totalExp)}</p>
                                <p className="mt-1 text-[11.5px] text-muted-foreground">spent this month</p>
                              </div>
                              <button
                                type="button"
                                onClick={() => onNavigateToTab('analytics')}
                                className="flex items-center gap-1 rounded-full bg-primary/10 px-3 py-1.5 text-[11.5px] font-semibold text-primary"
                              >
                                Details <ArrowRight className="h-3 w-3" strokeWidth={2.5} />
                              </button>
                            </div>

                            <div className="space-y-3.5">
                              {topCats.map(([cat, amt], i) => {
                                const pct = totalExp > 0 ? (amt / totalExp) * 100 : 0
                                const cfg = getCategoryConfig(cat)
                                const [c1, c2] = PALETTE[i]
                                return (
                                  <div key={cat} className="flex items-center gap-3">
                                    <div
                                      className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl text-[20px]"
                                      style={{ backgroundColor: `${c1}1a`, boxShadow: `inset 0 0 0 1px ${c1}33` }}
                                    >
                                      {cfg.emoji}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <div className="mb-1.5 flex items-baseline justify-between gap-2">
                                        <span className="truncate text-[13.5px] font-semibold capitalize text-foreground">{cat}</span>
                                        <span className="flex-shrink-0 text-[13px] font-bold text-foreground">{formatCurrency(amt)}</span>
                                      </div>
                                      <div className="flex items-center gap-2">
                                        <div className="h-2 flex-1 overflow-hidden rounded-full" style={{ backgroundColor: `${c1}14` }}>
                                          <motion.div
                                            className="h-full rounded-full"
                                            style={{ background: `linear-gradient(90deg, ${c1}, ${c2})`, minWidth: 6 }}
                                            initial={{ width: 0 }}
                                            animate={{ width: `${Math.max(pct, 1)}%` }}
                                            transition={{ duration: 0.8, delay: 0.1 + i * 0.08, ease: [0.32, 0.72, 0, 1] }}
                                          />
                                        </div>
                                        <span className="w-9 flex-shrink-0 text-right text-[11px] font-semibold" style={{ color: c1 }}>
                                          {pct < 1 ? '<1' : Math.round(pct)}%
                                        </span>
                                      </div>
                                    </div>
                                  </div>
                                )
                              })}
                            </div>
                          </>
                        )
                      })()}
                    </div>
                  </DashReorderCard>
                )
              }

            case 'health':
              return (
                <DashReorderCard key="health" cardId="health">
                  <HealthCardInteractive
                    financialHealth={financialHealth}
                    onNavigate={onNavigateToTab}
                  />
                </DashReorderCard>
              )

            case 'month':
              return (
                <DashReorderCard key="month" cardId="month">
                  <MonthCardInteractive
                    metrics={metrics}
                    spendingTrend={spendingTrend}
                    transactions={safeAllTransactions}
                    onNavigate={onNavigateToTab}
                  />
                </DashReorderCard>
              )

            case 'bills':
              return (
                <DashReorderCard key="bills" cardId="bills">
                  <Card>
                    <CardContent className="pt-6">
                      <div className="flex items-start justify-between mb-4">
                        <div>
                          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1">Bills</p>
                          <h3 className="text-2xl font-bold text-foreground">{upcomingBills.length > 0 ? formatCurrency(totalBillsThisMonth) : 'No bills'}</h3>
                        </div>
                        <Clock className="w-6 h-6 text-amber-500" />
                      </div>
                      {upcomingBills.length > 0 ? (
                        <div className="space-y-2">
                          {upcomingBills.map((bill, idx) => (
                            <div key={idx} className="flex items-center justify-between p-2.5 rounded-lg bg-secondary/50">
                              <div className="flex-1">
                                <p className="text-xs font-semibold text-foreground">{bill.title}</p>
                                <p className="text-[10px] text-muted-foreground">Due {new Date(bill.dueDate).toLocaleDateString()}</p>
                              </div>
                              <p className="text-sm font-bold text-foreground">{formatCurrency(bill.amount)}</p>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[12px] text-muted-foreground">Add bills to track due dates and never miss a payment.</p>
                      )}
                      <button onClick={() => onNavigateToTab('bills')} className="w-full mt-3 py-2.5 rounded-xl bg-secondary text-foreground text-xs font-semibold hover:bg-secondary/70 transition-colors">
                        {upcomingBills.length > 0 ? 'View All Bills' : 'Add a Bill'} →
                      </button>
                    </CardContent>
                  </Card>
                </DashReorderCard>
              )

            case 'goals':
              return (
                <DashReorderCard key="goals" cardId="goals">
                  <Card>
                    <CardContent className="pt-6">
                      <div className="flex items-start justify-between mb-4">
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1">
                            Savings Goal{safeGoals.length > 1 ? ` · ${safeGoals.length} total` : ''}
                          </p>
                          <h3 className="text-lg font-bold text-foreground truncate">{primaryGoal ? primaryGoal.title : 'No goals set'}</h3>
                        </div>
                        <Target className="w-6 h-6 text-indigo-500 flex-shrink-0" />
                      </div>
                      {primaryGoal ? (
                        <div className="mb-3">
                          <div className="flex justify-between items-center mb-2">
                            <span className="text-xs text-muted-foreground">{formatCurrency(primaryGoal.currentAmount)} of {formatCurrency(primaryGoal.targetAmount)}</span>
                            <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400">{goalProgress}%</span>
                          </div>
                          <div className="w-full h-2 rounded-full bg-secondary overflow-hidden">
                            <div className="h-full bg-indigo-500 transition-all duration-500" style={{ width: `${goalProgress}%` }} />
                          </div>
                          {primaryGoalPacing?.requiredPerMonth ? (
                            <p className="text-[10px] text-muted-foreground mt-2">
                              Save {formatCurrency(primaryGoalPacing.requiredPerMonth)}/mo
                              {primaryGoalPacing.status === 'on_track' ? ' · on track' : primaryGoalPacing.status === 'behind' ? ' · behind pace' : primaryGoalPacing.status === 'at_risk' ? ' · at risk' : ''}
                            </p>
                          ) : primaryGoal.targetDate ? (
                            <p className="text-[10px] text-muted-foreground mt-2">Target: {new Date(primaryGoal.targetDate).toLocaleDateString()}</p>
                          ) : null}
                        </div>
                      ) : (
                        <p className="text-[12px] text-muted-foreground mb-3">Set a savings goal to track your progress toward something meaningful.</p>
                      )}
                      <button onClick={() => onNavigateToTab('goals')} className="w-full py-2.5 rounded-xl bg-secondary text-foreground text-xs font-semibold hover:bg-secondary/70 transition-colors">
                        {primaryGoal ? 'View Goals' : 'Create a Goal'} →
                      </button>
                    </CardContent>
                  </Card>
                </DashReorderCard>
              )

            case 'debt':
              if (safeDebts.length === 0) return null
              return (
                <DashReorderCard key="debt" cardId="debt">
                  <Card>
                    <CardContent className="pt-6">
                      <div className="flex items-start justify-between mb-4">
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1">Debt Payoff</p>
                          <h3 className="text-2xl font-bold text-foreground">{formatCurrency(debtSummary.totalBalance)}</h3>
                          <p className="text-xs text-muted-foreground mt-1">
                            {debtSummary.activeCount} active · {debtSummary.avgInterestRate.toFixed(1)}% avg rate
                          </p>
                        </div>
                        <TrendingDown className="w-6 h-6 text-rose-500 flex-shrink-0" />
                      </div>
                      {debtSummary.totalOriginal > 0 && (
                        <div className="mb-3">
                          <div className="flex justify-between items-center mb-2">
                            <span className="text-xs text-muted-foreground">{formatCurrency(debtSummary.totalPaid)} paid off</span>
                            <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">{Math.round(debtSummary.overallProgress)}%</span>
                          </div>
                          <div className="w-full h-2 rounded-full bg-secondary overflow-hidden">
                            <div className="h-full bg-emerald-500 transition-all duration-500" style={{ width: `${Math.min(100, debtSummary.overallProgress)}%` }} />
                          </div>
                        </div>
                      )}
                      <button onClick={() => onNavigateToTab('debtplanner')} className="w-full py-2.5 rounded-xl bg-secondary text-foreground text-xs font-semibold hover:bg-secondary/70 transition-colors">
                        {debtSummary.activeCount > 0 ? 'View Payoff Plan' : 'Review Debts'} →
                      </button>
                    </CardContent>
                  </Card>
                </DashReorderCard>
              )

            case 'lending':
              return (
                <DashReorderCard key="lending" cardId="lending">
                  <Card>
                    <CardContent className="pt-6">
                      <div className="flex items-start justify-between mb-3">
                        <div>
                          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1">Lending</p>
                          <h3 className="text-2xl font-bold text-foreground">{activeLendingCount > 0 ? `${activeLendingCount} active` : 'None'}</h3>
                          <p className="text-xs text-muted-foreground mt-1">{activeLendingCount > 0 ? 'Track money lent & borrowed' : 'Track IOUs with friends & family'}</p>
                        </div>
                        <Heart className="w-6 h-6 text-pink-500" />
                      </div>
                      <button onClick={() => onNavigateToTab('lending')} className="w-full mt-2 py-2.5 rounded-xl bg-secondary text-foreground text-xs font-semibold hover:bg-secondary/70 transition-colors">
                        {activeLendingCount > 0 ? 'View Details' : 'Add Lending'} →
                      </button>
                    </CardContent>
                  </Card>
                </DashReorderCard>
              )

            case 'recent':
              return null // Recent transactions already shown above in the main feed

            default:
              return null
          }
        })}
      </div>
      </InsightStackContext.Provider>
      </motion.div>
      )}
      </AnimatePresence>

      {/* Empty State - only show if truly nothing exists */}
      {safeTransactions.length === 0 && safeAssets.length === 0 && safeBills.length === 0 && safeGoals.length === 0 && (
        <div className="flex flex-col items-center justify-center p-8 rounded-3xl bg-secondary/30 border border-dashed border-border/60 text-center">
          <AlertCircle className="h-8 w-8 text-muted-foreground/60 mb-3" />
          <p className="text-xs font-semibold text-muted-foreground">Start tracking your finances</p>
          <p className="text-[10px] text-muted-foreground/70 mt-1">Add your first transaction using the + button</p>
        </div>
      )}
      </div>{/* end content wrapper */}
    </div>
  )
}

// === INTERACTIVE CARD COMPONENTS ===

function HealthCardInteractive({ financialHealth, onNavigate }: { financialHealth: FinancialHealthResult; onNavigate: (tab: string) => void }) {
  const scoreColor = FinancialHealthService.getScoreColor(financialHealth.score)
  const scoreLabel = FinancialHealthService.getScoreLabel(financialHealth.score)

  // Top 3 available metrics sorted by effective weight
  const topMetrics = financialHealth.metrics
    .filter(m => m.available)
    .sort((a, b) => b.effectiveWeight - a.effectiveWeight)
    .slice(0, 3)

  return (
    <Card
      className="bg-gradient-to-br from-card via-card to-secondary/30 relative overflow-hidden border border-border cursor-pointer hover:border-primary/20 transition-colors"
      onClick={() => onNavigate('health')}
    >
      <div className="absolute -right-16 -top-16 w-36 h-36 rounded-full opacity-15" style={{ background: `radial-gradient(circle, ${scoreColor}, transparent)` }} />
      <CardContent className="pt-5 pb-4">
        <div className="flex items-start justify-between mb-3">
          <div>
            <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider mb-1.5">Financial Health</p>
            <div className="flex items-baseline gap-1.5">
              <span className="text-3xl font-bold text-foreground">{financialHealth.hasData ? financialHealth.score : '—'}</span>
              <span className="text-xs text-muted-foreground font-medium">/100</span>
            </div>
            <p className="text-[11px] font-semibold mt-1" style={{ color: scoreColor }}>{financialHealth.hasData ? scoreLabel : 'Add data to start'}</p>
          </div>

          {/* Circular progress */}
          <div className="relative w-16 h-16 flex-shrink-0">
            <svg viewBox="0 0 120 120" className="w-full h-full" style={{ transform: 'rotate(-90deg)' }}>
              <circle cx="60" cy="60" r="48" stroke="var(--border)" strokeWidth="8" fill="none" />
              <circle
                cx="60" cy="60" r="48"
                stroke={scoreColor}
                strokeWidth="8"
                fill="none"
                strokeLinecap="round"
                strokeDasharray={`${(financialHealth.score / 100) * 2 * Math.PI * 48} ${2 * Math.PI * 48}`}
                className="transition-all duration-700"
              />
            </svg>
            <div className="absolute inset-0 flex items-center justify-center">
              {financialHealth.trend === 'improving' && <TrendingUp className="w-4 h-4 text-emerald-500" />}
              {financialHealth.trend === 'declining' && <TrendingDown className="w-4 h-4 text-red-500" />}
              {financialHealth.trend === 'stable' && <Zap className="w-4 h-4 text-amber-500" />}
            </div>
          </div>
        </div>

        {/* Mini metrics */}
        {topMetrics.length > 0 && (
          <div className="space-y-2 pt-3 border-t border-border/40">
            {topMetrics.map(m => (
              <div key={m.id} className="flex items-center justify-between">
                <span className="text-[10px] text-muted-foreground font-medium">{m.label}</span>
                <div className="flex items-center gap-2">
                  <div className="w-16 h-1.5 rounded-full bg-secondary/60 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{ width: `${m.score}%`, backgroundColor: FinancialHealthService.getStatusColor(m.status) }}
                    />
                  </div>
                  <span className="text-[10px] font-bold text-foreground w-6 text-right">{m.score}</span>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Recommendation */}
        {financialHealth.topRecommendation && financialHealth.hasData && (
          <div className="mt-3 pt-2.5 border-t border-border/40">
            <p className="text-[10px] text-muted-foreground leading-relaxed">
              <span className="font-semibold text-primary">Tip:</span> {financialHealth.topRecommendation.message}
            </p>
          </div>
        )}

        <p className="text-[9px] text-muted-foreground/60 mt-2.5">Tap for full breakdown →</p>
      </CardContent>
    </Card>
  )
}

function MonthCardInteractive({ metrics, spendingTrend, transactions, onNavigate }: { metrics: ReturnType<typeof HealthScoreService.calculateMetrics>; spendingTrend: ReturnType<typeof HealthScoreService.getMonthlySpendingTrend>; transactions: Transaction[]; onNavigate: (tab: string) => void }) {
  const [expanded, setExpanded] = React.useState(false)

  const dailyAvg = metrics.monthlyExpenses / Math.max(1, new Date().getDate())

  // Top 3 spending categories this month
  const now = new Date()
  const monthTx = transactions.filter((tx) => {
    const d = new Date(tx.date)
    return tx.type === 'expense' && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
  })
  const byCat: Record<string, number> = {}
  monthTx.forEach((tx) => { byCat[tx.category] = (byCat[tx.category] || 0) + tx.amount })
  const topCategories = Object.entries(byCat).sort(([,a], [,b]) => (b as number) - (a as number)).slice(0, 3)

  return (
    <Card className="bg-gradient-to-br from-card to-secondary/20 cursor-pointer" onClick={() => setExpanded(!expanded)}>
      <CardContent className="pt-6">
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-4">This Month</p>
        <div className="space-y-3">
          <div className="flex justify-between items-center">
            <span className="text-sm text-muted-foreground">Income</span>
            <span className="text-sm font-bold text-emerald-500">+{formatCurrency(metrics.monthlyIncome)}</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-sm text-muted-foreground">Spending</span>
            <span className={cn("text-sm font-bold", metrics.monthlyExpenses > metrics.monthlyIncome * 0.8 ? 'text-red-500' : 'text-foreground')}>
              -{formatCurrency(metrics.monthlyExpenses)}
            </span>
          </div>
          <div className="pt-2 border-t border-border/50 flex justify-between items-center">
            <span className="text-sm font-semibold">Savings</span>
            <span className={cn("text-lg font-bold", (metrics.monthlyIncome - metrics.monthlyExpenses) > 0 ? 'text-emerald-500' : 'text-red-500')}>
              {(metrics.monthlyIncome - metrics.monthlyExpenses) > 0 ? '+' : ''}{formatCurrency(metrics.monthlyIncome - metrics.monthlyExpenses)}
            </span>
          </div>

          {spendingTrend.previous > 0 && (
            <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
              {spendingTrend.changePercent > 0 ? '📈' : '📉'}
              <span>{Math.abs(Math.round(spendingTrend.changePercent))}% {spendingTrend.changePercent > 0 ? 'more' : 'less'} than last month</span>
            </div>
          )}
        </div>

        {/* Expandable detail */}
        <AnimatePresence>
          {expanded && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
              <div className="mt-4 pt-4 border-t border-border/30 space-y-3">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-muted-foreground">Daily average</span>
                  <span className="font-bold text-foreground">{formatCurrency(Math.round(dailyAvg))}/day</span>
                </div>
                {topCategories.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[9px] font-bold text-muted-foreground uppercase">Top Spending</p>
                    {topCategories.map(([cat, amt]) => (
                      <div key={cat} className="flex justify-between items-center text-xs">
                        <span className="text-muted-foreground">{getCategoryConfig(cat).emoji} {cat}</span>
                        <span className="font-bold text-foreground">{formatCurrency(amt as number)}</span>
                      </div>
                    ))}
                  </div>
                )}
                <button
                  onClick={(e) => { e.stopPropagation(); onNavigate('analytics') }}
                  className="w-full py-2 rounded-xl bg-primary/10 text-primary text-[10px] font-bold hover:bg-primary/20 transition-colors"
                >
                  View Full Breakdown →
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {!expanded && <p className="text-[10px] text-muted-foreground mt-3">Tap for details</p>}
      </CardContent>
    </Card>
  )
}

function CashCardInteractive({ availableCash, liquidAssets, monthlyExpenses, monthlyRecurring, cashStatus, accounts, onNavigate }: {
  availableCash: number; liquidAssets: number; monthlyExpenses: number; monthlyRecurring: number; cashStatus: string; accounts: Account[]; onNavigate: (tab: string) => void
}) {
  const [expanded, setExpanded] = React.useState(false)

  const runwayDays = monthlyExpenses > 0 ? Math.round((liquidAssets / monthlyExpenses) * 30) : 999
  const cashAccounts = accounts.filter(a => a.type === 'cash' || a.type === 'bank')

  return (
    <Card className={cn(
      "relative overflow-hidden cursor-pointer",
      cashStatus === 'healthy' ? 'bg-gradient-to-br from-emerald-950/20 to-emerald-900/10 border-emerald-500/30' :
      cashStatus === 'warning' ? 'bg-gradient-to-br from-amber-950/20 to-amber-900/10 border-amber-500/30' :
      'bg-gradient-to-br from-red-950/20 to-red-900/10 border-red-500/30'
    )} onClick={() => setExpanded(!expanded)}>
      <CardContent className="pt-6">
        <div className="flex items-start justify-between mb-3">
          <div>
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1">Available Cash</p>
            <h3 className="text-2xl font-bold text-foreground">{formatCurrency(availableCash)}</h3>
            <p className={cn(
              "text-xs font-medium mt-1",
              cashStatus === 'healthy' ? 'text-emerald-600 dark:text-emerald-400' :
              cashStatus === 'warning' ? 'text-amber-600 dark:text-amber-400' :
              'text-red-600 dark:text-red-400'
            )}>
              {runwayDays > 90 ? `✓ ${Math.round(runwayDays / 30)} months runway` :
               runwayDays > 30 ? `⚡ ${runwayDays} days of expenses covered` :
               `🚨 Only ${runwayDays} days of runway`}
            </p>
          </div>
          <CurrencyIcon className={cn(
            "w-7 h-7",
            cashStatus === 'healthy' ? 'text-emerald-500' :
            cashStatus === 'warning' ? 'text-amber-500' : 'text-red-500'
          )} />
        </div>

        {/* Expandable account breakdown */}
        <AnimatePresence>
          {expanded && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
              <div className="mt-3 pt-3 border-t border-border/30 space-y-2">
                {cashAccounts.length > 0 ? cashAccounts.map(acc => (
                  <div key={acc.id} className="flex justify-between items-center text-xs">
                    <span className="text-muted-foreground">{acc.icon || '🏦'} {acc.name}</span>
                    <span className="font-bold text-foreground">{formatCurrency(acc.balance)}</span>
                  </div>
                )) : (
                  <p className="text-[10px] text-muted-foreground">No accounts added yet</p>
                )}
                <div className="pt-2 border-t border-border/30 space-y-1.5">
                  <div className="flex justify-between text-[10px]">
                    <span className="text-muted-foreground">Monthly Bills</span>
                    <span className="font-semibold">{formatCurrency(monthlyRecurring)}</span>
                  </div>
                  <div className="flex justify-between text-[10px]">
                    <span className="text-muted-foreground">Avg Monthly Spend</span>
                    <span className="font-semibold">{formatCurrency(monthlyExpenses)}</span>
                  </div>
                </div>
                <button
                  onClick={(e) => { e.stopPropagation(); onNavigate('wallet') }}
                  className="w-full py-2 rounded-xl bg-primary/10 text-primary text-[10px] font-bold hover:bg-primary/20 transition-colors"
                >
                  Manage Accounts →
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {!expanded && <p className="text-[10px] text-muted-foreground mt-2">Tap to see accounts</p>}
      </CardContent>
    </Card>
  )
}

// Cards are reordered from the Customize panel, not by dragging on Home.
const InsightStackContext = React.createContext<DashCardId[]>([])

/** Each insight card drops out of the folded stack one after another, and folds back in reverse. */
function DashReorderCard({ cardId, children }: { cardId: DashCardId; children: React.ReactNode }) {
  const order = React.useContext(InsightStackContext)
  const i = Math.max(0, order.indexOf(cardId))
  const n = order.length
  return (
    <motion.div
      style={{ transformOrigin: '50% 0%', transformPerspective: 900 }}
      initial={{ opacity: 0, y: -56, scale: 0.92, rotateX: -16 }}
      animate={{ opacity: 1, y: 0, scale: 1, rotateX: 0, transition: { type: 'spring', stiffness: 240, damping: 22, delay: 0.08 + i * 0.1 } }}
      exit={{ opacity: 0, y: -44, scale: 0.94, rotateX: -10, transition: { duration: 0.22, delay: (n - 1 - i) * 0.05, ease: 'easeIn' } }}
    >
      {children}
    </motion.div>
  )
}

/** One draggable row in the Customize panel: grip handle -> icon -> name -> switch. */
function CustomizeCardRow({
  card,
  on,
  onToggle,
}: {
  card: (typeof DASH_CARD_META)[number]
  on: boolean
  onToggle: () => void
}) {
  const controls = useDragControls()
  const [dragging, setDragging] = React.useState(false)
  return (
    <Reorder.Item
      value={card.id}
      dragListener={false}
      dragControls={controls}
      onDragStart={() => {
        setDragging(true)
        if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(15)
      }}
      onDragEnd={() => setDragging(false)}
      whileDrag={{ scale: 1.02, boxShadow: '0 12px 28px rgba(76,63,214,0.18)', zIndex: 10 }}
      transition={{ type: 'spring', damping: 28, stiffness: 340 }}
      className={cn('relative flex min-h-[60px] items-center gap-3 bg-card py-2.5 pl-1.5 pr-4', dragging && 'rounded-2xl')}
    >
      <button
        type="button"
        aria-label={`Drag to move ${card.label}`}
        onPointerDown={(e) => { e.preventDefault(); controls.start(e) }}
        className="flex h-11 w-8 flex-shrink-0 cursor-grab touch-none items-center justify-center rounded-lg text-muted-foreground/70 hover:bg-secondary hover:text-foreground active:cursor-grabbing"
      >
        <GripVertical className="h-[18px] w-[18px]" strokeWidth={2} />
      </button>
      <span
        className={cn('flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-[12px] transition-opacity', !on && 'opacity-40')}
        style={{ backgroundColor: `${card.color}1f` }}
      >
        <card.icon className="h-[18px] w-[18px]" style={{ color: card.color }} strokeWidth={2.1} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block text-[14px] font-semibold', on ? 'text-foreground' : 'text-muted-foreground')}>{card.label}</span>
        <span className="block truncate text-[11.5px] text-muted-foreground">{card.desc}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={`Show ${card.label} on Home`}
        onClick={onToggle}
        className="flex h-11 flex-shrink-0 items-center"
      >
        <span className={cn('relative block h-6 w-11 rounded-full transition-colors', on ? 'bg-primary' : 'bg-muted-foreground/30')}>
          <motion.span
            className="absolute left-0 top-0.5 block h-5 w-5 rounded-full bg-white shadow-sm"
            animate={{ x: on ? 22 : 2 }}
            transition={{ type: 'spring', stiffness: 500, damping: 30 }}
          />
        </span>
      </button>
    </Reorder.Item>
  )
}
