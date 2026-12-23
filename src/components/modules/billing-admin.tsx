'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Crown, History, RefreshCw, Search, ShieldCheck, SlidersHorizontal, X } from 'lucide-react'
import { FEATURE_CATALOG } from '@/lib/billing/catalog'
import { FEATURE_KEYS, type FeatureKey } from '@/lib/billing/types'
import { billingRequest } from '@/lib/billing/client'
import { PageHeader } from '@/components/ui/page-header'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { useToast } from '@/components/ui/toast-notification'

interface Customer {
  userId: string
  email?: string
  planCode: 'free' | 'plus'
  status?: string
  provider?: string
  currentPeriodEndsAt?: string
  cancelAtPeriodEnd: boolean
}

interface BillingEvent {
  id: string
  eventType: string
  status: string
  detail?: string
  receivedAt: string
  processedAt?: string
}

interface Override {
  id: string
  userId: string
  featureKey: FeatureKey
  allowed: boolean
  limitValue?: number
  endsAt?: string
  reason: string
  createdAt: string
  revokedAt?: string
}

interface AdminData {
  customers: Customer[]
  events: BillingEvent[]
  overrides: Override[]
}

function dateInput(days: number) {
  const date = new Date(Date.now() + days * 86400000)
  return date.toISOString().slice(0, 10)
}

function endOfDay(value: string): string {
  return new Date(`${value}T23:59:59.999Z`).toISOString()
}

export function BillingAdmin() {
  const { showToast } = useToast()
  const [data, setData] = useState<AdminData>({ customers: [], events: [], overrides: [] })
  const [tab, setTab] = useState<'customers' | 'events' | 'overrides'>('customers')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Customer | null>(null)
  const [expires, setExpires] = useState(dateInput(30))
  const [reason, setReason] = useState('Promotional access')
  const [featureKey, setFeatureKey] = useState<FeatureKey>('advanced_analytics')
  const [allowed, setAllowed] = useState(true)
  const [limitValue, setLimitValue] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setData(await billingRequest<AdminData>('/admin'))
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : 'Could not load billing administration.', 'error')
    } finally {
      setLoading(false)
    }
  }, [showToast])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  const customers = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return data.customers
    return data.customers.filter((customer) =>
      customer.userId.toLowerCase().includes(needle)
      || customer.email?.toLowerCase().includes(needle),
    )
  }, [data.customers, query])

  const mutate = async (body: Record<string, unknown>, success: string) => {
    setBusy(true)
    try {
      await billingRequest('/admin', { method: 'POST', body: JSON.stringify(body) })
      await load()
      showToast(success, 'success')
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : 'Administrative change failed.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const assignPlus = async () => {
    if (!selected) return
    await mutate({
      action: 'assign_plus',
      userId: selected.userId,
      endsAt: endOfDay(expires),
      reason,
    }, 'Temporary Plus access assigned.')
  }

  const removeManual = async () => {
    if (!selected) return
    await mutate({ action: 'remove_manual_plus', userId: selected.userId, reason }, 'Manual Plus access removed.')
  }

  const createOverride = async () => {
    if (!selected) return
    await mutate({
      action: 'create_override',
      userId: selected.userId,
      featureKey,
      allowed,
      limitValue: limitValue === '' ? undefined : Number(limitValue),
      endsAt: expires ? endOfDay(expires) : undefined,
      reason,
    }, 'Entitlement override created.')
  }

  return (
    <div className="space-y-5 pb-8">
      <PageHeader title="Billing administration" subtitle="Server-authorized plans, events and overrides" />

      <div className="rounded-2xl border border-amber-500/20 bg-amber-500/10 p-3 text-[11px] leading-relaxed text-amber-800 dark:text-amber-200">
        Every change is written to the billing audit log. Provider subscriptions should be changed through the provider lifecycle, not by manual grants.
      </div>

      <SegmentedControl
        value={tab}
        onChange={setTab}
        options={[
          { value: 'customers', label: 'Customers' },
          { value: 'events', label: 'Events' },
          { value: 'overrides', label: 'Overrides' },
        ]}
        ariaLabel="Billing administration section"
        size="sm"
      />

      {loading ? (
        <div className="flex min-h-40 items-center justify-center"><RefreshCw className="h-5 w-5 animate-spin text-primary" /></div>
      ) : tab === 'customers' ? (
        <section className="space-y-3">
          <div className="relative">
            <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search email or user ID"
              className="h-11 w-full rounded-2xl border border-border bg-card pl-10 pr-4 text-[13px] text-foreground outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>
          <div className="overflow-hidden rounded-[22px] border border-border bg-card shadow-card">
            {customers.length === 0 ? (
              <p className="p-6 text-center text-[12px] text-muted-foreground">No billing customers found.</p>
            ) : customers.map((customer, index) => (
              <button
                key={customer.userId}
                type="button"
                onClick={() => setSelected(customer)}
                className={`flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left hover:bg-secondary/50 ${index < customers.length - 1 ? 'border-b border-border' : ''}`}
              >
                <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${customer.planCode === 'plus' ? 'bg-primary/10 text-primary' : 'bg-secondary text-muted-foreground'}`}>
                  {customer.planCode === 'plus' ? <Crown className="h-5 w-5" /> : <ShieldCheck className="h-5 w-5" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold text-foreground">{customer.email ?? customer.userId}</span>
                  <span className="block truncate text-[10px] text-muted-foreground">{customer.planCode} · {customer.status ?? 'no subscription'} · {customer.provider ?? 'none'}</span>
                </span>
                <span className="text-[10px] text-muted-foreground">{customer.currentPeriodEndsAt ? new Date(customer.currentPeriodEndsAt).toLocaleDateString() : '—'}</span>
              </button>
            ))}
          </div>
        </section>
      ) : tab === 'events' ? (
        <section className="overflow-hidden rounded-[22px] border border-border bg-card shadow-card">
          {data.events.length === 0 ? <p className="p-6 text-center text-[12px] text-muted-foreground">No webhook events.</p> : data.events.map((event, index) => (
            <div key={event.id} className={`px-4 py-3 ${index < data.events.length - 1 ? 'border-b border-border' : ''}`}>
              <div className="flex items-center justify-between gap-3">
                <p className="truncate text-[12px] font-semibold text-foreground">{event.eventType}</p>
                <span className={`rounded-full px-2 py-0.5 text-[9px] font-bold ${event.status === 'processed' ? 'bg-emerald-500/10 text-emerald-600' : event.status === 'failed' ? 'bg-red-500/10 text-red-500' : 'bg-secondary text-muted-foreground'}`}>{event.status}</span>
              </div>
              <p className="mt-1 text-[10px] text-muted-foreground">{new Date(event.receivedAt).toLocaleString()}{event.detail ? ` · ${event.detail}` : ''}</p>
            </div>
          ))}
        </section>
      ) : (
        <section className="overflow-hidden rounded-[22px] border border-border bg-card shadow-card">
          {data.overrides.length === 0 ? <p className="p-6 text-center text-[12px] text-muted-foreground">No entitlement overrides.</p> : data.overrides.map((override, index) => (
            <div key={override.id} className={`px-4 py-3 ${index < data.overrides.length - 1 ? 'border-b border-border' : ''}`}>
              <div className="flex items-start gap-3">
                <span className={`mt-0.5 flex h-8 w-8 items-center justify-center rounded-lg ${override.allowed ? 'bg-emerald-500/10 text-emerald-600' : 'bg-red-500/10 text-red-500'}`}>
                  {override.allowed ? <Check className="h-4 w-4" /> : <X className="h-4 w-4" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12px] font-semibold text-foreground">{FEATURE_CATALOG[override.featureKey].label}</p>
                  <p className="truncate text-[10px] text-muted-foreground">{override.userId}</p>
                  <p className="mt-1 text-[10px] text-muted-foreground">{override.reason}{override.endsAt ? ` · until ${new Date(override.endsAt).toLocaleDateString()}` : ''}</p>
                </div>
                {!override.revokedAt && (
                  <button
                    type="button"
                    onClick={() => void mutate({ action: 'revoke_override', overrideId: override.id, reason: 'Revoked from billing administration' }, 'Override revoked.')}
                    className="min-h-9 rounded-xl border border-border px-3 text-[10px] font-semibold text-foreground"
                  >Revoke</button>
                )}
              </div>
            </div>
          ))}
        </section>
      )}

      {selected && (
        <div className="fixed inset-0 z-[9000] flex items-end bg-black/55" onClick={() => setSelected(null)}>
          <div role="dialog" aria-modal="true" aria-label="Manage customer billing" onClick={(event) => event.stopPropagation()} className="max-h-[90vh] w-full overflow-y-auto rounded-t-[28px] bg-card p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-primary">Manage customer</p>
                <h2 className="mt-1 truncate text-[17px] font-bold text-foreground">{selected.email ?? selected.userId}</h2>
                <p className="mt-1 break-all text-[10px] text-muted-foreground">{selected.userId}</p>
              </div>
              <button type="button" onClick={() => setSelected(null)} aria-label="Close" className="flex h-11 w-11 items-center justify-center rounded-full bg-secondary"><X className="h-4 w-4" /></button>
            </div>

            <div className="mt-5 space-y-4">
              <label className="block text-[11px] font-semibold text-muted-foreground">Access expiry
                <input type="date" value={expires} min={new Date().toISOString().slice(0, 10)} onChange={(event) => setExpires(event.target.value)} className="mt-1.5 h-11 w-full rounded-2xl border border-border bg-background px-3 text-[13px] text-foreground" />
              </label>
              <label className="block text-[11px] font-semibold text-muted-foreground">Reason
                <input value={reason} onChange={(event) => setReason(event.target.value)} className="mt-1.5 h-11 w-full rounded-2xl border border-border bg-background px-3 text-[13px] text-foreground" />
              </label>

              <div className="grid grid-cols-2 gap-2.5">
                <button type="button" disabled={busy || !expires || reason.trim().length < 3} onClick={() => void assignPlus()} className="min-h-11 rounded-2xl bg-primary px-3 text-[12px] font-bold text-primary-foreground disabled:opacity-50">Assign Plus</button>
                <button type="button" disabled={busy || reason.trim().length < 3} onClick={() => void removeManual()} className="min-h-11 rounded-2xl border border-border px-3 text-[12px] font-semibold text-foreground disabled:opacity-50">Remove manual Plus</button>
              </div>

              <div className="border-t border-border pt-4">
                <div className="mb-3 flex items-center gap-2"><SlidersHorizontal className="h-4 w-4 text-primary" /><h3 className="text-[13px] font-bold text-foreground">Feature override</h3></div>
                <select value={featureKey} onChange={(event) => setFeatureKey(event.target.value as FeatureKey)} className="h-11 w-full rounded-2xl border border-border bg-background px-3 text-[12px] text-foreground">
                  {FEATURE_KEYS.map((key) => <option key={key} value={key}>{FEATURE_CATALOG[key].label}</option>)}
                </select>
                <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                  <button type="button" onClick={() => setAllowed(true)} className={`min-h-10 rounded-xl border text-[11px] font-semibold ${allowed ? 'border-emerald-500 bg-emerald-500/10 text-emerald-600' : 'border-border text-muted-foreground'}`}>Allow</button>
                  <button type="button" onClick={() => setAllowed(false)} className={`min-h-10 rounded-xl border text-[11px] font-semibold ${!allowed ? 'border-red-500 bg-red-500/10 text-red-500' : 'border-border text-muted-foreground'}`}>Deny</button>
                </div>
                <input inputMode="numeric" value={limitValue} onChange={(event) => setLimitValue(event.target.value.replace(/\D/g, ''))} placeholder="Optional custom usage limit" className="mt-2.5 h-11 w-full rounded-2xl border border-border bg-background px-3 text-[12px] text-foreground" />
                <button type="button" disabled={busy || reason.trim().length < 3} onClick={() => void createOverride()} className="mt-3 min-h-11 w-full rounded-2xl bg-foreground px-3 text-[12px] font-bold text-background disabled:opacity-50">Create override</button>
              </div>
            </div>
          </div>
        </div>
      )}

      <button type="button" onClick={() => void load()} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl border border-border text-[12px] font-semibold text-muted-foreground">
        <History className="h-4 w-4" /> Refresh administration
      </button>
    </div>
  )
}
