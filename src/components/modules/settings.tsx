'use client'

import { InfoTip } from '@/components/ui/info-tip'
import { HeroStars } from '@/components/ui/hero-stars'
import React, { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { db, getProfile, saveProfile } from '@/db/schema'
import { SyncCard } from '@/components/ui/sync-card'
import { invalidateCurrencyCache, getCurrencySymbol, cn } from '@/lib/utils'
import { goBack } from '@/lib/navigation'
import { useAuth } from '@/providers/AuthProvider'
import { LocalDataService } from '@/services/LocalDataService'
import { SyncService } from '@/services/SyncService'
import { DataExportService } from '@/services/DataExportService'
import { supabase } from '@/lib/supabase'
import { useTheme } from '@/providers/ThemeProvider'
import {
  ArrowLeft, ChevronRight, Check, Crown, Trash2,
  Download, Upload, HardDriveDownload, Paperclip,
  HelpCircle, MessageSquare, Mail, BellOff, Star, Inbox, Receipt, ArrowLeftRight, KeyRound,
  Palette, SlidersHorizontal, Bell, Database, Cloud, ShieldCheck, LifeBuoy, LayoutGrid, AlertTriangle,
} from 'lucide-react'
import { ProfileAvatar, useProfileIdentity } from '@/components/ui/fintech'
import { useAppLock, LOCK_DELAY_OPTIONS, type LockDelayId } from '@/providers/AppLockProvider'
import { isBiometricAvailable } from '@/lib/biometric'
import { RateAppSheet, openFeedbackForm } from '@/components/modules/rate-app-sheet'
import { areAlertsEnabled, setAlertsEnabled } from '@/services/NotificationGenerator'
import { AppConfig, getAppConfig, updateAppConfig } from '@/lib/app-config'
import { useLiveQuery } from 'dexie-react-hooks'

/* ─────────────────────────── Static option data ─────────────────────────── */

const CURRENCY_OPTIONS = [
  { value: 'INR', label: 'INR (₹) — Indian Rupee' },
  { value: 'USD', label: 'USD ($) — US Dollar' },
  { value: 'EUR', label: 'EUR (€) — Euro' },
  { value: 'GBP', label: 'GBP (£) — British Pound' },
  { value: 'JPY', label: 'JPY (¥) — Japanese Yen' },
  { value: 'AED', label: 'AED (د.إ) — Dirham' },
  { value: 'CAD', label: 'CAD (CA$) — Canadian Dollar' },
  { value: 'AUD', label: 'AUD (A$) — Australian Dollar' },
  { value: 'SGD', label: 'SGD (S$) — Singapore Dollar' },
  { value: 'CHF', label: 'CHF — Swiss Franc' },
  { value: 'CNY', label: 'CNY (¥) — Chinese Yuan' },
  { value: 'KRW', label: 'KRW (₩) — Korean Won' },
  { value: 'BRL', label: 'BRL (R$) — Brazilian Real' },
  { value: 'ZAR', label: 'ZAR (R) — South African Rand' },
  { value: 'MXN', label: 'MXN (MX$) — Mexican Peso' },
  { value: 'THB', label: 'THB (฿) — Thai Baht' },
]

const THEME_OPTIONS = [
  { value: 'system', label: 'Device theme' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'auto', label: 'Auto (dark at night)' },
]

const TIME_FORMAT_OPTIONS = [
  { value: '12h', label: '12-Hour Format' },
  { value: '24h', label: '24-Hour Format' },
]

const DECIMAL_FORMAT_OPTIONS = [
  { value: 'default', label: 'Default' },
  { value: 'comma', label: 'Comma (1.234,56)' },
  { value: 'none', label: 'No decimals' },
]

const COLOR_STYLE_OPTIONS = [
  { value: 'green-red', label: 'Green income, red expense' },
  { value: 'blue-red', label: 'Blue income, red expense' },
  { value: 'green-orange', label: 'Green income, orange expense' },
]

const START_SCREEN_OPTIONS = [
  { value: 'daily', label: 'Daily list' },
  { value: 'calendar', label: 'Calendar' },
]

const LEDGER_SORT_OPTIONS = [
  { value: 'time', label: 'Newest first (by time)' },
  { value: 'date', label: 'By date' },
  { value: 'amount', label: 'Largest amount first' },
]

const REMINDER_TIME_OPTIONS = Array.from({ length: 48 }, (_, i) => {
  const value = `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`
  return { value, label: value }
})

const HOME_BALANCE_OPTIONS = [
  { value: 'net', label: 'Balance after spend (income − expenses)' },
  { value: 'total', label: 'Total balance across accounts' },
  { value: 'available', label: 'Available after card dues' },
]

const ORDINAL = (d: number) => `${d}${d === 1 ? 'st' : d === 2 ? 'nd' : d === 3 ? 'rd' : 'th'}`
const MONTH_DAY_OPTIONS = Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: ORDINAL(i + 1) }))

const WEEK_START_OPTIONS = [
  { value: 'monday', label: 'Monday' },
  { value: 'sunday', label: 'Sunday' },
  { value: 'saturday', label: 'Saturday' },
]

/* ─────────────────────────── Main component ─────────────────────────── */

export function Settings({ onNavigateToTab }: { onNavigateToTab?: (tab: string) => void } = {}) {
  const { theme, setTheme: setProviderTheme } = useTheme()
  const { user, session } = useAuth()
  const profile = useProfileIdentity()
  const lock = useAppLock()
  const accounts = useLiveQuery(() => db.accounts.toArray(), [], []) ?? []
  const [balanceLockAvailable, setBalanceLockAvailable] = useState<boolean | null>(null)
  useEffect(() => { isBiometricAvailable().then(setBalanceLockAvailable) }, [])
  const [currency, setCurrency] = useState('INR')
  const [config, setConfig] = useState<AppConfig>(getAppConfig)
  const [toast, setToast] = useState<string | null>(null)
  const [showReset, setShowReset] = useState(false)
  const [showDeleteAccount, setShowDeleteAccount] = useState(false)
  const [picker, setPicker] = useState<null | PickerState>(null)
  const [rateOpen, setRateOpen] = useState(false)
  const [alertsOn, setAlertsOn] = useState(areAlertsEnabled)

  const restoreRef = React.useRef<HTMLInputElement>(null)

  // Load currency from profile/localStorage
  useEffect(() => {
    getProfile()
      .then(p => setCurrency(p?.currency || localStorage.getItem('finance-os-currency') || 'INR'))
      .catch(() => setCurrency(localStorage.getItem('finance-os-currency') || 'INR'))
  }, [])

  const flash = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 2200)
  }

  const setCfg = <K extends keyof AppConfig>(key: K, value: AppConfig[K]) => {
    setConfig(updateAppConfig(key, value))
  }

  const handleCurrencyChange = async (val: string) => {
    setCurrency(val)
    localStorage.setItem('finance-os-currency', val)
    invalidateCurrencyCache()
    try { await saveProfile({ currency: val }) } catch {}
  }


  const navigate = (tab: string) => {
    if (onNavigateToTab) onNavigateToTab(tab)
    else {
      window.history.pushState({ tab }, '', `?tab=${tab}`)
      window.dispatchEvent(new PopStateEvent('popstate', { state: { tab } }))
    }
  }

  /* ── Backup / Restore / Export / Import ── */
  const handleBackup = async () => {
    const result = await DataExportService.downloadFullBackup()
    flash(result.success ? 'Complete backup saved to your device' : (result.error || 'Backup failed'))
  }

  const handleRestoreFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    try {
      const parsed: unknown = JSON.parse(await file.text())
      await DataExportService.restoreFullBackup(parsed)
      flash('Complete backup restored — reloading…')
      setTimeout(() => window.location.reload(), 900)
    } catch (error) {
      flash(error instanceof Error ? error.message : 'Could not restore this backup')
    }
    event.target.value = ''
  }

  /* ── Danger zone ── */
  const handleDeleteData = async () => {
    setShowReset(false)
    try {
      const backup = await DataExportService.downloadFullBackup()
      if (!backup.success) throw new Error(backup.error || 'A safety backup could not be created.')

      if (user) {
        const cloud = await SyncService.deleteCloudBackup(user.id)
        if (!cloud.success) throw new Error(cloud.error || 'The cloud copy could not be deleted.')
      }

      await LocalDataService.clearDevice({ nextOwnerUserId: user?.id, preserveTheme: true })
      flash('All local and cloud finance data was cleared')
      setTimeout(() => window.location.reload(), 900)
    } catch (error) {
      flash(error instanceof Error ? error.message : 'Data was not cleared')
    }
  }

  const handleDeleteAccount = async () => {
    setShowDeleteAccount(false)
    try {
      const backup = await DataExportService.downloadFullBackup()
      if (!backup.success) throw new Error(backup.error || 'A safety backup could not be created.')

      if (user) {
        const token = session?.access_token
        if (!token) throw new Error('Please sign in again before deleting your account.')
        const response = await fetch('/api/account', {
          method: 'DELETE',
          cache: 'no-store',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ confirmation: 'DELETE' }),
        })
        const result = await response.json().catch(() => null) as { error?: { message?: string } } | null
        if (!response.ok) throw new Error(result?.error?.message || 'Account deletion could not be completed.')
      }

      await LocalDataService.clearDevice({ preserveTheme: false })
      if (user) await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined)
      flash(user ? 'Account and stored data deleted' : 'Local data deleted')
      setTimeout(() => window.location.assign('/'), 900)
    } catch (error) {
      flash(error instanceof Error ? error.message : 'Account was not deleted')
    }
  }

  const currencySymbol = getCurrencySymbol(currency)
  const themeLabel = THEME_OPTIONS.find(o => o.value === theme)?.label ?? 'Device theme'

  return (
    <div className="-mx-5 -mt-6 min-h-full bg-background">
      {/* ── Header ── */}
      <header className="hero-gradient isolate relative overflow-hidden px-5 pb-7 pt-6 text-white">
        <HeroStars />
        <div className="pointer-events-none absolute -right-10 -top-14 h-44 w-44 rounded-full bg-white/10 blur-2xl" />
        <div className="relative flex items-center gap-3">
          <button
            onClick={goBack}
            aria-label="Back"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 transition-colors hover:bg-white/25"
          >
            <ArrowLeft className="h-5 w-5 text-white" />
          </button>
          <div>
            <h1 className="text-[22px] font-bold leading-tight">Settings</h1>
            <p className="text-[12px] text-white/70">Make PennyFlow yours</p>
          </div>
        </div>
        <button
          onClick={() => navigate('more')}
          className="relative mt-5 flex w-full items-center gap-3 rounded-2xl bg-white/15 p-3 text-left backdrop-blur"
        >
          <ProfileAvatar name={profile.displayName} avatar={profile.avatar} size={44} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold">{profile.displayName === 'Guest' ? 'Guest User' : profile.displayName}</p>
            <p className="text-[12px] text-white/70">Currency {currency} · {themeLabel}</p>
          </div>
          <ChevronRight className="h-4 w-4 text-white/70" />
        </button>
      </header>

      {/* ── Save toast ── */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="mx-4 mb-2 flex items-center gap-2 rounded-xl bg-emerald-500/10 px-4 py-2.5"
          >
            <Check className="h-4 w-4 text-emerald-500" />
            <p className="text-[13px] text-emerald-600 dark:text-emerald-400">{toast}</p>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="space-y-6 px-4 pb-2 pt-6">
        {/* ─────────────── Appearance ─────────────── */}
        <Section title="Appearance">
          <Card>
            <NavRow
              label="Theme"
              value={themeLabel}
              onClick={() => setPicker({
                title: 'Theme',
                options: THEME_OPTIONS,
                selected: theme,
                onSelect: (v) => setProviderTheme(v as 'dark' | 'light' | 'system' | 'auto'),
              })}
            />
            <NavRow
              label="Income & Expense Colours"
              value={COLOR_STYLE_OPTIONS.find(o => o.value === config.incomeExpenseColorStyle)?.label}
              onClick={() => setPicker({
                title: 'Income & Expense Colours',
                options: COLOR_STYLE_OPTIONS,
                selected: config.incomeExpenseColorStyle,
                onSelect: (v) => setCfg('incomeExpenseColorStyle', v as AppConfig['incomeExpenseColorStyle']),
              })}
            />
            <NavRow
              label="Time Format"
              value={TIME_FORMAT_OPTIONS.find(o => o.value === config.timeFormat)?.label}
              onClick={() => setPicker({
                title: 'Time Format',
                options: TIME_FORMAT_OPTIONS,
                selected: config.timeFormat,
                onSelect: (v) => setCfg('timeFormat', v as AppConfig['timeFormat']),
              })}
            />
            <NavRow
              label="Decimal Format"
              value={DECIMAL_FORMAT_OPTIONS.find(o => o.value === config.decimalFormat)?.label}
              last
              onClick={() => setPicker({
                title: 'Decimal Format',
                options: DECIMAL_FORMAT_OPTIONS,
                selected: config.decimalFormat,
                onSelect: (v) => setCfg('decimalFormat', v as AppConfig['decimalFormat']),
              })}
            />
          </Card>
        </Section>

        {/* ─────────────── Preferences ─────────────── */}
        <Section title="Preferences">
          <Card>
            <NavRow
              label="Currency & Format"
              value={`${currency} (${currencySymbol})`}
              onClick={() => setPicker({
                title: 'Currency & Format',
                options: CURRENCY_OPTIONS,
                selected: currency,
                onSelect: handleCurrencyChange,
              })}
            />
            <NavRow
              label="Default Account"
              description="Pre-selected when you add a transaction"
              value={accounts.find(a => a.id === config.defaultAccountId)?.name ?? 'None (choose each time)'}
              onClick={() => setPicker({
                title: 'Default Account',
                options: [{ value: '', label: 'None (choose each time)' }, ...accounts.map(a => ({ value: a.id, label: a.name }))],
                selected: config.defaultAccountId,
                onSelect: (v) => setCfg('defaultAccountId', v),
              })}
            />
            <NavRow
              label="Categories & Defaults"
              description="Add, reorder, hide or set default categories"
              onClick={() => navigate('categories')}
            />
            <NavRow
              label="First Day of the Month"
              value={`${ORDINAL(config.monthlyStartDate)} · used by Transactions`}
              onClick={() => setPicker({
                title: 'First Day of the Month',
                options: MONTH_DAY_OPTIONS,
                selected: String(config.monthlyStartDate),
                onSelect: (v) => setCfg('monthlyStartDate', Number(v)),
              })}
            />
            <NavRow
              label="Week Starts On"
              value={WEEK_START_OPTIONS.find(o => o.value === config.weekStartDay)?.label}
              onClick={() => setPicker({
                title: 'Week Starts On',
                options: WEEK_START_OPTIONS,
                selected: config.weekStartDay,
                onSelect: (v) => setCfg('weekStartDay', v as AppConfig['weekStartDay']),
              })}
            />
            <NavRow
              label="Home Page Balance View"
              value={HOME_BALANCE_OPTIONS.find(o => o.value === config.homeBalanceView)?.label}
              onClick={() => setPicker({
                title: 'Home Page Balance View',
                options: HOME_BALANCE_OPTIONS,
                selected: config.homeBalanceView,
                onSelect: (v) => setCfg('homeBalanceView', v as AppConfig['homeBalanceView']),
              })}
            />
            <ToggleRow
              label="Carry Forward Balance"
              description="Add earlier leftover money to the next period's balance, shown as Carry forward in Transactions, Analytics and Home"
              value={config.carryOverEnabled}
              onChange={(v) => setCfg('carryOverEnabled', v)}
            />
            <ToggleRow
              label="Count investments as spending"
              description={config.investmentsAsSpending ? 'On: invested money counts as spending' : 'Off: shown separately as Invested'}
              info={config.investmentsAsSpending
                ? 'On: money you invest (SIP, stocks, gold) is added to Total spent on Home, Overview and Transactions. Budgets ignore it. Your Net balance and net worth stay the same.'
                : 'Off (recommended): money you invest is shown on its own as Invested, not as spending, because it is still yours. It is still taken out of your Net balance.'}
              value={config.investmentsAsSpending}
              onChange={(v) => setCfg('investmentsAsSpending', v)}
            />
            <ToggleRow
              label="Haptics"
              description="Subtle taps when you interact with the app"
              value={config.hapticsEnabled}
              onChange={(v) => setCfg('hapticsEnabled', v)}
              last
            />
          </Card>
        </Section>

        {/* ─────────────── Transactions ─────────────── */}
        <Section title="Transactions">
          <Card>
            <NavRow
              label="Opens On"
              value={START_SCREEN_OPTIONS.find(o => o.value === config.startScreen)?.label}
              onClick={() => setPicker({
                title: 'Transactions opens on',
                options: START_SCREEN_OPTIONS,
                selected: config.startScreen,
                onSelect: (v) => setCfg('startScreen', v as AppConfig['startScreen']),
              })}
            />
            <NavRow
              label="Sort Order"
              value={LEDGER_SORT_OPTIONS.find(o => o.value === config.ledgerSort)?.label}
              onClick={() => setPicker({
                title: 'Sort order within a day',
                options: LEDGER_SORT_OPTIONS,
                selected: config.ledgerSort,
                onSelect: (v) => setCfg('ledgerSort', v as AppConfig['ledgerSort']),
              })}
            />
            <ToggleRow
              label="Swipe Actions"
              description="Swipe a transaction to edit or delete it"
              value={config.swipeActionsEnabled}
              onChange={(v) => setCfg('swipeActionsEnabled', v)}
            />
            <ToggleRow
              label="Show Descriptions"
              description="Show the note under each transaction in the list"
              value={config.descriptionVisible}
              onChange={(v) => setCfg('descriptionVisible', v)}
              last
            />
          </Card>
        </Section>

        {/* ─────────────── Notifications ─────────────── */}
        <Section title="Notifications">
          <Card>
            <ToggleRow
              label="Alerts"
              description="Bills, budgets, goals, lending and SIP alerts in your inbox"
              value={alertsOn}
              onChange={(v) => { setAlertsEnabled(v); setAlertsOn(v) }}
            />
            <ToggleRow
              label="Daily Reminder"
              description={`In-app reminder after ${formatTime(config.dailyReminderTime, config.timeFormat)} if you have not logged anything that day.`}
              value={config.dailyReminderEnabled}
              onChange={(v) => setCfg('dailyReminderEnabled', v)}
            />
            {config.dailyReminderEnabled && (
              <NavRow
                label="Reminder Time"
                value={formatTime(config.dailyReminderTime, config.timeFormat)}
                onClick={() => setPicker({
                  title: 'Reminder Time',
                  options: REMINDER_TIME_OPTIONS.map(o => ({ value: o.value, label: formatTime(o.value, config.timeFormat) })),
                  selected: config.dailyReminderTime,
                  onSelect: (v) => setCfg('dailyReminderTime', v),
                })}
              />
            )}
            <ToggleRow
              label="Budget Alerts"
              description="Add an alert to your inbox when a budget is close to its limit or exceeded."
              value={config.budgetAlertsEnabled}
              onChange={(v) => setCfg('budgetAlertsEnabled', v)}
            />
            <NavRow
              label="Notification Inbox"
              description="See your alerts"
              icon={Inbox}
              onClick={() => navigate('notifications')}
            />
            <NavRow
              label="Not receiving alerts?"
              description="Run a check and fix it"
              icon={BellOff}
              onClick={() => navigate('notifhelp')}
              last
            />
          </Card>
        </Section>

        {/* ─────────────── Backup, Restore & Export ─────────────── */}
        <Section title="Backup, Restore & Export">
          <Card>
            <ToggleRow
              label="Auto backup"
              description={user ? 'Backs up to PennyFlow Cloud every 10 minutes' : 'Sign in to back up automatically every 10 minutes'}
              value={config.autoBackupEnabled}
              onChange={(v) => setCfg('autoBackupEnabled', v)}
            />
            <NavRow label="Backup Data" description="Save a complete backup file to this device" onClick={handleBackup} chevron={false} icon={HardDriveDownload} />
            <NavRow label="Restore Data" description="Restore from a PennyFlow backup (.bk or .json file)" onClick={() => restoreRef.current?.click()} chevron={false} icon={Upload} />
            <NavRow label="Export Transactions" description="Choose a date range, columns and file type" onClick={() => navigate('csvimport')} icon={Download} />
            <NavRow label="Import Transactions" description="Bring in a spreadsheet (.csv or Excel)" onClick={() => navigate('csvimport')} icon={ArrowLeftRight} />
            <NavRow label="Receipts & Attachments" description="View, search and export your receipt photos" onClick={() => navigate('receipts')} icon={Paperclip} last />
          </Card>
          <input ref={restoreRef} type="file" accept=".bk,.json" className="hidden" onChange={handleRestoreFile} />
        </Section>

        {/* ─────────────── Cloud Backup ─────────────── */}
        <Section title="Cloud Backup">
          <SyncCard />
        </Section>

        {/* ─────────────── Security ─────────────── */}
        <Section title="Security">
          <Card>
            <ToggleRow
              label="Account Balance Lock"
              description={balanceLockAvailable === false
                ? 'Needs fingerprint, face or screen lock, which this device does not offer.'
                : 'Ask for fingerprint, face or screen lock before balances are shown'}
              value={config.accountBalanceLock}
              onChange={(v) => setCfg('accountBalanceLock', v)}
              disabled={balanceLockAvailable === false}
            />
            <AppLockRow />
            <BiometricRow last={!lock.isEnabled} />
            {lock.isEnabled && <AutoLockRow />}
            {lock.isEnabled && <ChangePinRow />}
          </Card>
        </Section>

        {/* ─────────────── Support & Feedback ─────────────── */}
        <Section title="Support & Feedback">
          <Card>
            <NavRow label="FAQs" description="Find answers to your questions" onClick={() => navigate('faq')} icon={HelpCircle} />
            <NavRow label="Query And Feedback" description="Report a problem or ask for a feature" onClick={() => navigate('support')} icon={MessageSquare} />
            <NavRow label="Contact Us" description="Email or message the team" onClick={() => navigate('contact')} icon={Mail} />
            <NavRow label="Not Receiving Notifications?" description="Run a check and fix missing alerts" onClick={() => navigate('notifhelp')} icon={BellOff} />
            <NavRow label="Rate PennyFlow" description="Share your experience on Google Play" onClick={() => setRateOpen(true)} icon={Star} last />
          </Card>
        </Section>

        {/* ─────────────── More ─────────────── */}
        <Section title="More">
          <Card>
            <SimpleRow label="Plan & billing" onClick={() => navigate('billing')} />
            <SimpleRow label="Privacy Policy" onClick={() => window.location.assign('/privacy')} />
            <SimpleRow label="Terms of Service" onClick={() => window.location.assign('/terms')} />
            <SimpleRow label="Account Deletion" onClick={() => window.location.assign('/account-deletion')} />
            <SimpleRow label="About App" onClick={() => navigate('about')} last />
          </Card>
        </Section>

        {/* ─────────────── Danger Zone ─────────────── */}
        <Section title="Danger Zone">
          <Card>
            <DangerRow label="Delete Data & Start Afresh" onClick={() => setShowReset(true)} />
            <DangerRow label="Delete Account" onClick={() => setShowDeleteAccount(true)} last />
          </Card>
        </Section>
      </div>

      {/* ── Option picker sheet ── */}
      <PickerSheet picker={picker} onClose={() => setPicker(null)} />
      <RateAppSheet isOpen={rateOpen} onClose={() => setRateOpen(false)} onSendFeedback={(stars) => openFeedbackForm(stars, navigate)} />

      {/* ── Confirm dialogs ── */}
      <ConfirmSheet
        open={showReset}
        icon={Trash2}
        title="Delete all finance data?"
        body="PennyFlow will first save a complete backup, then clear every finance record from this device and your PennyFlow cloud backup. Your sign-in and subscription remain active."
        confirmLabel="Back up & delete data"
        onConfirm={handleDeleteData}
        onCancel={() => setShowReset(false)}
      />
      <ConfirmSheet
        open={showDeleteAccount}
        icon={Trash2}
        title={user ? 'Permanently delete account?' : 'Clear local PennyFlow data?'}
        body={user
          ? 'PennyFlow will save a complete local backup, stop active renewal, revoke bank consents, delete cloud data and support attachments, then remove your sign-in account. This cannot be undone.'
          : 'You are using PennyFlow as a guest. A complete backup will be saved before every local record and setting is cleared.'}
        confirmLabel={user ? 'Back up & delete account' : 'Back up & clear device'}
        onConfirm={handleDeleteAccount}
        onCancel={() => setShowDeleteAccount(false)}
      />
    </div>
  )
}

/* ─────────────────────────── Sub-components ─────────────────────────── */

const SECTION_STYLE: Record<string, { icon: React.ElementType; tint: string; fg: string }> = {
  'Appearance': { icon: Palette, tint: 'bg-pink-500/12', fg: 'text-pink-500' },
  'Preferences': { icon: SlidersHorizontal, tint: 'bg-sky-500/12', fg: 'text-sky-500' },
  'Notifications': { icon: Bell, tint: 'bg-amber-500/12', fg: 'text-amber-500' },
  'Backup, Restore & Export': { icon: Database, tint: 'bg-emerald-500/12', fg: 'text-emerald-500' },
  'Cloud Backup': { icon: Cloud, tint: 'bg-cyan-500/12', fg: 'text-cyan-500' },
  'Transactions': { icon: Receipt, tint: 'bg-teal-500/12', fg: 'text-teal-500' },
  'Security': { icon: ShieldCheck, tint: 'bg-indigo-500/12', fg: 'text-indigo-500' },
  'Support & Feedback': { icon: LifeBuoy, tint: 'bg-orange-500/12', fg: 'text-orange-500' },
  'More': { icon: LayoutGrid, tint: 'bg-fuchsia-500/12', fg: 'text-fuchsia-500' },
  'Danger Zone': { icon: AlertTriangle, tint: 'bg-red-500/12', fg: 'text-red-500' },
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const st = SECTION_STYLE[title]
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2.5 px-1">
        {st && (
          <span className={cn('flex h-8 w-8 items-center justify-center rounded-[10px]', st.tint)}>
            <st.icon className={cn('h-4 w-4', st.fg)} strokeWidth={2.1} />
          </span>
        )}
        <h2 className={cn('text-[15px] font-semibold tracking-tight', title === 'Danger Zone' ? 'text-red-500' : 'text-foreground')}>{title}</h2>
      </div>
      {children}
    </section>
  )
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="overflow-hidden rounded-[20px] border border-border bg-card shadow-card">
      {children}
    </div>
  )
}

function RowShell({ children, onClick, last }: { children: React.ReactNode; onClick?: () => void; last?: boolean }) {
  const className = cn(
    'flex w-full min-h-[56px] items-center gap-3 px-4 py-3 text-left',
    onClick && 'hover:bg-accent/60 active:bg-accent transition-colors',
    !last && 'border-b border-border',
  )
  if (onClick) {
    return <button onClick={onClick} className={className}>{children}</button>
  }
  return <div className={className}>{children}</div>
}

function ProBadge() {
  return <Crown className="h-3.5 w-3.5 flex-shrink-0 text-amber-400" aria-label="Pro feature" />
}

function NavRow({ label, value, description, pro, onClick, last, chevron = true, icon: Icon }: {
  label: string
  value?: string
  description?: string
  pro?: boolean
  onClick: () => void
  last?: boolean
  chevron?: boolean
  icon?: React.ElementType
}) {
  return (
    <RowShell onClick={onClick} last={last}>
      {Icon && <Icon className="h-5 w-5 flex-shrink-0 text-muted-foreground" strokeWidth={1.8} />}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <p className="text-[15px] font-semibold text-foreground">{label}</p>
          {pro && <ProBadge />}
        </div>
        {(value || description) && (
          <p className="mt-0.5 truncate text-[12px] text-muted-foreground">{value ?? description}</p>
        )}
      </div>
      {chevron && <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" />}
    </RowShell>
  )
}

function SimpleRow({ label, onClick, last }: { label: string; onClick: () => void; last?: boolean }) {
  return (
    <RowShell onClick={onClick} last={last}>
      <span className="flex-1 text-[15px] font-semibold text-foreground">{label}</span>
    </RowShell>
  )
}

function DangerRow({ label, onClick, last }: { label: string; onClick: () => void; last?: boolean }) {
  return (
    <RowShell onClick={onClick} last={last}>
      <span className="flex-1 text-[15px] font-semibold text-red-500">{label}</span>
    </RowShell>
  )
}

function Toggle({ value, onChange, disabled }: { value: boolean; onChange: () => void; disabled?: boolean }) {
  return (
    <button
      onClick={(e) => { e.stopPropagation(); if (!disabled) onChange() }}
      disabled={disabled}
      className={cn('ml-3 h-6 w-11 flex-shrink-0 rounded-full transition-colors', value ? 'bg-emerald-500' : 'bg-muted-foreground/40', disabled && 'opacity-50')}
      role="switch"
      aria-checked={value}
    >
      <motion.div
        animate={{ x: value ? 22 : 2 }}
        transition={{ type: 'spring', stiffness: 500, damping: 30 }}
        className="h-5 w-5 rounded-full bg-white shadow-sm"
      />
    </button>
  )
}

function ToggleRow({ label, description, info, value, onChange, pro, last, disabled }: {
  label: string
  description?: string
  info?: React.ReactNode
  value: boolean
  onChange: (v: boolean) => void
  pro?: boolean
  last?: boolean
  disabled?: boolean
}) {
  return (
    <RowShell last={last}>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <p className="text-[15px] font-semibold text-foreground">{label}</p>
          {pro && <ProBadge />}
          {info && <InfoTip title={label}>{info}</InfoTip>}
        </div>
        {description && <p className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{description}</p>}
      </div>
      <Toggle value={value} onChange={() => onChange(!value)} disabled={disabled} />
    </RowShell>
  )
}

/* App Lock (PIN) — wired to the real AppLockProvider */
function AppLockRow() {
  const { isEnabled, disableLock, enableLock } = useAppLock()
  const [showPin, setShowPin] = useState(false)
  const [pin, setPin] = useState('')

  const toggle = () => {
    if (isEnabled) disableLock()
    else setShowPin(v => !v)
  }

  const confirm = () => {
    if (/^\d{4}$/.test(pin)) {
      enableLock(pin)
      setPin('')
      setShowPin(false)
    }
  }

  return (
    <>
      <RowShell>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="text-[15px] font-semibold text-foreground">App Lock</p>
          </div>
          <p className="mt-0.5 text-[12px] text-muted-foreground">Ask for a 4-digit PIN when the app opens</p>
        </div>
        <Toggle value={isEnabled} onChange={toggle} />
      </RowShell>
      <AnimatePresence>
        {showPin && !isEnabled && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden border-b border-border/40 bg-secondary/30"
          >
            <div className="flex gap-2 p-3">
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="4-digit PIN"
                className="h-10 flex-1 rounded-lg border border-border/50 bg-background px-3 text-center font-mono tracking-[0.5em] text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary/60"
              />
              <button
                onClick={confirm}
                disabled={pin.length !== 4}
                className="h-10 rounded-lg bg-primary px-4 text-xs font-bold text-primary-foreground disabled:opacity-40"
              >
                Set PIN
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}

/* Biometric unlock for the PIN lock screen. Needs App Lock and device support. */
function BiometricRow({ last }: { last?: boolean }) {
  const { isBiometricAvailable, isBiometricEnabled, enableBiometric, disableBiometric, isEnabled } = useAppLock()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const usable = isBiometricAvailable && isEnabled

  const toggle = async () => {
    setNote('')
    if (isBiometricEnabled) { disableBiometric(); return }
    setBusy(true)
    const ok = await enableBiometric()
    setBusy(false)
    if (!ok) setNote('Biometric check did not complete. Try again.')
  }

  const description = !isEnabled
    ? 'Turn on App Lock first'
    : !isBiometricAvailable
      ? 'Not available on this device'
      : note || 'Unlock with fingerprint or face instead of typing the PIN'

  return (
    <RowShell last={last}>
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold text-foreground">Biometric Unlock</p>
        <p className={cn('mt-0.5 text-[12px]', note ? 'text-red-500' : 'text-muted-foreground')}>{description}</p>
      </div>
      <Toggle value={usable && isBiometricEnabled} onChange={toggle} disabled={busy || !usable} />
    </RowShell>
  )
}

/* How long the app may stay in the background before the PIN is needed again. */
function AutoLockRow() {
  const { lockDelay, setLockDelay } = useAppLock()
  const [open, setOpen] = useState(false)
  const current = LOCK_DELAY_OPTIONS.find(o => o.id === lockDelay)?.label
  return (
    <>
      <NavRow label="Auto-lock" value={current} onClick={() => setOpen(true)} />
      <PickerSheet
        picker={open ? {
          title: 'Auto-lock',
          options: LOCK_DELAY_OPTIONS.map(o => ({ value: o.id, label: o.label })),
          selected: lockDelay,
          onSelect: (v) => setLockDelay(v as LockDelayId),
        } : null}
        onClose={() => setOpen(false)}
      />
    </>
  )
}

function ChangePinRow() {
  const { changePIN } = useAppLock()
  const [open, setOpen] = useState(false)
  const [oldPin, setOldPin] = useState('')
  const [newPin, setNewPin] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 4)

  const save = () => {
    if (changePIN(oldPin, newPin)) {
      setMsg({ ok: true, text: 'PIN changed' })
      setOldPin(''); setNewPin('')
      setTimeout(() => { setOpen(false); setMsg(null) }, 900)
    } else {
      setMsg({ ok: false, text: 'Current PIN is incorrect' })
    }
  }

  const inputCls = 'h-10 min-w-0 flex-1 rounded-lg border border-border/50 bg-background px-3 text-center font-mono text-sm tracking-[0.5em] text-foreground focus:outline-none focus:ring-1 focus:ring-primary/60'
  return (
    <>
      <NavRow label="Change PIN" description="Replace your 4-digit PIN" icon={KeyRound} onClick={() => { setOpen(v => !v); setMsg(null) }} last />
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden border-t border-border/40 bg-secondary/30"
          >
            <div className="space-y-2 p-3">
              <div className="flex gap-2">
                <input type="password" inputMode="numeric" value={oldPin} onChange={(e) => setOldPin(digits(e.target.value))} placeholder="Current" className={inputCls} />
                <input type="password" inputMode="numeric" value={newPin} onChange={(e) => setNewPin(digits(e.target.value))} placeholder="New" className={inputCls} />
              </div>
              {msg && <p className={cn('text-[12px]', msg.ok ? 'text-emerald-600' : 'text-red-500')}>{msg.text}</p>}
              <button
                onClick={save}
                disabled={oldPin.length !== 4 || newPin.length !== 4}
                className="h-10 w-full rounded-lg bg-primary text-xs font-bold text-primary-foreground disabled:opacity-40"
              >
                Save new PIN
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}

/* ── Option picker bottom sheet ── */
interface PickerState {
  title: string
  options: { value: string; label: string }[]
  selected: string
  onSelect: (value: string) => void
}

function PickerSheet({ picker, onClose }: { picker: PickerState | null; onClose: () => void }) {
  return (
    <AnimatePresence>
      {picker && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 z-40 bg-black/50 backdrop-blur-sm"
          />
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 32, stiffness: 320 }}
            className="absolute inset-x-0 bottom-0 z-50 max-h-[70%] overflow-hidden rounded-t-3xl bg-card border-t border-border/60"
          >
            <div className="mx-auto my-3 h-1 w-10 rounded-full bg-border" />
            <h3 className="px-5 pb-2 text-[17px] font-bold text-foreground">{picker.title}</h3>
            <div className="max-h-[52vh] overflow-y-auto px-3 pb-6">
              {picker.options.map(opt => {
                const active = opt.value === picker.selected
                return (
                  <button
                    key={opt.value}
                    onClick={() => { picker.onSelect(opt.value); onClose() }}
                    className={cn(
                      'flex w-full items-center justify-between rounded-xl px-4 py-3 text-left transition-colors',
                      active ? 'bg-primary/10' : 'hover:bg-accent/60',
                    )}
                  >
                    <span className={cn('text-[14px]', active ? 'font-semibold text-primary' : 'text-foreground')}>
                      {opt.label}
                    </span>
                    {active && <Check className="h-4 w-4 text-primary" />}
                  </button>
                )
              })}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}

/* ── Confirm bottom sheet (danger actions) ── */
function ConfirmSheet({ open, icon: Icon, title, body, confirmLabel, onConfirm, onCancel }: {
  open: boolean
  icon: React.ElementType
  title: string
  body: string
  confirmLabel: string
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onCancel}
            className="absolute inset-0 z-40 bg-black/50 backdrop-blur-sm"
          />
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 32, stiffness: 320 }}
            className="absolute inset-x-0 bottom-0 z-50 rounded-t-3xl bg-card border-t border-border/60 p-5 pb-8"
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-border" />
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-500/15">
                <Icon className="h-6 w-6 text-red-500" />
              </div>
              <div>
                <h3 className="text-[17px] font-bold text-foreground">{title}</h3>
                <p className="text-[12px] text-muted-foreground">This cannot be undone</p>
              </div>
            </div>
            <p className="mt-4 text-[13px] leading-relaxed text-muted-foreground">{body}</p>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                onClick={onCancel}
                className="rounded-xl border border-border py-3 text-[14px] font-semibold text-foreground hover:bg-secondary/60 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={onConfirm}
                className="rounded-xl bg-red-500 py-3 text-[14px] font-bold text-white hover:bg-red-600 transition-colors"
              >
                {confirmLabel}
              </button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}

/* ─────────────────────────── Helpers ─────────────────────────── */

function formatTime(hhmm: string, fmt: '12h' | '24h') {
  const [h, m] = hhmm.split(':').map(Number)
  if (fmt === '24h') return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
  const period = h >= 12 ? 'PM' : 'AM'
  const hr = h % 12 === 0 ? 12 : h % 12
  return `${hr}:${String(m).padStart(2, '0')} ${period}`
}

