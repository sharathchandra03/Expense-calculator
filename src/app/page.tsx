'use client'

import React, { useState, useEffect } from 'react'
import dynamic from 'next/dynamic'
import { seedDatabaseIfEmpty } from '@/db/schema'
import { AppLaunch } from '@/components/layout/app-launch'
import { InstallBanner } from '@/components/layout/install-banner'
import { AccountBalanceService } from '@/services/AccountBalanceService'
import { BottomNav, TabType } from '@/components/layout/bottom-nav'
import { BACK_EVENT } from '@/lib/navigation'
import { Dashboard } from '@/components/modules/dashboard'
import { RecurringTransactionService } from '@/services/RecurringTransactionService'
import { PlannedPaymentService } from '@/services/PlannedPaymentService'
import { NotificationGenerator } from '@/services/NotificationGenerator'
import { GoalService } from '@/services/GoalService'
import { FinancialConnectionService, PENDING_FLAG } from '@/services/FinancialConnectionService'
import { AnimatePresence, motion } from 'framer-motion'
import { RefreshCw, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ErrorBoundary } from '@/components/ui/error-boundary'
import { ModuleSkeleton } from '@/components/ui/module-skeleton'
import { FeatureGate } from '@/components/billing/feature-gate'
import type { QuickAddPurpose } from '@/components/modules/quick-add-modal'
import { InvestmentLedgerService } from '@/services/InvestmentLedgerService'

const LOADING = { loading: () => <ModuleSkeleton /> }

// Multitasking: when Android discards the page while the app sits in the
// background, the next open is a cold load. If the user left less than this long
// ago, restore the screen they were on and skip the launch animation so it feels
// like the app was simply resumed.
const SNAPSHOT_KEY = 'pennyflow-session-snapshot'
const WARM_RESUME_MS = 30 * 60 * 1000
const RESTORABLE_TABS = /^[a-z]+$/

function readWarmSnapshot(): { tab: TabType } | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY)
    if (!raw) return null
    const snap = JSON.parse(raw) as { tab?: string; ts?: number }
    if (!snap.tab || !snap.ts || !RESTORABLE_TABS.test(snap.tab)) return null
    if (Date.now() - snap.ts > WARM_RESUME_MS) return null
    return { tab: snap.tab as TabType }
  } catch {
    return null
  }
}

// Code-split all secondary modules (loaded on demand)
const TransactionsLedger = dynamic(() => import('@/components/modules/transactions-ledger').then(m => ({ default: m.TransactionsLedger })), { ssr: false, ...LOADING })
const AssetsTracker = dynamic(() => import('@/components/modules/assets-tracker').then(m => ({ default: m.AssetsTracker })), { ssr: false, ...LOADING })
const Settings = dynamic(() => import('@/components/modules/settings').then(m => ({ default: m.Settings })), { ssr: false, ...LOADING })
const LendingDashboard = dynamic(() => import('@/components/modules/lending-dashboard').then(m => ({ default: m.LendingDashboard })), { ssr: false, ...LOADING })
const GlobalSearch = dynamic(() => import('@/components/modules/global-search').then(m => ({ default: m.GlobalSearch })), { ssr: false, ...LOADING })
const QuickAddModal = dynamic(() => import('@/components/modules/quick-add-modal').then(m => ({ default: m.QuickAddModal })), { ssr: false, ...LOADING })
const BillsManager = dynamic(() => import('@/components/modules/bills-manager').then(m => ({ default: m.BillsManager })), { ssr: false, ...LOADING })
const BudgetManager = dynamic(() => import('@/components/modules/budget-manager').then(m => ({ default: m.BudgetManager })), { ssr: false, ...LOADING })
const NotificationsCenter = dynamic(() => import('@/components/modules/notifications-center').then(m => ({ default: m.NotificationsCenter })), { ssr: false, ...LOADING })
const GoalsDashboard = dynamic(() => import('@/components/modules/goals-dashboard').then(m => ({ default: m.GoalsDashboard })), { ssr: false, ...LOADING })
const InvestmentTracker = dynamic(() => import('@/components/modules/investment-tracker').then(m => ({ default: m.InvestmentTracker })), { ssr: false, ...LOADING })
const CustomCategories = dynamic(() => import('@/components/modules/custom-categories').then(m => ({ default: m.CustomCategories })), { ssr: false, ...LOADING })
const AccountManager = dynamic(() => import('@/components/modules/account-manager').then(m => ({ default: m.AccountManager })), { ssr: false, ...LOADING })
const Analytics = dynamic(() => import('@/components/modules/analytics').then(m => ({ default: m.Analytics })), { ssr: false, ...LOADING })
const SplitExpenses = dynamic(() => import('@/components/modules/split-expenses').then(m => ({ default: m.SplitExpenses })), { ssr: false, ...LOADING })
const SharedWallets = dynamic(() => import('@/components/modules/shared-wallets').then(m => ({ default: m.SharedWallets })), { ssr: false, ...LOADING })
const DebtPlanner = dynamic(() => import('@/components/modules/debt-planner').then(m => ({ default: m.DebtPlanner })), { ssr: false, ...LOADING })
const ReceiptGallery = dynamic(() => import('@/components/modules/receipt-gallery').then(m => ({ default: m.ReceiptGallery })), { ssr: false, ...LOADING })
const SubscriptionTracker = dynamic(() => import('@/components/modules/subscriptions').then(m => ({ default: m.SubscriptionTracker })), { ssr: false, ...LOADING })
const CSVImport = dynamic(() => import('@/components/modules/csv-import').then(m => ({ default: m.CSVImport })), { ssr: false, ...LOADING })
const AboutApp = dynamic(() => import('@/components/modules/about-app').then(m => ({ default: m.AboutApp })), { ssr: false, ...LOADING })
const HelpSupport = dynamic(() => import('@/components/modules/help-support').then(m => ({ default: m.HelpSupport })), { ssr: false, ...LOADING })
const ContactUs = dynamic(() => import('@/components/modules/contact-us').then(m => ({ default: m.ContactUs })), { ssr: false, ...LOADING })
const NotificationHelp = dynamic(() => import('@/components/modules/notification-help').then(m => ({ default: m.NotificationHelp })), { ssr: false, ...LOADING })
const FAQ = dynamic(() => import('@/components/modules/faq').then(m => ({ default: m.FAQ })), { ssr: false, ...LOADING })
const FinancialHealthDetail = dynamic(() => import('@/components/modules/financial-health').then(m => ({ default: m.FinancialHealthDetail })), { ssr: false, ...LOADING })
const SupportAdmin = dynamic(() => import('@/components/modules/support-admin').then(m => ({ default: m.SupportAdmin })), { ssr: false, ...LOADING })
const MorePage = dynamic(() => import('@/components/modules/more-page').then(m => ({ default: m.MorePage })), { ssr: false, ...LOADING })
const BackupSheet = dynamic(() => import('@/components/modules/backup-sheet').then(m => ({ default: m.BackupSheet })), { ssr: false, ...LOADING })
const CustomView = dynamic(() => import('@/components/modules/custom-view').then(m => ({ default: m.CustomView })), { ssr: false, ...LOADING })
const TransactionRules = dynamic(() => import('@/components/modules/transaction-rules').then(m => ({ default: m.TransactionRules })), { ssr: false, ...LOADING })
const PlannedPayments = dynamic(() => import('@/components/modules/planned-payments').then(m => ({ default: m.PlannedPayments })), { ssr: false, ...LOADING })
const ConnectAccounts = dynamic(() => import('@/components/modules/connect-accounts').then(m => ({ default: m.ConnectAccounts })), { ssr: false, ...LOADING })
const WalletScreen = dynamic(() => import('@/components/modules/wallet-screen').then(m => ({ default: m.WalletScreen })), { ssr: false, ...LOADING })
const InsightsScreen = dynamic(() => import('@/components/modules/insights-screen').then(m => ({ default: m.InsightsScreen })), { ssr: false, ...LOADING })
const Statistics = dynamic(() => import('@/components/modules/statistics').then(m => ({ default: m.Statistics })), { ssr: false, ...LOADING })
const Billing = dynamic(() => import('@/components/modules/billing').then(m => ({ default: m.Billing })), { ssr: false, ...LOADING })
const BillingAdmin = dynamic(() => import('@/components/modules/billing-admin').then(m => ({ default: m.BillingAdmin })), { ssr: false, ...LOADING })

export default function Home() {
  const [activeTab, setActiveTab] = useState<TabType>('dashboard')
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false)
  const [quickAddMode, setQuickAddMode] = useState<'expense' | 'income' | 'transfer'>('expense')
  const [quickAddPurpose, setQuickAddPurpose] = useState<QuickAddPurpose>('standard')
  const openQuickAdd = (
    mode: 'expense' | 'income' | 'transfer' = 'expense',
    purpose: QuickAddPurpose = 'standard',
  ) => {
    setQuickAddMode(mode)
    setQuickAddPurpose(purpose)
    setIsQuickAddOpen(true)
  }
  const [isSearchOpen, setIsSearchOpen] = useState(false)
  const [isBackupOpen, setIsBackupOpen] = useState(false)
  const [backupVersion, setBackupVersion] = useState(0)
  const [dbReady, setDbReady] = useState(false)
  const [launchDone, setLaunchDone] = useState(false)
  const handleLaunchComplete = React.useCallback(() => setLaunchDone(true), [])
  const activeTabRef = React.useRef<TabType>('dashboard')
  const [isUpdating, setIsUpdating] = useState(false)
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null)
  const scrollRef = React.useRef<HTMLDivElement>(null)

  // Global unhandled rejection handler — surfaces async errors that would
  // otherwise fail silently and potentially leave the UI in a broken state.
  useEffect(() => {
    const handle = (e: PromiseRejectionEvent) => {
      // Log so developers can see what failed in the console.
      console.error('[PennyFlow] Unhandled promise rejection:', e.reason)
      // Prevent the browser from logging a secondary "Uncaught (in promise)" error.
      e.preventDefault()
    }
    window.addEventListener('unhandledrejection', handle)
    return () => window.removeEventListener('unhandledrejection', handle)
  }, [])

  useEffect(() => { activeTabRef.current = activeTab }, [activeTab])

  // Remember where the user was whenever the app goes to the background.
  useEffect(() => {
    const save = () => {
      try {
        localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ tab: activeTabRef.current, ts: Date.now() }))
      } catch {}
    }
    const onVisibility = () => { if (document.visibilityState === 'hidden') save() }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', save)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', save)
    }
  }, [])

  // Browser history management. Every in-app screen change pushes a history entry
  // that carries its depth (`idx`), so the on-screen Back button, the phone's back
  // gesture and the browser back button all return to the screen the user came from.
  const handleTabChange = React.useCallback((tab: TabType) => {
    if (tab === activeTabRef.current) return
    activeTabRef.current = tab
    setActiveTab(tab)
    const idx = (window.history.state?.idx ?? 0) + 1
    window.history.pushState({ tab, idx }, '', tab === 'dashboard' ? window.location.pathname : `?tab=${tab}`)
  }, [])

  // On-screen Back button (see lib/navigation.ts): step back through history when
  // the user navigated here inside the app, otherwise fall back to Home.
  useEffect(() => {
    const onBack = () => {
      const idx = window.history.state?.idx ?? 0
      if (idx > 0) {
        window.history.back()
      } else {
        activeTabRef.current = 'dashboard'
        setActiveTab('dashboard')
        window.history.replaceState({ tab: 'dashboard', idx: 0 }, '', window.location.pathname)
      }
    }
    window.addEventListener(BACK_EVENT, onBack)
    return () => window.removeEventListener(BACK_EVENT, onBack)
  }, [])

  useEffect(() => {
    const openBilling = () => handleTabChange('billing')
    window.addEventListener('pennyflow:navigate-billing', openBilling)
    return () => window.removeEventListener('pennyflow:navigate-billing', openBilling)
  }, [handleTabChange])

  // Reset the scroll position to the top whenever the active tab changes, so a
  // new screen always opens from its header instead of inheriting the previous
  // screen's scroll offset (e.g. opening About App or FAQ from the bottom of Settings).
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' })
  }, [activeTab])

  // Handle browser back button (popstate)
  useEffect(() => {
    // Keep ?action= (PWA shortcuts) and ?tab= (reload deep links) until they are
    // consumed below; only normalise the plain dashboard URL.
    const initial = new URLSearchParams(window.location.search)
    const deepTab = initial.get('tab')
    if (deepTab && /^[a-z]+$/.test(deepTab)) {
      setActiveTab(deepTab as TabType)
      window.history.replaceState({ tab: deepTab, idx: window.history.state?.idx ?? 0 }, '', window.location.pathname + window.location.search)
    } else if (initial.get('action')) {
      window.history.replaceState({ tab: 'dashboard', idx: 0 }, '', window.location.pathname + window.location.search)
    } else {
      window.history.replaceState({ tab: 'dashboard', idx: 0 }, '', window.location.pathname)
    }

    const handlePopState = (event: PopStateEvent) => {
      if (event.state?.tab) {
        setActiveTab(event.state.tab)
      } else {
        // No state means we're at the root - go to dashboard
        setActiveTab('dashboard')
        // Push state again to prevent closing app on next back press
        window.history.pushState({ tab: 'dashboard', idx: 0 }, '', window.location.pathname)
      }
    }

    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  // Automated bank sync: land on the connect screen after returning from a provider's
  // consent page, and refresh stale connections in the background. Both are no-ops for
  // users who never connected anything (no network call is made without a connection).
  useEffect(() => {
    try {
      if (localStorage.getItem(PENDING_FLAG)) setActiveTab('connect')
    } catch {}
    FinancialConnectionService.syncDueConnections().catch(() => {})
  }, [])
  // Account balances are derived (opening balance + transactions). Recompute
  // whenever any transaction is added, edited or deleted, from any screen.
  useEffect(() => {
    if (!dbReady) return
    return AccountBalanceService.watch()
  }, [dbReady])

  // Link legacy investment rows to their holdings and rename the old
  // "Investment" income category. Idempotent, so restored backups are fixed too.
  useEffect(() => {
    if (!dbReady) return
    void InvestmentLedgerService.normalize().catch(err => console.error('[investments]', err))
  }, [dbReady])

  // Keep auto-log accurate while the app remains open. The processor honours
  // each plan's local date and time, coalesces overlapping calls, and is safe to
  // rerun because the plan advance and transaction commit atomically.
  useEffect(() => {
    if (!dbReady) return

    const processPlanned = () => {
      void PlannedPaymentService.processDue().catch(error => {
        console.error('[planned payments] Background processing failed:', error)
      })
    }
    const processWhenVisible = () => {
      if (document.visibilityState === 'visible') processPlanned()
    }

    processPlanned()
    const timer = window.setInterval(processPlanned, 30_000)
    window.addEventListener('focus', processPlanned)
    document.addEventListener('visibilitychange', processWhenVisible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', processPlanned)
      document.removeEventListener('visibilitychange', processWhenVisible)
    }
  }, [dbReady])

  // Keep the inbox fresh while the app stays open (daily reminder time passing,
  // a bill turning due, a budget crossing its limit). Ids are deduped per day.
  useEffect(() => {
    if (!dbReady) return
    const refresh = () => {
      if (document.visibilityState !== 'visible') return
      NotificationGenerator.generateAll().catch(() => {})
      // Replies and status changes from support for this device's reports.
      import('@/services/SupportService').then(m => m.refreshTicketUpdates()).catch(() => {})
    }
    refresh()
    const timer = window.setInterval(refresh, 10 * 60 * 1000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [dbReady])
  // Seed database on mount
  useEffect(() => {
    async function initDB() {
      try {
        await seedDatabaseIfEmpty()
        setDbReady(true)

        // Process recurring transactions on app load, then generate any
        // due-bill / budget / goal notifications (recurrences first so newly
        // created bills/transactions are reflected in the alerts).
        RecurringTransactionService.processRecurrences()
          .catch(() => {})
          .finally(() => {
            // Auto-execute any due planned payments (replaces the manual-only
            // Bills flow), then run goal auto-save, then regenerate alerts so all
            // newly created transactions/balances are reflected in notifications.
            PlannedPaymentService.processDue()
              .catch(() => {})
              .finally(() => {
                GoalService.runAutoSave()
                  .catch(() => {})
                  .finally(() => {
                    NotificationGenerator.generateAll().catch(() => {})
                  })
              })
          })
      } catch {
        setDbReady(true) // continue anyway
      }
    }
    initDB()

    // The branded launch animation is the only intro; the old tutorial dialog is retired.
    try { localStorage.setItem('finance-os-onboarding-done', 'true') } catch {}

    // Handle PWA shortcut / App Shortcut URL params
    const urlParams = new URLSearchParams(window.location.search)
    const action = urlParams.get('action')
    if (action === 'add-expense') {
      setIsQuickAddOpen(true)
      window.history.replaceState({ tab: 'dashboard' }, '', window.location.pathname)
    } else if (action === 'ledger') {
      setActiveTab('ledger')
      window.history.pushState({ tab: 'ledger', idx: 1 }, '', '?tab=ledger')
    } else if (action === 'dashboard') {
      // Already on dashboard by default, just clean URL
      window.history.replaceState({ tab: 'dashboard' }, '', window.location.pathname)
    } else if (action === 'analytics') {
      setActiveTab('analytics')
      window.history.pushState({ tab: 'analytics', idx: 1 }, '', '?tab=analytics')
    } else if (action === 'view-balance') {
      setActiveTab('wallet')
      window.history.pushState({ tab: 'wallet', idx: 1 }, '', '?tab=wallet')
    }

    // Register Service Worker for PWA in production only.
    // Auto-update: when a new SW takes control (after a genuine update), reload
    // the tab once so the user gets the latest version without a manual refresh.
    if (process.env.NODE_ENV === 'production' && typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      // Track whether a controller was present BEFORE registration.
      // controllerchange fires on the very first install too (no old controller →
      // new controller), and we must NOT reload in that case — the user is just
      // opening the app for the first time and no reload is needed.
      const hadControllerBefore = !!navigator.serviceWorker.controller

      let hasReloadedForUpdate = false
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        // Skip if there was no previous controller: this is a first install, not
        // an update. Reloading here is what caused mid-session blank screens.
        if (!hadControllerBefore) return
        if (hasReloadedForUpdate) return
        hasReloadedForUpdate = true
        setIsUpdating(true)
        window.setTimeout(() => window.location.reload(), 1200)
      })

      navigator.serviceWorker
        .register('/sw.js')
        .then((registration) => {
          // Never force-activate mid-session: an automatic reload can discard a
          // transaction the user is typing. Offer the update and wait for consent.
          const offerUpdate = (worker: ServiceWorker | null) => {
            if (worker && navigator.serviceWorker.controller) setWaitingWorker(worker)
          }
          offerUpdate(registration.waiting)
          registration.addEventListener('updatefound', () => {
            const installing = registration.installing
            installing?.addEventListener('statechange', () => {
              if (installing.state === 'installed') offerUpdate(installing)
            })
          })
        })
        .catch(() => {})
    }

    // Global keyboard shortcut for search (Cmd+K or Ctrl+K)
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setIsSearchOpen(true)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  // Active module renderer
  const renderModule = () => {
    try {
      switch (activeTab) {
        case 'dashboard':
          return <Dashboard key="dashboard" onNavigateToTab={(tab) => handleTabChange(tab as TabType)} onQuickAdd={openQuickAdd} />
        case 'wallet':
          return <WalletScreen key="wallet" onNavigateToTab={(tab) => handleTabChange(tab as TabType)} onQuickAdd={openQuickAdd} onSearch={() => setIsSearchOpen(true)} />
        case 'insights':
          return (
            <FeatureGate feature="advanced_insights" onUpgrade={() => handleTabChange('billing')}>
              <InsightsScreen key="insights" onNavigateToTab={(tab) => handleTabChange(tab as TabType)} />
            </FeatureGate>
          )
        case 'ledger':
          return <TransactionsLedger key="ledger" onNavigateToTab={(tab) => handleTabChange(tab as TabType)} onQuickAdd={() => openQuickAdd()} />
        case 'accounts':
          return <AccountManager key="accounts" />
        case 'analytics':
          return <Analytics key="analytics" onNavigateToTab={(tab) => handleTabChange(tab as TabType)} />
        case 'statistics':
          return (
            <FeatureGate feature="advanced_analytics" onUpgrade={() => handleTabChange('billing')}>
              <Statistics key="statistics" />
            </FeatureGate>
          )
        case 'budgets':
          return <BudgetManager key="budgets" onNavigateToTab={(tab) => handleTabChange(tab as TabType)} />
        case 'bills':
          return <BillsManager key="bills" />
        case 'subscriptions':
          return <SubscriptionTracker key="subscriptions" />
        case 'goals':
          return <GoalsDashboard key="goals" />
        case 'debtplanner':
          return <DebtPlanner key="debtplanner" />
        case 'categories':
          return <CustomCategories key="categories" />
        case 'receipts':
          return <ReceiptGallery key="receipts" />
        case 'splits':
          return <SplitExpenses key="splits" />
        case 'sharedwallets':
          return <SharedWallets key="sharedwallets" />
        case 'investments':
          return <InvestmentTracker key="investments" />
        case 'lending':
          return <LendingDashboard key="lending" />
        case 'assets':
          return <AssetsTracker key="assets" />
        case 'reports':
          // Reports are now part of Statistics; keep the route for back-compat.
          return (
            <FeatureGate feature="advanced_analytics" onUpgrade={() => handleTabChange('billing')}>
              <Statistics key="reports" />
            </FeatureGate>
          )
        case 'notifications':
          return <NotificationsCenter key="notifications" onNavigateToTab={(tab) => handleTabChange(tab as TabType)} />
        case 'csvimport':
          return <CSVImport key="csvimport" />
        case 'settings':
          return <Settings key="settings" onNavigateToTab={(tab) => handleTabChange(tab as TabType)} />
        case 'about':
          return <AboutApp key="about" />
        case 'support':
          return <HelpSupport key="support" onNavigateToTab={(tab) => handleTabChange(tab as TabType)} />
        case 'contact':
          return <ContactUs key="contact" onNavigateToTab={(tab) => handleTabChange(tab as TabType)} />
        case 'notifhelp':
          return <NotificationHelp key="notifhelp" onNavigateToTab={(tab) => handleTabChange(tab as TabType)} />
        case 'faq':
          return <FAQ key="faq" onNavigateToTab={(tab) => handleTabChange(tab as TabType)} />
        case 'supportadmin':
          return <SupportAdmin key="supportadmin" />
        case 'health':
          return <FinancialHealthDetail key="health" onNavigateToTab={(tab) => handleTabChange(tab as TabType)} />
        case 'more':
          return <MorePage key="more" onNavigateToTab={(tab) => handleTabChange(tab as TabType)} onBackupClick={() => setIsBackupOpen(true)} backupVersion={backupVersion} />
        case 'customview':
          return <CustomView key="customview" onNavigateToTab={(tab) => handleTabChange(tab as TabType)} />
        case 'plannedpayments':
          return <PlannedPayments key="plannedpayments" onNavigateToTab={(tab) => handleTabChange(tab as TabType)} />
        case 'rules':
          return <TransactionRules key="rules" onNavigateToTab={(tab) => handleTabChange(tab as TabType)} />
        case 'connect':
          return <ConnectAccounts key="connect" />
        case 'billing':
          return <Billing key="billing" onNavigateToTab={handleTabChange} />
        case 'billingadmin':
          return <BillingAdmin key="billingadmin" />
        default:
          return <Dashboard key="dashboard" onNavigateToTab={(tab) => handleTabChange(tab as TabType)} onQuickAdd={openQuickAdd} />
      }
    } catch (error) {
      console.error('Error rendering module:', error)
      return (
        <div className="flex flex-col items-center justify-center py-12 space-y-4">
          <p className="text-sm text-muted-foreground">Error loading module</p>
          <button
            onClick={() => handleTabChange('dashboard')}
            className="text-xs px-4 py-2 rounded-lg bg-primary/10 text-primary hover:bg-primary/20 transition-colors"
          >
            Return to Dashboard
          </button>
        </div>
      )
    }
  }

  // Dashboard has its own full-bleed purple hero; other modules get standard padding
  const isDashboard = activeTab === 'dashboard' || activeTab === 'wallet'

  return (
    <div className="min-h-screen bg-[#e9ebef] dark:bg-[#050505] flex items-center justify-center p-0 md:p-6">
      {/* Desktop phone frame / Mobile fullbleed */}
      <div className="w-full h-[100dvh] md:h-[860px] md:max-w-[400px] md:rounded-[2.25rem] bg-background text-foreground md:shadow-elevated overflow-hidden relative flex flex-col">

        {/* Scrollable content area */}
        {/* Plain native scroll container. Keep it free of framer-motion layout
            tracking, popLayout exits and overscroll tricks: those interrupted
            touch scrolling on phones after the first swipe. */}
        <main id="main-content"
          ref={scrollRef}
          className="app-scroll no-scrollbar flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden pb-24 bg-background safe-top"
        >
          <motion.div
            key={activeTab}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            className={cn("w-full", !isDashboard && "px-5 pt-6")}
          >
            <ErrorBoundary key={activeTab} onReset={() => handleTabChange('dashboard')}>
              {dbReady ? renderModule() : null}
            </ErrorBoundary>
          </motion.div>
        </main>
        {/* Navigation */}
        <BottomNav
          activeTab={activeTab}
          setActiveTab={handleTabChange}
          onQuickAddClick={() => openQuickAdd()}
        />

        {/* Global Quick Add Dialog */}
        <QuickAddModal
          isOpen={isQuickAddOpen}
          initialMode={quickAddMode}
          purpose={quickAddPurpose}
          onClose={() => { setIsQuickAddOpen(false); setQuickAddPurpose('standard') }}
          onNavigateToTab={(tab) => { setIsQuickAddOpen(false); setQuickAddPurpose('standard'); handleTabChange(tab as TabType) }}
        />

        {/* Global Search Dialog */}
        <GlobalSearch
          isOpen={isSearchOpen}
          onClose={() => setIsSearchOpen(false)}
          onNavigate={(tab) => handleTabChange(tab as TabType)}
        />

        {/* Backup bottom sheet (full-frame overlay) */}
        <BackupSheet
          isOpen={isBackupOpen}
          onClose={() => setIsBackupOpen(false)}
          onBackupComplete={() => setBackupVersion(v => v + 1)}
        />


        {launchDone && <InstallBanner />}

        {/* Branded cold-launch overlay; stays up until the DB is ready and the intro has played */}
        <AnimatePresence>
          {!launchDone && <AppLaunch key="launch" ready={dbReady} onComplete={handleLaunchComplete} />}
        </AnimatePresence>
        <AnimatePresence>
          {waitingWorker && !isUpdating && (
            <motion.div
              key="update-available"
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 24 }}
              transition={{ duration: 0.28, ease: [0.32, 0.72, 0, 1] }}
              role="status"
              aria-live="polite"
              className="absolute inset-x-3 bottom-24 z-50 flex items-center gap-3 rounded-2xl bg-gradient-to-r from-[#4c3fd6] to-[#7c5cff] p-2.5 pl-3.5 text-white shadow-[0_12px_30px_-10px_rgba(76,63,214,0.7)]"
            >
              <RefreshCw className="h-5 w-5 flex-shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-bold leading-tight">Update available</p>
                <p className="text-[11px] text-white/75">Get the latest version of PennyFlow</p>
              </div>
              <button
                type="button"
                onClick={() => { setIsUpdating(true); waitingWorker.postMessage({ type: 'SKIP_WAITING' }) }}
                className="flex-shrink-0 rounded-full bg-white px-3.5 py-2 text-[12px] font-bold text-[#4c3fd6] active:scale-95"
              >
                Update
              </button>
              <button type="button" aria-label="Dismiss update" onClick={() => setWaitingWorker(null)} className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-white/15">
                <X className="h-4 w-4" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>
        {/* App-update toast: shown briefly before the tab reloads into the new version */}
        <AnimatePresence>
          {isUpdating && (
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 24 }}
              transition={{ duration: 0.28, ease: [0.32, 0.72, 0, 1] }}
              className="absolute inset-x-3 bottom-24 z-50 flex items-center gap-3 rounded-2xl bg-gradient-to-r from-[#4c3fd6] to-[#7c5cff] p-2.5 pl-3.5 text-white shadow-[0_12px_30px_-10px_rgba(76,63,214,0.7)]"
              role="status"
              aria-live="polite"
            >
              <RefreshCw className="h-5 w-5 flex-shrink-0 animate-spin" />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-bold leading-tight">Updating…</p>
                <p className="text-[11px] text-white/75">PennyFlow will restart in a moment</p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}

