'use client'

import { HeroStars } from '@/components/ui/hero-stars'
import React, { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AlertCircle, ArrowLeft, Bell, CheckCircle2, ChevronRight, Info, MessageSquare, RefreshCw, Send } from 'lucide-react'
import { db } from '@/db/schema'
import { cn } from '@/lib/utils'
import { goBack } from '@/lib/navigation'
import { getAppConfig, updateAppConfig } from '@/lib/app-config'
import {
  NotificationGenerator, areAlertsEnabled, setAlertsEnabled, getDismissedCount, clearDismissed,
} from '@/services/NotificationGenerator'
import { useToast } from '@/components/ui/toast-notification'

type Status = 'ok' | 'warn' | 'info'

interface Check {
  id: string
  status: Status
  title: string
  detail: string
  fixLabel?: string
  fix?: () => void
}

/**
 * "Not receiving notifications?" troubleshooter. It reads the real settings that
 * decide whether an alert is created, lets the user fix each one in a tap, and
 * can generate a test alert. It is explicit that alerts live in the in-app
 * inbox: PennyFlow does not send push notifications while the app is closed.
 */
export function NotificationHelp({ onNavigateToTab }: { onNavigateToTab?: (tab: string) => void } = {}) {
  const { showToast } = useToast()
  const [, setTick] = useState(0)
  const [busy, setBusy] = useState<'refresh' | 'test' | null>(null)
  const refresh = () => setTick(t => t + 1)
  const navigate = (tab: string) => onNavigateToTab?.(tab)

  const unread = useLiveQuery(() => db.notifications.filter(n => !n.read).count(), [], 0) ?? 0
  const total = useLiveQuery(() => db.notifications.count(), [], 0) ?? 0
  const sources = useLiveQuery(async () => ({
    bills: await db.bills.filter(b => !b.isPaid).count(),
    budgets: await db.budgets.count(),
    goals: await db.goals.count(),
    lending: await db.lending.filter(l => l.status === 'active').count(),
  }), [], { bills: 0, budgets: 0, goals: 0, lending: 0 }) ?? { bills: 0, budgets: 0, goals: 0, lending: 0 }

  const cfg = getAppConfig()
  const dismissed = getDismissedCount()
  const alertsOn = areAlertsEnabled()
  const nothingToAlert = sources.bills + sources.budgets + sources.goals + sources.lending === 0

  const checks: Check[] = [
    alertsOn
      ? { id: 'master', status: 'ok', title: 'Alerts are switched on', detail: 'PennyFlow will create alerts for bills, budgets, goals, lending and SIPs.' }
      : { id: 'master', status: 'warn', title: 'Alerts are switched off', detail: 'No alert of any kind is created while this is off.', fixLabel: 'Turn on', fix: () => { setAlertsEnabled(true); refresh(); showToast('Alerts turned on') } },
    cfg.budgetAlertsEnabled
      ? { id: 'budget', status: 'ok', title: 'Budget alerts are on', detail: 'You are alerted when a budget is close to its limit or exceeded.' }
      : { id: 'budget', status: 'warn', title: 'Budget alerts are off', detail: 'Budgets can run over without an alert.', fixLabel: 'Turn on', fix: () => { updateAppConfig('budgetAlertsEnabled', true); refresh(); showToast('Budget alerts turned on') } },
    cfg.dailyReminderEnabled
      ? { id: 'daily', status: 'ok', title: 'Daily reminder is on', detail: `A reminder appears after ${cfg.dailyReminderTime} on days you have not logged anything.` }
      : { id: 'daily', status: 'info', title: 'Daily reminder is off', detail: 'Optional. Turn it on to be nudged to log your spending each day.', fixLabel: 'Turn on', fix: () => { updateAppConfig('dailyReminderEnabled', true); refresh(); showToast('Daily reminder turned on') } },
    dismissed > 0
      ? { id: 'dismissed', status: 'warn', title: `${dismissed} deleted alert${dismissed === 1 ? '' : 's'} will not come back`, detail: 'Deleting an alert hides that same alert for good. Restore them if you deleted some by mistake.', fixLabel: 'Bring back', fix: () => { clearDismissed(); refresh(); showToast('Deleted alerts can appear again') } }
      : { id: 'dismissed', status: 'ok', title: 'No alerts are being hidden', detail: 'Nothing you deleted is blocking new alerts.' },
    nothingToAlert
      ? { id: 'data', status: 'info', title: 'Nothing to alert about yet', detail: 'Alerts are created from your bills, budgets, goals and lending. Add one and it will show up here.' }
      : { id: 'data', status: 'ok', title: 'You have items that can alert', detail: `${sources.bills} unpaid bill${sources.bills === 1 ? '' : 's'}, ${sources.budgets} budget${sources.budgets === 1 ? '' : 's'}, ${sources.goals} goal${sources.goals === 1 ? '' : 's'}, ${sources.lending} open lending record${sources.lending === 1 ? '' : 's'}.` },
  ]
  const problems = checks.filter(c => c.status === 'warn').length

  const runRefresh = async () => {
    setBusy('refresh')
    const created = await NotificationGenerator.generateAll().catch(() => 0)
    setBusy(null)
    showToast(created > 0 ? `${created} new alert${created === 1 ? '' : 's'} added to your inbox` : 'Checked. There is nothing new to alert you about.')
  }

  const runTest = async () => {
    setBusy('test')
    try {
      await NotificationGenerator.pushSystem('🔔 Test alert', 'If you can read this in your inbox, alerts are working on this device.')
      showToast('Test alert sent to your inbox')
    } catch {
      showToast('Could not create the test alert')
    }
    setBusy(null)
  }

  return (
    <div className="-mx-5 -mt-6 min-h-full bg-background">
      <header className="hero-gradient isolate relative overflow-hidden px-5 pb-7 pt-6 text-white">
        <HeroStars />
        <div className="pointer-events-none absolute -right-10 -top-14 h-44 w-44 rounded-full bg-white/10 blur-2xl" />
        <div className="relative flex items-center gap-3">
          <button onClick={goBack} aria-label="Back" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 transition-colors hover:bg-white/25">
            <ArrowLeft className="h-5 w-5 text-white" />
          </button>
          <div>
            <h1 className="text-[22px] font-bold leading-tight">Notification help</h1>
            <p className="text-[12px] text-white/70">Find out why an alert is missing</p>
          </div>
        </div>
        <div className="relative mt-5 flex items-center gap-3 rounded-2xl bg-white/15 p-3 backdrop-blur">
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-white/20">
            {problems === 0 ? <CheckCircle2 className="h-5 w-5" /> : <AlertCircle className="h-5 w-5" />}
          </span>
          <p className="text-[13px] leading-snug text-white/90">
            {problems === 0 ? 'Your alert settings look fine.' : `${problems} setting${problems === 1 ? ' is' : 's are'} stopping alerts. Fix ${problems === 1 ? 'it' : 'them'} below.`}
          </p>
        </div>
      </header>

      <div className="space-y-6 px-4 pb-2 pt-6">
        <section className="space-y-2.5">
          <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">How alerts work</h2>
          <div className="flex gap-3 rounded-[20px] border border-border bg-card p-4 shadow-card">
            <Info className="mt-0.5 h-5 w-5 flex-shrink-0 text-primary" />
            <p className="text-[13px] leading-relaxed text-muted-foreground">
              Alerts appear in your <span className="font-semibold text-foreground">Notification inbox</span> and as a badge on the bell. PennyFlow builds them when you open the app and every few minutes while it stays open. It does not send phone push notifications while the app is closed.
            </p>
          </div>
        </section>

        <section className="space-y-2.5">
          <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Checks</h2>
          <div className="overflow-hidden rounded-[20px] border border-border bg-card shadow-card">
            {checks.map((c, i) => (
              <div key={c.id} className={cn('flex items-start gap-3 px-4 py-3.5', i < checks.length - 1 && 'border-b border-border/70')}>
                {c.status === 'ok' && <CheckCircle2 className="mt-0.5 h-5 w-5 flex-shrink-0 text-emerald-500" />}
                {c.status === 'warn' && <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-amber-500" />}
                {c.status === 'info' && <Info className="mt-0.5 h-5 w-5 flex-shrink-0 text-sky-500" />}
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-semibold text-foreground">{c.title}</p>
                  <p className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{c.detail}</p>
                  {c.fix && (
                    <button onClick={c.fix} className="mt-2 h-8 rounded-full bg-primary/10 px-3.5 text-[12px] font-bold text-primary active:scale-95">
                      {c.fixLabel}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-2.5">
          <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Try it now</h2>
          <div className="grid grid-cols-2 gap-2.5">
            <button onClick={runRefresh} disabled={busy !== null || !alertsOn} className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-border bg-card text-[13px] font-semibold text-foreground shadow-card active:scale-[0.98] disabled:opacity-50">
              <RefreshCw className={cn('h-4 w-4', busy === 'refresh' && 'animate-spin')} /> Check for alerts
            </button>
            <button onClick={runTest} disabled={busy !== null} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-primary text-[13px] font-bold text-primary-foreground active:scale-[0.98] disabled:opacity-50">
              <Send className="h-4 w-4" /> Send test alert
            </button>
          </div>
          <button onClick={() => navigate('notifications')} className="flex min-h-[56px] w-full items-center gap-3.5 rounded-[20px] border border-border bg-card px-4 py-3 text-left shadow-card active:scale-[0.99]">
            <Bell className="h-5 w-5 flex-shrink-0 text-primary" />
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-semibold text-foreground">Open notification inbox</span>
              <span className="mt-0.5 block text-[12px] text-muted-foreground">{unread} unread · {total} total</span>
            </span>
            <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
          </button>
        </section>

        <section className="space-y-2.5">
          <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Still stuck?</h2>
          <button onClick={() => navigate('contact')} className="flex min-h-[56px] w-full items-center gap-3.5 rounded-[20px] border border-border bg-card px-4 py-3 text-left shadow-card active:scale-[0.99]">
            <MessageSquare className="h-5 w-5 flex-shrink-0 text-primary" />
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-semibold text-foreground">Contact us</span>
              <span className="mt-0.5 block text-[12px] text-muted-foreground">Tell us what you expected to see</span>
            </span>
            <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
          </button>
        </section>
      </div>
    </div>
  )
}
