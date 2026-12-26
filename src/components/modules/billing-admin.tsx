'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Ban, Check, Crown, Mail, History, RefreshCw, Search, ShieldCheck, SlidersHorizontal, X } from 'lucide-react'
import { FEATURE_CATALOG } from '@/lib/billing/catalog'
import { FEATURE_KEYS, type FeatureKey } from '@/lib/billing/types'
import { billingRequest } from '@/lib/billing/client'
import { PageHeader } from '@/components/ui/page-header'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { useToast } from '@/components/ui/toast-notification'
import { useConfirm } from '@/components/ui/use-confirm'

interface Customer {
  userId: string
  email?: string
  planCode: 'free' | 'plus' | 'pro'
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

interface AccessGrant {
  id: string
  email: string
  planCode: 'plus' | 'pro'
  durationDays: number | null
  reason: string
  createdAt: string
  claimedAt?: string
  expiresAt?: string
  state: 'waiting' | 'active' | 'expired' | 'revoked'
}
type GrantDuration = '7' | '14' | '30' | 'none'
const GRANT_STATE_LABEL: Record<AccessGrant['state'], string> = {
  waiting: 'Waiting for sign-in',
  active: 'Active',
  expired: 'Expired',
  revoked: 'Removed',
}
interface AdminData {
  grants: AccessGrant[]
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
  const [data, setData] = useState<AdminData>({ grants: [], customers: [], events: [], overrides: [] })
  const [tab, setTab] = useState<'access' | 'customers' | 'events' | 'overrides'>('access')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Customer | null>(null)
  const [expires, setExpires] = useState(dateInput(30))
  const [grantPlan, setGrantPlan] = useState<'plus' | 'pro'>('pro')
  const [reason, setReason] = useState('Promotional access')
  const [featureKey, setFeatureKey] = useState<FeatureKey>('advanced_analytics')
  const [allowed, setAllowed] = useState(true)
  const [limitValue, setLimitValue] = useState('')
  const [loading, setLoading] = useState(true)
  const { confirm, dialog } = useConfirm()
  const [grantEmail, setGrantEmail] = useState('')
  const [grantTier, setGrantTier] = useState<'plus' | 'pro'>('plus')
  const [grantDuration, setGrantDuration] = useState<GrantDuration>('30')
  const [grantReason, setGrantReason] = useState('Complimentary access')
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

  const assignPlan = async () => {
    if (!selected) return
    await mutate({
      action: 'assign_plan',
      userId: selected.userId,
      planCode: grantPlan,
      // Empty date = no expiry (creator or complimentary account).
      ...(expires ? { endsAt: endOfDay(expires) } : {}),
      reason,
    }, expires ? `${grantPlan === 'pro' ? 'Pro' : 'Plus'} access assigned until ${expires}.` : `${grantPlan === 'pro' ? 'Pro' : 'Plus'} access assigned with no expiry.`)
  }

  const removeManual = async () => {
    if (!selected) return
    await mutate({ action: 'remove_manual_plan', userId: selected.userId, reason }, 'Complimentary access removed.')
  }

  const grantAccess = async () => {
    const email = grantEmail.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showToast('Enter a valid email address.', 'error')
      return
    }
    setBusy(true)
    try {
      const result = await billingRequest<{ claimed: boolean }>('/admin', {
        method: 'POST',
        body: JSON.stringify({
          action: 'grant_access',
          email,
          planCode: grantTier,
          durationDays: grantDuration === 'none' ? null : Number(grantDuration),
          reason: grantReason,
        }),
      })
      setGrantEmail('')
      await load()
      showToast(
        result.claimed
          ? `${email} already has an account. ${grantTier === 'pro' ? 'Pro' : 'Plus'} is active now.`
          : `Saved. ${grantTier === 'pro' ? 'Pro' : 'Plus'} starts when ${email} signs in.`,
        'success',
      )
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : 'Could not give access.', 'error')
    } finally {
      setBusy(false)
    }
  }
  const revokeGrant = async (grant: AccessGrant) => {
    const ok = await confirm({
      title: 'Remove this access?',
      message: grant.state === 'waiting'
        ? `${grant.email} will no longer get ${grant.planCode === 'pro' ? 'Pro' : 'Plus'} when they sign in.`
        : `${grant.email} loses ${grant.planCode === 'pro' ? 'Pro' : 'Plus'} straight away. Their data is not deleted.`,
      confirmLabel: 'Remove access',
    })
    if (!ok) return
    await mutate({ action: 'revoke_grant', grantId: grant.id, reason: 'Removed by administrator' }, 'Access removed.')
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
          { value: 'access', label: 'Give access' },
          { value: 'customers', label: 'Customers' },
          { value: 'events', label: 'Events' },
          { value: 'overrides', label: 'Overrides' },
        ]}
        ariaLabel="Billing administration section"
        size="sm"
      />

      {loading ? (
        <div className="flex min-h-40 items-center justify-center"><RefreshCw className="h-5 w-5 animate-spin text-primary" /></div>
      ) : tab === 'access' ? (
        <section className="space-y-4">
          <div className="space-y-3 rounded-[22px] border border-border bg-card p-4 shadow-card">
            <div className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-primary" aria-hidden="true" />
              <h2 className="text-[15px] font-bold text-foreground">Give access to an email</h2>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              The person signs in with this email and the plan turns on by itself. The days start from their first sign-in. No payment is taken.
            </p>
            <input
              type="email"
              inputMode="email"
              autoComplete="off"
              value={grantEmail}
              onChange={(event) => setGrantEmail(event.target.value)}
              placeholder="name@gmail.com"
              aria-label="Email address"
              className="h-11 w-full rounded-2xl border border-border bg-background px-3 text-[14px] text-foreground outline-none focus:ring-2 focus:ring-primary/30"
            />
            <SegmentedControl
              value={grantTier}
              onChange={setGrantTier}
              options={[{ value: 'plus', label: 'Plus' }, { value: 'pro', label: 'Pro' }]}
              ariaLabel="Plan to give"
              size="sm"
            />
            <SegmentedControl
              value={grantDuration}
              onChange={setGrantDuration}
              options={[
                { value: '7', label: '7 days' },
                { value: '14', label: '14 days' },
                { value: '30', label: '30 days' },
                { value: 'none', label: 'No expiry' },
              ]}
              ariaLabel="How long"
              size="sm"
            />
            <input
              value={grantReason}
              onChange={(event) => setGrantReason(event.target.value)}
              aria-label="Reason"
              placeholder="Reason (kept in the audit log)"
              className="h-11 w-full rounded-2xl border border-border bg-background px-3 text-[13px] text-foreground outline-none focus:ring-2 focus:ring-primary/30"
            />
            <button
              type="button"
              disabled={busy || !grantEmail.trim() || grantReason.trim().length < 3}
              onClick={() => void grantAccess()}
              className="min-h-11 w-full rounded-2xl bg-primary px-4 text-[14px] font-bold text-primary-foreground disabled:opacity-50"
            >
              Give {grantTier === 'pro' ? 'Pro' : 'Plus'} {grantDuration === 'none' ? 'with no expiry' : `for ${grantDuration} days`}
            </button>
          </div>
          <div className="overflow-hidden rounded-[22px] border border-border bg-card shadow-card">
            {data.grants.length === 0 ? (
              <p className="p-6 text-center text-[12px] text-muted-foreground">No access given yet.</p>
            ) : data.grants.map((grant, index) => (
              <div key={grant.id} className={`flex items-center gap-3 px-4 py-3 ${index < data.grants.length - 1 ? 'border-b border-border' : ''}`}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-semibold text-foreground">{grant.email}</p>
                  <p className="truncate text-[10px] text-muted-foreground">
                    {grant.planCode === 'pro' ? 'Pro' : 'Plus'} · {grant.durationDays === null ? 'no expiry' : `${grant.durationDays} days`} · {GRANT_STATE_LABEL[grant.state]}
                    {grant.state === 'active' && grant.expiresAt ? ` until ${new Date(grant.expiresAt).toLocaleDateString()}` : ''}
                  </p>
                </div>
                {(grant.state === 'waiting' || grant.state === 'active') && (
                  <button type="button" onClick={() => void revokeGrant(grant)} aria-label={`Remove access for ${grant.email}`} className="flex h-10 w-10 items-center justify-center rounded-xl text-destructive">
                    <Ban className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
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
                <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${customer.planCode !== 'free' ? 'bg-primary/10 text-primary' : 'bg-secondary text-muted-foreground'}`}>
                  {customer.planCode !== 'free' ? <Crown className="h-5 w-5" /> : <ShieldCheck className="h-5 w-5" />}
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
              <label className="block text-[11px] font-semibold text-muted-foreground">Plan to give
                <select value={grantPlan} onChange={(event) => setGrantPlan(event.target.value as 'plus' | 'pro')} className="mt-1.5 h-11 w-full rounded-2xl border border-border bg-background px-3 text-[13px] text-foreground">
                  <option value="pro">Pro</option>
                  <option value="plus">Plus</option>
                </select>
              </label>
              <label className="block text-[11px] font-semibold text-muted-foreground">Access expiry (leave empty for no expiry)
                <input type="date" value={expires} min={new Date().toISOString().slice(0, 10)} onChange={(event) => setExpires(event.target.value)} className="mt-1.5 h-11 w-full rounded-2xl border border-border bg-background px-3 text-[13px] text-foreground" />
              </label>
              <label className="block text-[11px] font-semibold text-muted-foreground">Reason
                <input value={reason} onChange={(event) => setReason(event.target.value)} className="mt-1.5 h-11 w-full rounded-2xl border border-border bg-background px-3 text-[13px] text-foreground" />
              </label>

              <div className="grid grid-cols-2 gap-2.5">
                <button type="button" disabled={busy || reason.trim().length < 3} onClick={() => void assignPlan()} className="min-h-11 rounded-2xl bg-primary px-3 text-[12px] font-bold text-primary-foreground disabled:opacity-50">Give access</button>
                <button type="button" disabled={busy || reason.trim().length < 3} onClick={() => void removeManual()} className="min-h-11 rounded-2xl border border-border px-3 text-[12px] font-semibold text-foreground disabled:opacity-50">Remove free access</button>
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
      {dialog}
    </div>
  )
}
