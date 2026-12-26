'use client'

import { HeroStars } from '@/components/ui/hero-stars'
import React, { useEffect, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Clock, Wallet, Tag, RefreshCw, Crown, ChevronRight,
  Settings as SettingsIcon, PieChart,
  HelpCircle, Bell, ShieldCheck, Sparkles, Target, Search, DatabaseBackup,
  Users, CreditCard, Link2, Camera, TrendingUp, Landmark, Upload, HeartHandshake, TrendingDown,
  Megaphone, MessageSquare, Mail, Star, Info, LogOut, CalendarDays, SlidersHorizontal, Rows3,
  CalendarClock,
} from 'lucide-react'
import { cn, getCurrencySymbol } from '@/lib/utils'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getProfile, saveProfile } from '@/db/schema'
import { useAuth } from '@/providers/AuthProvider'
import { isOperatorEmail } from '@/lib/admin-config'
import type { TabType } from '@/components/layout/bottom-nav'
import { getLastBackup, type LastBackupInfo } from '@/services/DataExportService'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/components/ui/toast-notification'
import { X, Trash2, Camera as CameraIcon, Check } from 'lucide-react'
import { PlanLock } from '@/components/billing/feature-gate'
import type { FeatureKey } from '@/lib/billing/types'
import { useSubscription } from '@/providers/SubscriptionProvider'
import { NetWorthService } from '@/services/NetWorthService'
import { FinancialHealthService } from '@/services/FinancialHealthService'
import { BudgetManagementService } from '@/services/BudgetManagementService'
import { getAppConfig } from '@/lib/app-config'
import { haptic } from '@/lib/haptics'
import { RateAppSheet, openFeedbackForm } from '@/components/modules/rate-app-sheet'
import { CurrencyReceiptIcon } from '@/components/ui/currency-icon'
import {
  buildRows, summarize, periodContaining, todayISO, inRange, compactAmount,
} from '@/components/modules/ledger/ledger-utils'

// Shareable app details used by "Invite a friend" and "Rate app".
const APP_NAME = 'PennyFlow'
const APP_URL = typeof window !== 'undefined' ? window.location.origin : 'https://pennyflow.app'
const INVITE_MESSAGE = `Check out ${APP_NAME} — a private, offline-first personal finance tracker. ${APP_URL}`

interface MorePageProps {
  onNavigateToTab: (tab: TabType) => void
  /** Opens the backup bottom sheet (owned by the app shell so it overlays the full frame). */
  onBackupClick: () => void
  /** Bumped by the shell after a backup completes so the card refreshes its timestamp. */
  backupVersion?: number
}

interface GridItem {
  /** Unique key; also the MANAGE_STYLE / live-hint key. */
  id: string
  label: string
  /** Static fallback shown until (or when) there is no live figure. */
  hint: string
  icon: React.ElementType
  feature?: FeatureKey
  /** Opens this tab... */
  tab?: TabType
  /** ...optionally on a given Transactions view, or runs a custom action. */
  ledgerView?: 'daily' | 'calendar'
  action?: 'search' | 'backup'
}

// Money — everyday tools.
const MONEY_GRID: GridItem[] = [
  { id: 'ledger', label: 'Transactions', hint: 'All activity', icon: Clock, tab: 'ledger' },
  { id: 'plannedpayments', label: 'Planned Payments', hint: 'Future income & expenses', icon: CalendarClock, tab: 'plannedpayments' },
  { id: 'budgets', label: 'Budgets', hint: 'Spending limits', icon: Wallet, tab: 'budgets' },
  { id: 'categories', label: 'Categories', hint: 'Organise spends', icon: Tag, tab: 'categories' },
  { id: 'rules', label: 'Rules', hint: 'Auto-categorise', icon: Sparkles, tab: 'rules', feature: 'automation_rules' },
  { id: 'bills', label: 'Bills', hint: 'Due dates', icon: CurrencyReceiptIcon, tab: 'bills' },
  { id: 'subscriptions', label: 'Subscriptions', hint: 'Recurring bills', icon: RefreshCw, tab: 'subscriptions' },
  { id: 'goals', label: 'Goals', hint: 'Save for more', icon: Target, tab: 'goals' },
  { id: 'debtplanner', label: 'Loans & Dues', hint: 'Loans, card bills & payoff plan', icon: TrendingDown, tab: 'debtplanner' },
]

// Views & insights — different ways to look at the same data.
const VIEW_GRID: GridItem[] = [
  { id: 'statistics', label: 'Statistics', hint: '', icon: PieChart, tab: 'statistics', feature: 'advanced_analytics' },
  { id: 'insights', label: 'AI Insights', hint: '', icon: Sparkles, tab: 'insights', feature: 'advanced_insights' },
  { id: 'dayview', label: 'Day', hint: '', icon: Rows3, tab: 'ledger', ledgerView: 'daily' },
  { id: 'calendarview', label: 'Calendar', hint: '', icon: CalendarDays, tab: 'ledger', ledgerView: 'calendar' },
  { id: 'customview', label: 'Custom', hint: '', icon: SlidersHorizontal, tab: 'customview' },
  { id: 'search', label: 'Search', hint: '', icon: Search, action: 'search' },
]

// Manage — accounts, wealth and sharing.
const MANAGE_GRID: GridItem[] = [
  { id: 'accounts', label: 'Accounts', hint: 'Banks & cash', icon: CreditCard, tab: 'accounts' },
  { id: 'connect', label: 'Connect Banks', hint: 'Auto-import', icon: Link2, tab: 'connect', feature: 'bank_sync' },
  { id: 'investments', label: 'Investments', hint: 'Portfolio', icon: TrendingUp, tab: 'investments' },
  { id: 'lending', label: 'Lending', hint: 'Lent & borrowed', icon: HeartHandshake, tab: 'lending' },
  { id: 'assets', label: 'Assets', hint: 'What you own', icon: Landmark, tab: 'assets' },
  { id: 'splits', label: 'Split Expenses', hint: 'Split bills', icon: Users, tab: 'splits' },
  { id: 'sharedwallets', label: 'Shared Wallets', hint: 'Joint money', icon: Wallet, tab: 'sharedwallets' },
  { id: 'receipts', label: 'Receipts', hint: 'Photos & bills', icon: Camera, tab: 'receipts' },
  { id: 'csvimport', label: 'Import / Export', hint: 'CSV & files', icon: Upload, tab: 'csvimport' },
  { id: 'backup', label: 'Backup', hint: 'Save your data', icon: DatabaseBackup, action: 'backup' },
]

// Money & Manage cards — per-item gradient icon + soft corner glow.
const MANAGE_STYLE: Record<string, { grad: string; glow: string; shadow: string }> = {
  ledger: { grad: 'from-blue-400 to-indigo-600', glow: 'from-blue-500/15', shadow: 'shadow-blue-500/30' },
  plannedpayments: { grad: 'from-purple-400 to-violet-600', glow: 'from-purple-500/15', shadow: 'shadow-purple-500/30' },
  budgets: { grad: 'from-emerald-400 to-teal-600', glow: 'from-emerald-500/15', shadow: 'shadow-emerald-500/30' },
  rules: { grad: 'from-violet-400 to-indigo-600', glow: 'from-violet-500/15', shadow: 'shadow-violet-500/30' },
  categories: { grad: 'from-fuchsia-400 to-pink-600', glow: 'from-fuchsia-500/15', shadow: 'shadow-fuchsia-500/30' },
  subscriptions: { grad: 'from-sky-400 to-cyan-600', glow: 'from-sky-500/15', shadow: 'shadow-sky-500/30' },
  bills: { grad: 'from-orange-400 to-amber-600', glow: 'from-orange-500/15', shadow: 'shadow-orange-500/30' },
  goals: { grad: 'from-pink-400 to-rose-600', glow: 'from-pink-500/15', shadow: 'shadow-pink-500/30' },
  backup: { grad: 'from-violet-400 to-indigo-600', glow: 'from-violet-500/15', shadow: 'shadow-violet-500/30' },
  accounts: { grad: 'from-sky-400 to-blue-600', glow: 'from-sky-500/15', shadow: 'shadow-sky-500/30' },
  connect: { grad: 'from-teal-400 to-emerald-600', glow: 'from-teal-500/15', shadow: 'shadow-teal-500/30' },
  investments: { grad: 'from-emerald-400 to-green-600', glow: 'from-emerald-500/15', shadow: 'shadow-emerald-500/30' },
  lending: { grad: 'from-rose-400 to-red-600', glow: 'from-rose-500/15', shadow: 'shadow-rose-500/30' },
  assets: { grad: 'from-amber-400 to-orange-600', glow: 'from-amber-500/15', shadow: 'shadow-amber-500/30' },
  splits: { grad: 'from-violet-400 to-purple-600', glow: 'from-violet-500/15', shadow: 'shadow-violet-500/30' },
  sharedwallets: { grad: 'from-indigo-400 to-blue-700', glow: 'from-indigo-500/15', shadow: 'shadow-indigo-500/30' },
  receipts: { grad: 'from-orange-400 to-rose-600', glow: 'from-orange-500/15', shadow: 'shadow-orange-500/30' },
  debtplanner: { grad: 'from-red-400 to-rose-600', glow: 'from-pink-500/15', shadow: 'shadow-pink-500/30' },
  csvimport: { grad: 'from-cyan-400 to-sky-600', glow: 'from-cyan-500/15', shadow: 'shadow-cyan-500/30' },
}

interface MoreStats {
  netWorth: number
  monthSpent: number
  monthCount: number
  dueBills: number
  dueBillsAmount: number
  health: { score: number; label: string; hasData: boolean }
  hints: Record<string, string>
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** One live query that turns every table the More page links to into a short figure. */
function useMoreStats(): MoreStats | null {
  return useLiveQuery(async (): Promise<MoreStats> => {
    const [accounts, assets, investments, lending, goals, debts, budgets, bills, subs, planned, splits, wallets, conns, txs] = await Promise.all([
      db.accounts.toArray(), db.assets.toArray(), db.investments.toArray(), db.lending.toArray(), db.goals.toArray(),
      db.debts.toArray(), db.budgets.toArray(), db.bills.toArray(), db.subscriptions.toArray(), db.plannedPayments.toArray(),
      db.splits.toArray(), db.sharedWallets.toArray(), db.financialConnections.toArray(), db.transactions.toArray(),
    ])
    const money = (n: number) => `${n < 0 ? '-' : ''}${getCurrencySymbol()}${compactAmount(n)}`

    const nw = NetWorthService.compute(accounts, assets, investments, lending, goals, debts)

    const startDay = Math.min(28, Math.max(1, Number(getAppConfig().monthlyStartDate) || 1))
    const period = periodContaining(todayISO(), startDay)
    const monthTx = txs.filter(t => t.date && inRange(t.date, period.start, period.end))
    const totals = summarize(buildRows(monthTx))

    const unpaid = bills.filter(b => !b.isPaid)
    const dueBillsAmount = unpaid.reduce((sum, b) => sum + (Number(b.amount) || 0), 0)

    const upcoming = planned.filter(p => p.status === 'planned').length
    const activeBudgets = budgets.filter(b => b.isActive !== false)
    const budgetAlerts = BudgetManagementService.getBudgetAlerts(budgets, txs).length
    const activeSubs = subs.filter(x => x.isActive)
    const monthlySubs = activeSubs.reduce((sum, x) => {
      const a = Number(x.amount) || 0
      return sum + (x.cycle === 'yearly' ? a / 12 : x.cycle === 'weekly' ? (a * 52) / 12 : a)
    }, 0)
    const activeGoals = goals.filter(g => (g.status ?? 'active') === 'active')
    const activeDebts = debts.filter(d => d.status !== 'paid' && d.balance > 0)
    const debtLeft = activeDebts.reduce((sum, d) => sum + d.balance, 0)
    const linked = conns.filter(c => c.status === 'active').length
    const lent = lending.filter(l => l.type === 'lent' && l.status === 'active').reduce((sum, l) => sum + (Number(l.amount) || 0), 0)
    const borrowed = lending.filter(l => l.type === 'borrowed' && l.status === 'active').reduce((sum, l) => sum + (Number(l.amount) || 0), 0)
    const receipts = txs.filter(t => !!t.receiptImage).length
    const openSplits = splits.length
    const liveWallets = wallets.filter(w => !w.archived).length

    const health = FinancialHealthService.calculate({
      transactions: txs, lending, assets, bills, budgets, goals, investments, accounts, debts,
    })

    const hints: Record<string, string> = {}
    if (totals.count > 0) hints.ledger = `${plural(totals.count, 'entry', 'entries')} this month`
    if (planned.length > 0) hints.plannedpayments = upcoming ? `${upcoming} upcoming` : 'Nothing pending'
    if (budgets.length > 0) hints.budgets = budgetAlerts ? `${plural(budgetAlerts, 'alert')}` : `${activeBudgets.length} on track`
    if (bills.length > 0) hints.bills = unpaid.length ? `${unpaid.length} unpaid · ${money(dueBillsAmount)}` : 'All paid'
    if (activeSubs.length > 0) hints.subscriptions = `${money(monthlySubs)}/month`
    if (goals.length > 0) hints.goals = activeGoals.length ? `${activeGoals.length} active` : 'All achieved'
    if (debts.length > 0) hints.debtplanner = activeDebts.length ? `${money(debtLeft)} left` : 'Debt-free'
    if (accounts.length > 0) hints.accounts = plural(accounts.length, 'account')
    hints.connect = linked ? `${linked} linked` : 'Auto-import'
    if (investments.length > 0) hints.investments = money(nw.investments)
    if (lent > 0 || borrowed > 0) hints.lending = lent && borrowed ? `Net ${money(lent - borrowed)}` : lent ? `Owed ${money(lent)}` : `You owe ${money(borrowed)}`
    if (assets.length > 0) hints.assets = money(nw.otherAssets)
    if (openSplits > 0) hints.splits = plural(openSplits, 'split')
    if (liveWallets > 0) hints.sharedwallets = plural(liveWallets, 'wallet')
    if (receipts > 0) hints.receipts = plural(receipts, 'receipt')

    return {
      netWorth: nw.netWorth,
      monthSpent: totals.expense,
      monthCount: totals.count,
      dueBills: unpaid.length,
      dueBillsAmount,
      health: { score: health.score, label: FinancialHealthService.getScoreLabel(health.score), hasData: health.hasData },
      hints,
    }
  }, [], null) ?? null
}

export function MorePage({ onNavigateToTab, onBackupClick, backupVersion }: MorePageProps) {
  const { user, signOut } = useAuth()
  const { showToast } = useToast()
  const isOperator = isOperatorEmail(user?.email)
  const stats = useMoreStats()
  const [rateOpen, setRateOpen] = useState(false)
  const { summary } = useSubscription()
  const isPlus = summary.planCode !== 'free'
  const [profileName, setProfileName] = useState<string>('')
  const [profileAvatar, setProfileAvatar] = useState<string | undefined>(undefined)
  const [lastBackup, setLastBackup] = useState<LastBackupInfo | null>(() => getLastBackup())
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false)
  const firstBackupSync = React.useRef(true)

  // Inline profile editing (name + avatar) — previously only possible in Settings.
  const [isEditOpen, setIsEditOpen] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [draftAvatar, setDraftAvatar] = useState<string | undefined>(undefined)
  const [savingProfile, setSavingProfile] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const avatarInputRef = React.useRef<HTMLInputElement>(null)

  const openEditProfile = () => {
    setDraftName(profileName || '')
    setDraftAvatar(profileAvatar)
    setIsEditOpen(true)
  }

  const handleAvatarPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // allow re-selecting the same file later
    if (!file) return
    setUploadingAvatar(true)
    try {
      const { compressImageToBase64 } = await import('@/lib/receipt-utils')
      const base64 = await compressImageToBase64(file)
      setDraftAvatar(base64)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not load that image')
    } finally {
      setUploadingAvatar(false)
    }
  }

  const handleSaveProfile = async () => {
    setSavingProfile(true)
    try {
      await saveProfile({ name: draftName.trim(), avatar: draftAvatar })
      setProfileName(draftName.trim())
      setProfileAvatar(draftAvatar)
      setIsEditOpen(false)
      showToast('Profile updated')
    } catch {
      showToast('Could not save profile')
    } finally {
      setSavingProfile(false)
    }
  }

  // Invite a friend — use the native share sheet when available, else copy to clipboard.
  const handleInvite = async () => {
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({ title: APP_NAME, text: INVITE_MESSAGE, url: APP_URL })
        return
      } catch {
        // User dismissed the share sheet, or share failed — fall through to copy.
      }
    }
    try {
      await navigator.clipboard.writeText(INVITE_MESSAGE)
      showToast('Invite link copied to clipboard')
    } catch {
      showToast('Could not share right now')
    }
  }

  // One entry point for every grid cell: tab, Transactions sub-view, or a custom action.
  const openItem = (item: GridItem) => {
    haptic(8)
    try {
      if (item.ledgerView) sessionStorage.setItem('pennyflow:ledger-view', item.ledgerView)
      if (item.action === 'search') sessionStorage.setItem('pennyflow:open-ledger-search', '1')
    } catch {}
    if (item.action === 'backup') onBackupClick()
    else if (item.action === 'search') onNavigateToTab('ledger')
    else if (item.tab) onNavigateToTab(item.tab)
  }

  const handleSignOut = async () => {
    setShowSignOutConfirm(false)
    try {
      await signOut()
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not sign out safely.', 'error')
    }
  }

  const unreadCount = useLiveQuery(
    async () => db.notifications.filter(n => !n.read).count(),
    [],
    0
  ) ?? 0

  // Resolve the display identity: local profile first, then auth user.
  useEffect(() => {
    let active = true
    getProfile()
      .then(p => {
        if (!active) return
        setProfileName(p?.name || user?.user_metadata?.full_name || '')
        setProfileAvatar(p?.avatar || (user?.user_metadata?.avatar_url as string | undefined))
      })
      .catch(() => {
        if (!active) return
        setProfileName(user?.user_metadata?.full_name || '')
        setProfileAvatar(user?.user_metadata?.avatar_url as string | undefined)
      })
    return () => { active = false }
  }, [user])

  // Refresh the last-backup timestamp after a backup completes (skip initial mount,
  // which is already seeded by the lazy useState initializer above).
  useEffect(() => {
    if (firstBackupSync.current) {
      firstBackupSync.current = false
      return
    }
    setLastBackup(getLastBackup())
  }, [backupVersion])

  const backupWhen = (info: LastBackupInfo) => {
    const when = new Date(info.at).toLocaleString('en-US', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    return `${info.destination === 'cloud' ? 'Cloud' : 'Local'} · ${when}`
  }
  const isSignedIn = !!user
  const displayName = profileName || (isSignedIn ? 'Your account' : 'Guest User')
  const subtitle = isSignedIn ? (user?.email ?? 'Signed in') : 'Sign in to back up'

  const container = { hidden: {}, show: { transition: { staggerChildren: 0.04 } } }
  const rise = { hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0 } }
  const initial = (displayName[0] || 'G').toUpperCase()

  return (
    <div className="-mx-5 -mt-6 min-h-full bg-background">
      {/* ── Header: identity + backup ──────────────────────────────── */}
      <header className="hero-gradient isolate relative overflow-hidden px-5 pb-7 pt-6 text-white">
        <HeroStars />
        <div className="pointer-events-none absolute -right-10 -top-14 h-44 w-44 rounded-full bg-white/10 blur-2xl" />
        <div className="relative flex items-center justify-between gap-3">
          <div>
            <h1 className="text-[22px] font-bold leading-tight">More</h1>
            <p className="text-[12px] text-white/70">Tools, accounts and help</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => onNavigateToTab('notifications')}
              aria-label="Notifications"
              className="relative flex h-10 w-10 items-center justify-center rounded-full bg-white/15 transition-colors hover:bg-white/25 active:scale-95"
            >
              <Bell className="h-5 w-5 text-white" />
              {unreadCount > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-white px-1 text-[9px] font-bold leading-none text-[#4c3fd6]">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
            <button
              onClick={() => onNavigateToTab('settings')}
              aria-label="Settings"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 transition-colors hover:bg-white/25 active:scale-95"
            >
              <SettingsIcon className="h-5 w-5 text-white" />
            </button>
          </div>
        </div>

        {/* Profile card (same treatment as Settings) */}
        <div className="relative mt-5 rounded-2xl bg-white/15 p-3 backdrop-blur">
          <button onClick={openEditProfile} className="flex w-full items-center gap-3 text-left" aria-label="Edit profile">
            <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center overflow-hidden rounded-full bg-white/90 text-[16px] font-bold text-primary">
              {profileAvatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={profileAvatar} alt={displayName} className="h-full w-full object-cover" />
              ) : (
                initial
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold">{displayName}</span>
              <span className="block truncate text-[12px] text-white/70">{subtitle}</span>
            </span>
            <ChevronRight className="h-4 w-4 flex-shrink-0 text-white/70" />
          </button>
          <div className="mt-3 flex items-center gap-3 border-t border-white/15 pt-3">
            <span className={cn('h-2 w-2 flex-shrink-0 rounded-full', lastBackup ? 'bg-emerald-300' : 'bg-amber-300')} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold text-white">{lastBackup ? 'Backed up' : 'Not backed up yet'}</p>
              {lastBackup && <p className="truncate text-[11.5px] text-white/70">{backupWhen(lastBackup)}</p>}
            </div>
            <button
              onClick={onBackupClick}
              className="flex-shrink-0 whitespace-nowrap rounded-full bg-white px-4 py-2 text-[12px] font-bold text-[#4c3fd6] active:scale-95 transition-transform"
            >
              Back up now
            </button>
          </div>
        </div>
      </header>

      <motion.div variants={container} initial="hidden" animate="show" className="space-y-7 px-4 pb-2 pt-6">
        {/* ── KPI strip ────────────────────────────────────────────── */}
        <motion.div variants={rise} className="grid grid-cols-3 gap-2.5">
          <KpiTile label="Net worth" value={kpiMoney(stats?.netWorth ?? 0)} caption="All accounts" negative={(stats?.netWorth ?? 0) < 0} onClick={() => onNavigateToTab('assets')} />
          <KpiTile label="This month" value={kpiMoney(stats?.monthSpent ?? 0)} caption="Spent" onClick={() => onNavigateToTab('ledger')} />
          <KpiTile label="Bills due" value={kpiMoney(stats?.dueBillsAmount ?? 0)} caption={stats ? (stats.dueBills ? `${stats.dueBills} unpaid` : 'All paid') : ' '} warn={!!stats?.dueBills} onClick={() => onNavigateToTab('bills')} />
        </motion.div>
        {/* ── Financial health ─────────────────────────────────────── */}
        <motion.button
          variants={rise}
          onClick={() => onNavigateToTab('health')}
          className="flex w-full items-center gap-4 overflow-hidden rounded-[20px] bg-gradient-to-br from-[#1d1745] to-[#0f0c26] p-4 text-left shadow-elevated ring-1 ring-white/10 active:scale-[0.99] transition-transform"
        >
          <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-amber-300/15 ring-1 ring-amber-300/30">
            {stats?.health.hasData ? (
              <span className="text-[16px] font-bold tabular-nums text-amber-300">{stats.health.score}</span>
            ) : (
              <Crown className="h-5 w-5 text-amber-300" strokeWidth={1.8} />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold text-white">Financial health</span>
            <span className="mt-0.5 block text-[12px] leading-snug text-white/60">
              {stats?.health.hasData ? `${stats.health.label} · score out of 100` : 'Add a few transactions to get your score'}
            </span>
          </span>
          <ChevronRight className="h-5 w-5 flex-shrink-0 text-white/50" />
        </motion.button>

        <motion.button
          variants={rise}
          onClick={() => onNavigateToTab('billing')}
          className="flex min-h-[72px] w-full items-center gap-3 rounded-[20px] border border-primary/15 bg-card px-4 py-3.5 text-left shadow-card transition-colors hover:bg-accent active:scale-[0.99]"
        >
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Crown className="h-5 w-5" strokeWidth={1.9} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-semibold text-foreground">{isPlus ? 'Your Plus plan' : 'Get more with Plus'}</span>
            <span className="mt-1 block max-w-[250px] text-[11.5px] leading-[1.45] text-muted-foreground">
              {isPlus ? 'View your plan and renewal details.' : 'Get bank sync, advanced insights and richer exports.'}
            </span>
          </span>
          <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
        </motion.button>

        <MoreSection title="Money">
          <div className="grid grid-cols-2 gap-2.5">
            {MONEY_GRID.map((item) => (
              <ManageCard key={item.id} item={item} hint={stats?.hints[item.id]} onClick={() => openItem(item)} />
            ))}
          </div>
        </MoreSection>

        <MoreSection title="Views & insights">
          <CellGrid cols={3}>
            {VIEW_GRID.map((item) => (
              <ViewCell key={item.id} item={item} onClick={() => openItem(item)} />
            ))}
          </CellGrid>
        </MoreSection>

        <MoreSection title="Manage">
          <div className="grid grid-cols-2 gap-2.5">
            {MANAGE_GRID.map((item) => (
              <ManageCard key={item.id} item={item} hint={stats?.hints[item.id]} onClick={() => openItem(item)} />
            ))}
          </div>
        </MoreSection>

        <MoreSection title="Help & app">
          <div className="overflow-hidden rounded-[20px] border border-border bg-card shadow-card">
            <ListRow icon={Megaphone} label="Invite a friend" onClick={handleInvite} />
            <ListRow icon={Star} label="Rate app" onClick={() => setRateOpen(true)} />
            <ListRow icon={Mail} label="Contact us" onClick={() => onNavigateToTab('contact')} />
            <ListRow icon={MessageSquare} label="Query / feedback" onClick={() => onNavigateToTab('support')} />
            <ListRow icon={HelpCircle} label="FAQs" onClick={() => onNavigateToTab('faq')} />
            <ListRow icon={Info} label="About app" onClick={() => onNavigateToTab('about')} last={!isOperator} />
            {isOperator && (
              <ListRow icon={ShieldCheck} label="Support Inbox" onClick={() => onNavigateToTab('supportadmin')} last />
            )}
          </div>
        </MoreSection>

        <motion.div variants={rise} className="space-y-3">
          <button
            onClick={() => setShowSignOutConfirm(true)}
            className="flex h-[52px] w-full items-center justify-center gap-2 rounded-[18px] border border-border bg-card text-[14px] font-semibold text-red-500 shadow-card transition-colors hover:bg-accent active:scale-[0.99]"
          >
            <LogOut className="h-[17px] w-[17px]" strokeWidth={2} />
            {isSignedIn ? 'Sign out' : 'Clear guest data'}
          </button>
          <p className="text-center text-[11px] text-muted-foreground">{APP_NAME} · private &amp; offline-first</p>
        </motion.div>
      </motion.div>

      {/* Sign out confirmation */}
      <ConfirmDialog
        isOpen={showSignOutConfirm}
        title={isSignedIn ? 'Sign out?' : 'Clear guest data?'}
        message="PennyFlow will create a recoverable cloud or local safety backup before clearing this device. Sign-out stops if backup fails."
        confirmLabel={isSignedIn ? 'Sign out' : 'Back up & clear'}
        cancelLabel="Cancel"
        variant="warning"
        onConfirm={handleSignOut}
        onCancel={() => setShowSignOutConfirm(false)}
      />

      <RateAppSheet isOpen={rateOpen} onClose={() => setRateOpen(false)} onSendFeedback={(stars) => openFeedbackForm(stars, (tab) => onNavigateToTab(tab as TabType))} />

      {/* Edit profile sheet — change name & upload a photo inline */}
      <EditProfileSheet
        isOpen={isEditOpen}
        name={draftName}
        avatar={draftAvatar}
        saving={savingProfile}
        uploading={uploadingAvatar}
        avatarInputRef={avatarInputRef}
        onNameChange={setDraftName}
        onPickPhoto={() => avatarInputRef.current?.click()}
        onRemovePhoto={() => setDraftAvatar(undefined)}
        onAvatarInput={handleAvatarPick}
        onClose={() => setIsEditOpen(false)}
        onSave={handleSaveProfile}
      />

    </div>
  )
}

/* ── Edit profile sheet ──────────────────────────────────────────── */
function EditProfileSheet({
  isOpen,
  name,
  avatar,
  saving,
  uploading,
  avatarInputRef,
  onNameChange,
  onPickPhoto,
  onRemovePhoto,
  onAvatarInput,
  onClose,
  onSave,
}: {
  isOpen: boolean
  name: string
  avatar?: string
  saving: boolean
  uploading: boolean
  avatarInputRef: React.RefObject<HTMLInputElement | null>
  onNameChange: (v: string) => void
  onPickPhoto: () => void
  onRemovePhoto: () => void
  onAvatarInput: (e: React.ChangeEvent<HTMLInputElement>) => void
  onClose: () => void
  onSave: () => void
}) {
  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          className="absolute inset-0 z-50 flex items-end justify-center"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          {/* Backdrop */}
          <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px]" onClick={onClose} />

          {/* Sheet */}
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 36 }}
            className="relative w-full rounded-t-[1.8rem] bg-card border-t border-border/60 p-5 pb-8 shadow-elevated"
            role="dialog"
            aria-modal="true"
            aria-label="Edit profile"
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-border" />
            <div className="mb-5 flex items-center justify-between">
              <h3 className="text-[18px] font-bold text-foreground">Edit profile</h3>
              <button
                onClick={onClose}
                aria-label="Close"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-secondary text-muted-foreground hover:text-foreground transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Avatar */}
            <div className="flex flex-col items-center gap-3">
              <button
                onClick={onPickPhoto}
                disabled={uploading}
                className="relative h-24 w-24 overflow-hidden rounded-full bg-secondary flex items-center justify-center group disabled:opacity-60"
                aria-label="Upload photo"
              >
                {avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={avatar} alt="Profile" className="h-full w-full object-cover" />
                ) : (
                  <Users className="h-10 w-10 text-muted-foreground" strokeWidth={1.6} />
                )}
                <span className="absolute inset-0 flex items-center justify-center bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity">
                  {uploading ? (
                    <RefreshCw className="h-6 w-6 text-white animate-spin" />
                  ) : (
                    <CameraIcon className="h-6 w-6 text-white" />
                  )}
                </span>
              </button>
              <div className="flex items-center gap-4">
                <button
                  onClick={onPickPhoto}
                  disabled={uploading}
                  className="text-[13px] font-semibold text-primary hover:opacity-80 disabled:opacity-50"
                >
                  {uploading ? 'Uploading…' : avatar ? 'Change photo' : 'Upload photo'}
                </button>
                {avatar && (
                  <button
                    onClick={onRemovePhoto}
                    className="flex items-center gap-1 text-[13px] font-semibold text-destructive hover:opacity-80"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </button>
                )}
              </div>
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={onAvatarInput}
              />
            </div>

            {/* Name */}
            <div className="mt-6">
              <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Name</label>
              <input
                value={name}
                onChange={(e) => onNameChange(e.target.value)}
                maxLength={60}
                placeholder="Your name"
                className="mt-1.5 h-12 w-full rounded-2xl border border-border/60 bg-background px-4 text-[15px] font-medium text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-primary/50"
              />
            </div>

            {/* Save */}
            <button
              onClick={onSave}
              disabled={saving || uploading}
              className="mt-6 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-primary-foreground font-bold text-[15px] hover:opacity-90 active:scale-[0.99] transition disabled:opacity-50"
            >
              {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/* ── Reusable pieces ─────────────────────────────────────────────── */
function MoreSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <motion.section variants={{ hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0 } }} className="space-y-2.5">
      <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{title}</h2>
      {children}
    </motion.section>
  )
}

/** One bordered card; 1px gaps over the border colour draw hairline dividers between cells. */
function CellGrid({ cols, children }: { cols: 2 | 3; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        'grid gap-px overflow-hidden rounded-[20px] border border-border bg-border shadow-card',
        cols === 2 ? 'grid-cols-2' : 'grid-cols-3'
      )}
    >
      {children}
      {/* Odd trailing cell: fill the gap so the divider grid stays clean */}
      {React.Children.count(children) % cols !== 0 && <div className="bg-card" />}
    </div>
  )
}

const kpiMoney = (n: number) => `${n < 0 ? '-' : ''}${getCurrencySymbol()}${compactAmount(n)}`
function KpiTile({ label, value, caption, onClick, warn, negative }: {
  label: string; value: string; caption: string; onClick: () => void; warn?: boolean; negative?: boolean
}) {
  return (
    <button
      onClick={onClick}
      className="flex min-h-[88px] min-w-0 flex-col items-start justify-between rounded-2xl border border-border bg-card px-3.5 py-3 text-left shadow-card transition-transform active:scale-[0.97]"
    >
      <span className="block w-full truncate text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</span>
      <span className={cn('mt-1 block w-full truncate text-[19px] font-extrabold leading-none tabular-nums', warn ? 'text-amber-600 dark:text-amber-400' : negative ? 'text-negative' : 'text-foreground')}>{value}</span>
      <span className="mt-1.5 block w-full truncate text-[11px] text-muted-foreground">{caption}</span>
    </button>
  )
}
function IconTile({
  icon: Icon,
  size = 'md',
  tone = 'default',
}: {
  icon: React.ElementType
  size?: 'md' | 'lg'
  tone?: 'default' | 'pro'
}) {
  return (
    <span
      className={cn(
        'flex flex-shrink-0 items-center justify-center rounded-xl',
        size === 'lg' ? 'h-11 w-11' : 'h-10 w-10',
        tone === 'pro'
          ? 'bg-amber-400/15 text-amber-500 ring-1 ring-inset ring-amber-400/25 dark:text-amber-300'
          : 'bg-primary/10 text-primary'
      )}
    >
      <Icon className="h-[19px] w-[19px]" strokeWidth={1.8} />
    </span>
  )
}


function ManageCard({ item, hint, onClick }: { item: GridItem; hint?: string; onClick: () => void }) {
  const st = MANAGE_STYLE[item.id]
  const Icon = item.icon
  return (
    <button
      onClick={onClick}
      className="group relative flex min-h-[60px] items-center gap-2.5 overflow-hidden rounded-2xl border border-border bg-card px-2.5 py-2 text-left shadow-card transition-transform duration-200 active:scale-[0.97]"
    >
      <span className={cn('pointer-events-none absolute -right-6 -top-6 h-16 w-16 rounded-full bg-gradient-to-br to-transparent blur-xl', st.glow)} />
      <span className={cn('relative flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-md ring-1 ring-inset ring-white/25', st.grad, st.shadow)}>
        <Icon className="h-[18px] w-[18px]" strokeWidth={2} />
      </span>
      <span className="relative block min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="block truncate text-[12.5px] font-semibold leading-tight text-foreground">{item.label}</span>
          {item.feature && <PlanLock feature={item.feature} />}
        </span>
        <span className="mt-0.5 block truncate text-[10.5px] leading-tight text-muted-foreground">{hint ?? item.hint}</span>
      </span>
    </button>
  )
}
function ViewCell({ item, onClick }: { item: GridItem; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="flex flex-col items-center justify-center gap-2.5 bg-card py-5 transition-colors hover:bg-accent active:bg-accent/70"
    >
      <IconTile icon={item.icon} />
      <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
        {item.label}
        {item.feature && <PlanLock feature={item.feature} />}
      </span>
    </button>
  )
}

function ListRow({
  icon: Icon, label, onClick, last,
}: { icon: React.ElementType; label: string; onClick: () => void; last?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex min-h-[54px] w-full items-center gap-3.5 px-4 py-2.5 text-left transition-colors hover:bg-accent active:bg-accent/70',
        !last && 'border-b border-border/70'
      )}
    >
      <Icon className="h-[19px] w-[19px] flex-shrink-0 text-primary" strokeWidth={1.8} />
      <span className="flex-1 text-[14px] font-medium text-foreground">{label}</span>
      <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground/70" />
    </button>
  )
}
