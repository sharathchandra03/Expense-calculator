'use client'
import React, { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AlertTriangle, CheckCircle2, LockKeyhole } from 'lucide-react'
import { db } from '@/db/schema'
import { ownMoney } from '@/services/AccountBalanceService'
import { buildForecast, collectForecastEvents, addDays } from '@/lib/cash-flow-forecast'
import { localDateKey } from '@/lib/planned-payment-schedule'
import { getAppConfig } from '@/lib/app-config'
import { useBalanceVisibility } from '@/lib/balance-visibility'
import { useSubscription } from '@/providers/SubscriptionProvider'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { formatCurrency, cn } from '@/lib/utils'

type Horizon = '30' | '90'
const HIDDEN = '••••'

const dayLabel = (key: string) => new Date(`${key}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

export function ForecastCard({ onUpgrade }: { onUpgrade?: () => void }) {
  const { can } = useSubscription()
  const longRange = can('advanced_insights')
  const { showBalance } = useBalanceVisibility()
  const [horizon, setHorizon] = useState<Horizon>('30')

  const plannedPayments = useLiveQuery(() => db.plannedPayments.toArray(), [])
  const bills = useLiveQuery(() => db.bills.toArray(), [])
  const subscriptions = useLiveQuery(() => db.subscriptions.toArray(), [])
  const accounts = useLiveQuery(() => db.accounts.toArray(), [])

  const days = horizon === '90' && longRange ? 90 : 30
  const ready = [plannedPayments, bills, subscriptions, accounts].every(Array.isArray)

  const forecast = useMemo(() => {
    if (!ready) return null
    const from = localDateKey()
    const events = collectForecastEvents(
      { plannedPayments: plannedPayments!, bills: bills!, subscriptions: subscriptions! },
      from, addDays(from, days - 1),
    )
    return buildForecast(ownMoney(accounts!), events, from, days)
  }, [ready, plannedPayments, bills, subscriptions, accounts, days])

  if (!forecast) return null
  const visible = !getAppConfig().accountBalanceLock || showBalance
  const money = (n: number) => (visible ? formatCurrency(n) : HIDDEN)
  const upcoming = forecast.days.flatMap(d => d.events).slice(0, 4)
  const short = forecast.firstShortfall

  return (
    <section aria-label="Cash-flow forecast" className="rounded-[1.6rem] border border-border/70 bg-card p-5 shadow-card">
      <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Cash-flow forecast</p>
      <div className="mt-3">
        <SegmentedControl
          ariaLabel="Forecast length"
          value={horizon}
          onChange={(v) => {
            if (v === '90' && !longRange) { onUpgrade?.(); return }
            setHorizon(v)
          }}
          options={[
            { value: '30', label: '30 days' },
            { value: '90', label: <span className="flex items-center gap-1">90 days{!longRange && <LockKeyhole className="h-3 w-3" aria-label="Plus feature" />}</span> },
          ]}
        />
      </div>

      <div className={cn('mt-3 flex items-start gap-2.5 rounded-2xl px-3.5 py-3', short ? 'bg-red-500/10' : 'bg-emerald-500/10')}>
        {short
          ? <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-red-600" aria-hidden="true" />
          : <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0 text-emerald-600" aria-hidden="true" />}
        <p className="text-[13px] font-medium text-foreground">
          {short
            ? `Your cash, bank and wallet money may run out on ${dayLabel(short.date)}.${visible ? ` It would be ${formatCurrency(short.balance)}.` : ''}`
            : `Your money covers everything planned in the next ${days} days.`}
        </p>
      </div>

      <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-secondary/60 px-2 py-2.5">
          <dt className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Now</dt>
          <dd className="mt-0.5 text-[13px] font-bold text-foreground">{money(forecast.startBalance)}</dd>
        </div>
        <div className="rounded-xl bg-secondary/60 px-2 py-2.5">
          <dt className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Lowest</dt>
          <dd className={cn('mt-0.5 text-[13px] font-bold', forecast.lowest.balance < 0 ? 'text-negative' : 'text-foreground')}>{money(forecast.lowest.balance)}</dd>
        </div>
        <div className="rounded-xl bg-secondary/60 px-2 py-2.5">
          <dt className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">In {days} days</dt>
          <dd className="mt-0.5 text-[13px] font-bold text-foreground">{money(forecast.endBalance)}</dd>
        </div>
      </dl>

      {upcoming.length > 0 ? (
        <ul className="mt-3 space-y-1.5">
          {upcoming.map((e, i) => (
            <li key={`${e.date}-${e.label}-${i}`} className="flex items-center justify-between gap-3 text-[12px]">
              <span className="min-w-0 truncate text-muted-foreground"><span className="font-semibold text-foreground">{dayLabel(e.date)}</span> · {e.label}</span>
              <span className={cn('flex-shrink-0 font-semibold', e.amount < 0 ? 'text-negative' : 'text-positive')}>{`${e.amount < 0 ? '-' : '+'}${formatCurrency(Math.abs(e.amount))}`}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-[12px] text-muted-foreground">Nothing planned, due or renewing in this period. Add planned payments, bills or subscriptions to see them here.</p>
      )}
      <p className="mt-3 text-[11px] leading-snug text-muted-foreground">Uses cash, bank and wallet balances. Card spending is counted when you pay the card bill.</p>
    </section>
  )
}
