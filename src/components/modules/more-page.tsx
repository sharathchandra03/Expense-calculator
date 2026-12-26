'use client'

import { HeroStars } from '@/components/ui/hero-stars'
import React, { useEffect, useState } from 'react'
import { motion, AnimatePresence, useReducedMotion, animate } from 'framer-motion'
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
import { useSupportOperator } from '@/lib/use-support-operator'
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
import { billTotals } from '@/lib/bill-schedule'
import { localDateKey } from '@/lib/planned-payment-schedule'
import { Amount } from '@/components/ui/amount'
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
  { id: 'insights', label: 'Money Intelligence', hint: '', icon: Sparkles, tab: 'insights', feature: 'advanced_insights' },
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
    const billSum = billTotals(bills, localDateKey())
    const dueBillsAmount = billSum.dueThisMonthAmount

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
    if (bills.length > 0) hints.bills = billSum.overdueCount ? `${billSum.overdueCount} overdue` : unpaid.length ? `${unpaid.length} unpaid · ${money(billSum.unpaidAmount)}` : 'All paid'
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
      dueBills: billSum.dueThisMonthCount,
      dueBillsAmount,
      health: { score: health.score, label: FinancialHealthService.getScoreLabel(health.score), hasData: health.hasData },
      hints,
    }
  }, [], null) ?? null
}

export function MorePage({ onNavigateToTab, onBackupClick, backupVersion }: MorePageProps) {
  const { user, signOut } = useAuth()
  const { showToast } = useToast()
  const isOperator = useSupportOperator()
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
      <header className="hero-gradient isolate relative overflow-hidden px-5 pb-16 pt-6 text-white">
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
        {/* ── Money snapshot: floats over the hero edge so it is the first thing you read ── */}
        <motion.div variants={rise} className="relative z-10 -mt-[4.25rem]">
          <MoneySnapshot
            netWorth={stats?.netWorth ?? null}
            monthSpent={stats?.monthSpent ?? 0}
            monthCount={stats?.monthCount ?? 0}
            dueBills={stats?.dueBills ?? 0}
            dueBillsAmount={stats?.dueBillsAmount ?? 0}
            onNetWorth={() => onNavigateToTab('assets')}
            onMonth={() => onNavigateToTab('ledger')}
            onBills={() => onNavigateToTab('bills')}
          />
        </motion.div>
        {/* ── Financial health + plan: two small hero boxes side by side ── */}
        <motion.div variants={rise} className="grid grid-cols-2 gap-2.5">
          <HealthBox
            score={stats?.health.hasData ? stats.health.score : null}
            label={stats?.health.hasData ? stats.health.label : 'Add a few entries'}
            onClick={() => onNavigateToTab('health')}
          />
          <PlanBox
            paid={isPlus}
            planName={summary.planName}
            caption={isPlus
              ? (summary.subscription?.provider === 'manual' && !summary.subscription.currentPeriodEndsAt ? 'Never expires' : 'Plan & renewal')
              : 'Plus from ₹33/mo'}
            onClick={() => onNavigateToTab('billing')}
          />
        </motion.div>
        {/* ── 01 Money: one feature tile + compact light tiles ───── */}
        <MoreSection index="01" title="Money" caption="Everyday tools" count={MONEY_GRID.length}>
          <FeatureTile
            item={MONEY_GRID[0]}
            hint={stats?.hints[MONEY_GRID[0].id] ?? MONEY_GRID[0].hint}
            figure={stats ? kpiMoney(stats.monthSpent) : undefined}
            figureLabel="spent this month"
            art="bars"
            className="w-full"
            onClick={() => openItem(MONEY_GRID[0])}
          />
          <div className="pf-tray mt-1 rounded-[24px] p-1.5">
            <div className="grid grid-cols-2 gap-1.5">
              {MONEY_GRID.slice(1).map((item, index, rest) => (
                <CompactTile
                  key={item.id}
                  item={item}
                  hint={stats?.hints[item.id]}
                  wide={rest.length % 2 === 1 && index === rest.length - 1}
                  onClick={() => openItem(item)}
                />
              ))}
            </div>
          </div>
        </MoreSection>
        {/* ── 02 Views & insights: two dark feature tiles + a quick-view dock ── */}
        <MoreSection index="02" title="Views & insights" caption="See it differently" count={VIEW_GRID.length}>
          <div className="grid grid-cols-2 gap-2">
            {VIEW_GRID.slice(0, 2).map((item, i) => (
              <FeatureTile
                key={item.id}
                item={item}
                hint={i === 0 ? 'Trends & reports' : 'What changed and why'}
                art={i === 0 ? 'ring' : 'spark'}
                compact
                onClick={() => openItem(item)}
              />
            ))}
          </div>
          <Tray>
            <div className="grid grid-cols-4">
              {VIEW_GRID.slice(2).map((item) => (
                <DockButton key={item.id} item={item} onClick={() => openItem(item)} />
              ))}
            </div>
          </Tray>
        </MoreSection>
        {/* ── 03 Manage: compact two-column rows in one tray ───────── */}
        <MoreSection index="03" title="Manage" caption="Accounts, wealth and sharing" count={MANAGE_GRID.length}>
          <Tray>
            <div className="grid grid-cols-2">
              {MANAGE_GRID.map((item, index) => (
                <TrayRow
                  key={item.id}
                  item={item}
                  hint={stats?.hints[item.id]}
                  index={index}
                  total={MANAGE_GRID.length}
                  onClick={() => openItem(item)}
                />
              ))}
            </div>
          </Tray>
        </MoreSection>
        {/* ── 04 Help & app: icon grid ─────────────────────────────── */}
        <MoreSection index="04" title="Help & app" caption="We are here">
          <Tray>
            <div className="grid grid-cols-3">
              <HelpCell icon={Megaphone} label="Invite" onClick={handleInvite} />
              <HelpCell icon={Star} label="Rate app" onClick={() => setRateOpen(true)} />
              <HelpCell icon={Mail} label="Contact us" onClick={() => onNavigateToTab('contact')} />
              <HelpCell icon={MessageSquare} label="Feedback" onClick={() => onNavigateToTab('support')} />
              <HelpCell icon={HelpCircle} label="FAQs" onClick={() => onNavigateToTab('faq')} />
              <HelpCell icon={Info} label="About" onClick={() => onNavigateToTab('about')} />
              {isOperator && (
                <HelpCell icon={ShieldCheck} label="Support inbox" onClick={() => onNavigateToTab('supportadmin')} wide />
              )}
            </div>
          </Tray>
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
/** Editorial section header: gold index, title, quiet caption and item count. */
function MoreSection({ index, title, caption, count, children }: {
  index: string; title: string; caption: string; count?: number; children: React.ReactNode
}) {
  return (
    <motion.section variants={{ hidden: { opacity: 0, y: 10 }, show: { opacity: 1, y: 0 } }} className="space-y-3" aria-label={title}>
      <div className="flex items-start gap-2.5 px-1">
        <span className="pf-index mt-[3px] text-[12px] font-bold tabular-nums leading-none">{index}</span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[17px] font-bold leading-none tracking-[-0.02em] text-foreground">{title}</h2>
          <p className="mt-1.5 text-[11.5px] leading-none text-muted-foreground">{caption}</p>
        </div>
        {typeof count === 'number' && (
          <span className="rounded-md bg-[color-mix(in_srgb,var(--primary)_8%,transparent)] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-muted-foreground">
            {count}
          </span>
        )}
      </div>
      {children}
    </motion.section>
  )
}
/** Double-bezel tray: a tinted outer shell holding one inner surface. */
function Tray({ children }: { children: React.ReactNode }) {
  return (
    <div className="pf-tray rounded-[24px] p-1.5">
      <div className="pf-tray-core overflow-hidden rounded-[19px]">{children}</div>
    </div>
  )
}
const kpiMoney = (n: number) => `${n < 0 ? '-' : ''}${getCurrencySymbol()}${compactAmount(n)}`
/** Counts up to `value` once when it first arrives or changes. */
function useCountUp(value: number | null, reduce: boolean | null): number {
  const [shown, setShown] = useState(0)
  const from = React.useRef(0)
  useEffect(() => {
    if (value === null || reduce) return
    const controls = animate(from.current, value, {
      duration: 1.1,
      ease: [0.32, 0.72, 0, 1],
      onUpdate: (v) => setShown(v),
    })
    from.current = value
    return () => controls.stop()
  }, [value, reduce])
  return reduce ? (value ?? 0) : shown
}
/**
 * Net worth up top in large figures, with this month's spending and bills due
 * underneath. Each part opens its own screen.
 */
function MoneySnapshot({ netWorth, monthSpent, monthCount, dueBills, dueBillsAmount, onNetWorth, onMonth, onBills }: {
  netWorth: number | null; monthSpent: number; monthCount: number; dueBills: number; dueBillsAmount: number
  onNetWorth: () => void; onMonth: () => void; onBills: () => void
}) {
  const reduce = useReducedMotion()
  const shown = useCountUp(netWorth, reduce)
  const negative = (netWorth ?? 0) < 0
  return (
    <div className="pf-snapshot-shell rounded-[28px] p-1.5">
      <div className="pf-snapshot overflow-hidden rounded-[23px]">
        <button
          onClick={onNetWorth}
          className="group relative block w-full px-4 pb-3.5 pt-4 text-left transition-colors active:bg-accent/60"
          aria-label="Net worth, open assets"
        >
          <span className="pf-snapshot-glow pointer-events-none absolute -right-8 -top-16 h-40 w-40 rounded-full" aria-hidden="true" />
          <span className="relative flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" />
              Net worth
            </span>
            <span className="flex items-center gap-0.5 rounded-full bg-[color-mix(in_srgb,var(--primary)_9%,transparent)] px-2 py-0.5 text-[10.5px] font-semibold text-primary">
              All accounts <ChevronRight className="h-3 w-3 transition-transform duration-300 group-hover:translate-x-0.5" />
            </span>
          </span>
          <span className="relative mt-1.5 block">
            <Amount
              value={Math.round(shown)}
              signed
              size="hero"
              className={cn('font-extrabold tracking-[-0.03em] !text-[34px] leading-none', negative ? 'text-negative' : 'pf-snapshot-figure')}
            />
          </span>
        </button>
        <div className="grid grid-cols-2 border-t border-[color-mix(in_srgb,var(--primary)_10%,var(--border))]">
          <button onClick={onMonth} className="flex items-center gap-2.5 px-4 py-3 text-left transition-colors active:bg-accent/60">
            <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[12px] bg-[color-mix(in_srgb,var(--negative)_12%,transparent)] text-negative">
              <TrendingDown className="h-[17px] w-[17px]" strokeWidth={1.8} />
            </span>
            <span className="min-w-0">
              <span className="block text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">This month</span>
              <span className="block truncate text-[16px] font-bold leading-tight tabular-nums text-foreground">{kpiMoney(monthSpent)}</span>
              <span className="block truncate text-[10.5px] text-muted-foreground">{monthCount ? `${monthCount} ${monthCount === 1 ? 'entry' : 'entries'}` : 'Spent'}</span>
            </span>
          </button>
          <button onClick={onBills} className="flex items-center gap-2.5 border-l border-[color-mix(in_srgb,var(--primary)_10%,var(--border))] px-4 py-3 text-left transition-colors active:bg-accent/60">
            <span className={cn(
              'flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[12px]',
              dueBills ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400' : 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
            )}>
              {dueBills ? <CalendarClock className="h-[17px] w-[17px]" strokeWidth={1.8} /> : <Check className="h-[17px] w-[17px]" strokeWidth={2.2} />}
            </span>
            <span className="min-w-0">
              <span className="block text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Bills due</span>
              <span className={cn('block truncate text-[16px] font-bold leading-tight tabular-nums', dueBills ? 'text-amber-600 dark:text-amber-400' : 'text-foreground')}>{kpiMoney(dueBillsAmount)}</span>
              <span className="block truncate text-[10.5px] text-muted-foreground">{dueBills ? `${dueBills} due this month` : 'Nothing due'}</span>
            </span>
          </button>
        </div>
      </div>
    </div>
  )
}
/** Financial health: emerald box with a score ring that fills once when it appears. */
function HealthBox({ score, label, onClick }: { score: number | null; label: string; onClick: () => void }) {
  const reduce = useReducedMotion()
  const r = 19
  const c = 2 * Math.PI * r
  const pct = score === null ? 0 : Math.max(0, Math.min(100, score)) / 100
  return (
    <button
      onClick={onClick}
      aria-label={score === null ? 'Financial health, no score yet' : `Financial health ${score} out of 100, ${label}`}
      className="pf-health-box group relative flex min-h-[112px] flex-col justify-between overflow-hidden rounded-[22px] p-3.5 text-left transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] active:scale-[0.97]"
    >
      <span className="pf-box-shine" aria-hidden="true" />
      <span className="relative flex items-start justify-between">
        <span className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-emerald-100/80">Health</span>
        <span className="relative h-12 w-12">
          <svg viewBox="0 0 48 48" className="h-12 w-12 -rotate-90" aria-hidden="true">
            <circle cx="24" cy="24" r={r} fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="5" />
            <motion.circle
              cx="24" cy="24" r={r} fill="none" stroke="url(#pf-health-grad)" strokeWidth="5" strokeLinecap="round"
              strokeDasharray={c}
              initial={{ strokeDashoffset: c }}
              animate={{ strokeDashoffset: c * (1 - pct) }}
              transition={{ duration: reduce ? 0 : 1.2, ease: [0.32, 0.72, 0, 1], delay: reduce ? 0 : 0.25 }}
            />
            <defs>
              <linearGradient id="pf-health-grad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#a7f3d0" />
                <stop offset="100%" stopColor="#facc15" />
              </linearGradient>
            </defs>
          </svg>
          <span className="absolute inset-0 flex items-center justify-center text-[13px] font-bold tabular-nums text-white">
            {score ?? '–'}
          </span>
        </span>
      </span>
      <span className="relative">
        <span className="block text-[14px] font-semibold tracking-[-0.01em] text-white">Financial health</span>
        <span className="mt-0.5 flex items-center gap-1 text-[11px] text-emerald-100/75">
          <span className="truncate">{label}</span>
          <ChevronRight className="h-3.5 w-3.5 flex-shrink-0 transition-transform duration-300 group-hover:translate-x-0.5" />
        </span>
      </span>
    </button>
  )
}
/** Plan: champagne-gold box with a slow shine and a crown that tilts now and then. */
function PlanBox({ paid, planName, caption, onClick }: { paid: boolean; planName: string; caption: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="pf-plan-box group relative flex min-h-[112px] flex-col justify-between overflow-hidden rounded-[22px] p-3.5 text-left transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] active:scale-[0.97]"
    >
      <span className="pf-plan-shine" aria-hidden="true" />
      <span className="relative flex items-start justify-between">
        <span className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#6b4a12]/80">{paid ? 'Your plan' : 'Upgrade'}</span>
        <span className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-[#2a1f6b] text-[#f6d889] shadow-[0_8px_18px_-8px_rgba(42,31,107,0.8)]">
          <Crown className="pf-crown-tilt h-[20px] w-[20px]" strokeWidth={1.8} />
        </span>
      </span>
      <span className="relative">
        <span className="block text-[14px] font-bold tracking-[-0.01em] text-[#2a1f12]">{paid ? planName : 'Plus or Pro'}</span>
        <span className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-[#6b4a12]">
          <span className="truncate">{caption}</span>
          <ChevronRight className="h-3.5 w-3.5 flex-shrink-0 transition-transform duration-300 group-hover:translate-x-0.5" />
        </span>
      </span>
    </button>
  )
}
/** Decorative, static line art for the dark feature tiles. */
function TileArt({ kind }: { kind: 'bars' | 'ring' | 'spark' }) {
  if (kind === 'bars') {
    const h = [10, 18, 13, 24, 16, 30, 21, 36]
    return (
      <svg viewBox="0 0 96 40" className="h-10 w-24" aria-hidden="true">
        {h.map((v, i) => (
          <rect key={i} x={i * 12 + 2} y={40 - v} width="7" height={v} rx="2.5"
            fill={i === h.length - 1 ? '#f6d889' : 'rgba(255,255,255,0.18)'} />
        ))}
      </svg>
    )
  }
  if (kind === 'ring') {
    return (
      <svg viewBox="0 0 44 44" className="h-11 w-11" aria-hidden="true">
        <circle cx="22" cy="22" r="17" fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="5" />
        <circle cx="22" cy="22" r="17" fill="none" stroke="#f6d889" strokeWidth="5" strokeLinecap="round"
          strokeDasharray="70 107" transform="rotate(-90 22 22)" />
        <circle cx="22" cy="22" r="17" fill="none" stroke="#a89bff" strokeWidth="5" strokeLinecap="round"
          strokeDasharray="22 107" strokeDashoffset="-76" transform="rotate(-90 22 22)" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 64 40" className="h-10 w-16" aria-hidden="true">
      <path d="M2 32 C 14 30, 18 12, 30 18 S 48 28, 62 6" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="2" strokeLinecap="round" />
      <path d="M2 32 C 14 30, 18 12, 30 18 S 48 28, 62 6" fill="none" stroke="#f6d889" strokeWidth="2" strokeLinecap="round" strokeDasharray="4 70" />
      <circle cx="62" cy="6" r="3" fill="#f6d889" />
    </svg>
  )
}
/** Dark "ink" tile with a gold icon, used for the most important destination of a section. */
function FeatureTile({ item, hint, figure, figureLabel, art, compact, className, onClick }: {
  item: GridItem; hint: string; figure?: string; figureLabel?: string
  art: 'bars' | 'ring' | 'spark'; compact?: boolean; className?: string; onClick: () => void
}) {
  const Icon = item.icon
  return (
    <button
      onClick={onClick}
      className={cn(
        'pf-ink group relative flex overflow-hidden rounded-[22px] text-left transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] active:scale-[0.98]',
        compact ? 'min-h-[118px] flex-col justify-between p-3.5' : 'min-h-[92px] items-center gap-3 p-4',
        className,
      )}
    >
      <span className="pf-ink-glow pointer-events-none absolute -right-10 -top-12 h-32 w-32 rounded-full" aria-hidden="true" />
      <span className="relative flex items-start justify-between gap-2">
        <span className="pf-gold-tile flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-[13px]">
          <Icon className="h-[19px] w-[19px]" strokeWidth={1.7} />
        </span>
        {compact && <TileArt kind={art} />}
      </span>
      <span className={cn('relative min-w-0', !compact && 'flex-1')}>
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[14.5px] font-semibold tracking-[-0.01em] text-white">{item.label}</span>
          {item.feature && <PlanLock feature={item.feature} />}
        </span>
        <span className="mt-0.5 block truncate text-[11.5px] text-white/60">{hint}</span>
        {figure && (
          <span className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-[17px] font-bold tabular-nums tracking-[-0.02em] text-[#f6d889]">{figure}</span>
            <span className="text-[10.5px] text-white/50">{figureLabel}</span>
          </span>
        )}
      </span>
      {!compact && <span className="relative flex-shrink-0 self-end"><TileArt kind={art} /></span>}
    </button>
  )
}
/** Light tile: lavender squircle with a fine violet line icon. */
function CompactTile({ item, hint, onClick, wide }: { item: GridItem; hint?: string; onClick: () => void; wide?: boolean }) {
  const Icon = item.icon
  return (
    <button
      onClick={onClick}
      className={cn(
        'pf-soft-tile group flex min-h-[58px] items-center gap-2.5 rounded-[18px] px-2.5 py-2 text-left transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] active:scale-[0.97]',
        wide && 'col-span-2',
      )}
    >
      <span className="pf-line-tile flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[12px]">
        <Icon className="h-[18px] w-[18px]" strokeWidth={1.7} />
      </span>
      <span className="block min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="block truncate text-[12.5px] font-semibold leading-tight text-foreground">{item.label}</span>
          {item.feature && <PlanLock feature={item.feature} />}
        </span>
        <span className="mt-0.5 block truncate text-[10.5px] leading-tight text-muted-foreground">{hint ?? item.hint}</span>
      </span>
    </button>
  )
}
/** Quick-view button inside the Views dock. */
function DockButton({ item, onClick }: { item: GridItem; onClick: () => void }) {
  const Icon = item.icon
  return (
    <button
      onClick={onClick}
      className="flex flex-col items-center justify-center gap-1.5 py-3 transition-colors active:bg-accent/70"
    >
      <span className="pf-line-tile flex h-10 w-10 items-center justify-center rounded-full">
        <Icon className="h-[18px] w-[18px]" strokeWidth={1.7} />
      </span>
      <span className="text-[11.5px] font-semibold text-foreground">{item.label}</span>
    </button>
  )
}
/** Compact two-column row inside the Manage tray, with hairline dividers. */
function TrayRow({ item, hint, index, total, onClick }: {
  item: GridItem; hint?: string; index: number; total: number; onClick: () => void
}) {
  const Icon = item.icon
  const lastRow = index >= total - (total % 2 === 0 ? 2 : 1)
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex min-h-[56px] items-center gap-2.5 px-3 py-2.5 text-left transition-colors active:bg-accent/70',
        index % 2 === 0 && 'border-r border-[color-mix(in_srgb,var(--primary)_9%,var(--border))]',
        !lastRow && 'border-b border-[color-mix(in_srgb,var(--primary)_9%,var(--border))]',
      )}
    >
      <Icon className="h-[18px] w-[18px] flex-shrink-0 text-primary" strokeWidth={1.7} />
      <span className="block min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="block truncate text-[12.5px] font-semibold leading-tight text-foreground">{item.label}</span>
          {item.feature && <PlanLock feature={item.feature} />}
        </span>
        <span className="mt-0.5 block truncate text-[10.5px] leading-tight text-muted-foreground">{hint ?? item.hint}</span>
      </span>
    </button>
  )
}
/** Icon-over-label cell for the Help & app grid. */
function HelpCell({ icon: Icon, label, onClick, wide }: {
  icon: React.ElementType; label: string; onClick: () => void; wide?: boolean
}) {
  return (
    <button
      onClick={onClick}
      className={cn('flex flex-col items-center justify-center gap-1.5 py-3.5 transition-colors active:bg-accent/70', wide && 'col-span-3 border-t border-[color-mix(in_srgb,var(--primary)_9%,var(--border))]')}
    >
      <Icon className="h-5 w-5 text-primary" strokeWidth={1.6} />
      <span className="text-[11.5px] font-semibold text-foreground">{label}</span>
    </button>
  )
}
