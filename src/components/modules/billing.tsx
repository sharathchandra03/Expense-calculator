'use client'

import { HeroStars } from '@/components/ui/hero-stars'
import { useState } from 'react'
import {
  ArrowUpRight, Check, Clock3, Cloud, Crown, History, Landmark, LockKeyhole,
  ReceiptText, RefreshCw, ShieldCheck, Sparkles, X,
} from 'lucide-react'
import { FEATURE_CATALOG, PLAN_CATALOG, PLAN_ORDER, annualSaving } from '@/lib/billing/catalog'
import type { BillingPeriod, FeatureKey, PaidPlanCode } from '@/lib/billing/types'
import { BillingApiError, billingRequest } from '@/lib/billing/client'
import { useSubscription } from '@/providers/SubscriptionProvider'
import { useAuth } from '@/providers/AuthProvider'
import { useToast } from '@/components/ui/toast-notification'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { PageHeader } from '@/components/ui/page-header'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { isOperatorEmail } from '@/lib/admin-config'
import type { TabType } from '@/components/layout/bottom-nav'

interface BillingProps {
  onNavigateToTab?: (tab: TabType) => void
}

type CheckoutResponse = {
  keyId: string
  subscriptionId: string
  planCode: PaidPlanCode
  billingPeriod: BillingPeriod
  price: { amount: number; currency: string }
}

const comparisonFeatures: FeatureKey[] = [
  'core_tracking',
  'basic_analytics',
  'cloud_sync',
  'automation_rules',
  'advanced_analytics',
  'advanced_insights',
  'advanced_export',
  'bank_sync',
]
function loadRazorpay(): Promise<void> {
  if (window.Razorpay) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-pennyflow-razorpay]')
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true })
      existing.addEventListener('error', () => reject(new Error('Could not load secure checkout.')), { once: true })
      return
    }
    const script = document.createElement('script')
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    script.async = true
    script.dataset.pennyflowRazorpay = 'true'
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Could not load secure checkout.'))
    document.head.appendChild(script)
  })
}

function formatDate(value?: string) {
  if (!value) return '—'
  return new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

function statusLabel(status?: string) {
  if (!status) return 'Free'
  return status.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
}

export function Billing({ onNavigateToTab }: BillingProps) {
  const { summary, loading, error, refresh } = useSubscription()
  const { user, signInWithGoogle } = useAuth()
  const { showToast } = useToast()
  const [period, setPeriod] = useState<BillingPeriod>('annual')
  const [busy, setBusy] = useState<'trial' | 'checkout' | 'cancel' | null>(null)
  const [busyPlan, setBusyPlan] = useState<PaidPlanCode | null>(null)
  const [showCancel, setShowCancel] = useState(false)
  const isOperator = isOperatorEmail(user?.email)

  const startTrial = async () => {
    if (!user) {
      const result = await signInWithGoogle()
      if (result.error) showToast(result.error, 'error')
      return
    }
    setBusy('trial')
    try {
      await billingRequest('/trial', { method: 'POST', body: '{}' })
      await refresh()
      showToast('Your 14-day Plus trial is active.', 'success')
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : 'Could not start the trial.', 'error')
    } finally {
      setBusy(null)
    }
  }

  const openCheckout = async (planCode: PaidPlanCode) => {
    if (!user) {
      const result = await signInWithGoogle()
      if (result.error) showToast(result.error, 'error')
      return
    }
    if (!summary.configured) {
      showToast('Secure checkout is not configured in this environment yet.', 'info')
      return
    }

    setBusy('checkout')
    setBusyPlan(planCode)
    try {
      const checkout = await billingRequest<CheckoutResponse>('/checkout', {
        method: 'POST',
        body: JSON.stringify({ planCode, billingPeriod: period }),
      })
      await loadRazorpay()
      if (!window.Razorpay) throw new Error('Secure checkout did not load.')

      const instance = new window.Razorpay({
        key: checkout.keyId,
        subscription_id: checkout.subscriptionId,
        name: 'PennyFlow',
        description: `${PLAN_CATALOG[planCode].name} · ${period === 'annual' ? 'Yearly' : 'Monthly'}`,
        image: '/app-assets/pennyflow-logo.png',
        prefill: {
          email: user.email ?? undefined,
          name: typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : undefined,
        },
        theme: { color: '#6d5efc' },
        handler: async (response) => {
          try {
            const verified = await billingRequest<{ verified: boolean; active: boolean; message: string }>('/verify', {
              method: 'POST',
              body: JSON.stringify({
                razorpayPaymentId: response.razorpay_payment_id,
                razorpaySubscriptionId: response.razorpay_subscription_id,
                razorpaySignature: response.razorpay_signature,
              }),
            })
            await refresh()
            showToast(verified.message, verified.active ? 'success' : 'info')
            if (!verified.active) {
              // Webhooks are the authority; poll briefly instead of trusting the browser.
              for (let attempt = 0; attempt < 6; attempt += 1) {
                await new Promise(resolve => setTimeout(resolve, 3000))
                await refresh()
              }
            }
          } catch (caught) {
            showToast(caught instanceof Error ? caught.message : 'Payment verification failed.', 'error')
          } finally {
            setBusy(null)
            setBusyPlan(null)
          }
        },
        modal: { ondismiss: () => { setBusy(null); setBusyPlan(null) } },
      })
      instance.on('payment.failed', () => {
        showToast('Payment was not completed. No paid access was activated.', 'error')
        setBusy(null)
        setBusyPlan(null)
      })
      instance.open()
    } catch (caught) {
      const message = caught instanceof BillingApiError || caught instanceof Error
        ? caught.message
        : 'Could not open checkout.'
      showToast(message, 'error')
      setBusy(null)
    }
  }

  const cancel = async () => {
    setShowCancel(false)
    setBusy('cancel')
    try {
      const result = await billingRequest<{ currentPeriodEndsAt?: string }>('/manage', {
        method: 'POST',
        body: JSON.stringify({ action: 'cancel', atPeriodEnd: true }),
      })
      await refresh()
      showToast(
        result.currentPeriodEndsAt
          ? `Renewal cancelled. ${summary.planName} stays active until ${formatDate(result.currentPeriodEndsAt)}.`
          : 'Renewal cancelled.',
        'success',
      )
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : 'Could not cancel renewal.', 'error')
    } finally {
      setBusy(null)
    }
  }

  const sub = summary.subscription
  const complimentary = sub?.provider === 'manual' && sub.status === 'active'
  const neverExpires = complimentary && !sub?.currentPeriodEndsAt
  const managed = summary.managedSubscription
  const cancelAvailable = Boolean(managed)
    && !managed?.cancelAtPeriodEnd
    && ['active', 'trialing', 'past_due', 'authenticated'].includes(managed?.status ?? '')

  return (
    <div className="space-y-6 pb-8">
      <PageHeader title="Plan & billing" subtitle="Clear access, limits and renewal details" />

      {user && summary.serverStorage === false && (
        <div role="alert" className="rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-[12px] leading-relaxed text-red-700 dark:text-red-300">
          <strong>Your plan could not be read from the server.</strong> The screen is showing the Free default until this is fixed.
        </div>
      )}
      {!summary.enforcementEnabled && (
        <div className="rounded-2xl border border-amber-500/20 bg-amber-500/10 p-4 text-[12px] leading-relaxed text-amber-800 dark:text-amber-200">
          <strong>Billing rollout is not enforced.</strong> Existing app access remains open, and PennyFlow will not simulate a successful payment.
        </div>
      )}
      {summary.mode === 'test' && (
        <div className="rounded-2xl border border-sky-500/20 bg-sky-500/10 p-3 text-center text-[12px] font-semibold text-sky-700 dark:text-sky-300">
          Razorpay test mode. No live charge can be taken.
        </div>
      )}

      <section className="relative isolate overflow-hidden rounded-[26px] bg-gradient-to-br from-[#7c6ffd] via-[#6d5efc] to-[#4c3fd6] p-5 text-white shadow-[0_18px_45px_-24px_rgba(76,63,214,0.8)]">
        <HeroStars />
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/70">Current plan</p>
            <h2 className="mt-2 text-[28px] font-bold tracking-tight">{summary.planName}</h2>
            <p className="mt-1 text-[12px] text-white/75">{complimentary ? 'Complimentary access · no payment needed' : statusLabel(summary.subscription?.status)}</p>
          </div>
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/20">
            {summary.planCode !== 'free' ? <Crown className="h-6 w-6" /> : <ShieldCheck className="h-6 w-6" />}
          </span>
        </div>
        {neverExpires && (
          <div className="mt-5 flex items-center gap-2 rounded-2xl bg-black/10 px-3.5 py-3 text-[12px] text-white/85">
            <ShieldCheck className="h-4 w-4" /> This access never expires and is never charged.
          </div>
        )}
        {summary.subscription?.currentPeriodEndsAt && (
          <div className="mt-5 flex items-center gap-2 rounded-2xl bg-black/10 px-3.5 py-3 text-[12px] text-white/85">
            <Clock3 className="h-4 w-4" />
            {summary.subscription.cancelAtPeriodEnd || complimentary ? 'Access ends' : 'Renews'} {formatDate(summary.subscription.currentPeriodEndsAt)}
          </div>
        )}
        {loading && <p className="mt-4 flex items-center gap-2 text-[12px] text-white/75"><RefreshCw className="h-4 w-4 animate-spin" /> Refreshing plan…</p>}
        {error && <p className="mt-4 text-[12px] text-amber-100">{error}</p>}
      </section>

      {summary.entitlements.bank_sync_runs.limit !== undefined && summary.entitlements.bank_sync_runs.enabled && summary.entitlements.bank_sync_runs.limit > 0 && (
        <section className="rounded-[22px] border border-border bg-card p-4 shadow-card">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/10 text-sky-500"><RefreshCw className="h-5 w-5" /></span>
              <div>
                <h3 className="text-[14px] font-bold text-foreground">On-demand bank syncs</h3>
                <p className="text-[11px] text-muted-foreground">Resets {formatDate(summary.entitlements.bank_sync_runs.resetAt)}</p>
              </div>
            </div>
            <strong className="text-[13px] text-foreground">{summary.entitlements.bank_sync_runs.used ?? 0} / {summary.entitlements.bank_sync_runs.limit}</strong>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-primary transition-[width]"
              style={{ width: `${Math.min(100, ((summary.entitlements.bank_sync_runs.used ?? 0) / Math.max(1, summary.entitlements.bank_sync_runs.limit ?? 1)) * 100)}%` }}
            />
          </div>
        </section>
      )}

      {summary.planCode !== 'pro' && (
        <section className="space-y-4" aria-label="Choose a plan">
          <div className="px-1">
            <h2 className="text-[20px] font-bold tracking-tight text-foreground">
              {summary.planCode === 'free' ? 'Pick the plan that fits' : 'Want bank auto-import?'}
            </h2>
            <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
              Manual tracking, backup and CSV export stay free. Cancel any time. Your data is never deleted.
            </p>
          </div>
          <SegmentedControl
            value={period}
            onChange={setPeriod}
            options={[
              { value: 'monthly', label: 'Monthly' },
              { value: 'annual', label: `Yearly · Save ${Math.max(annualSaving('plus').percent, annualSaving('pro').percent)}%` },
            ]}
            ariaLabel="Billing period"
          />
          {PLAN_ORDER.map((code) => {
            const plan = PLAN_CATALOG[code]
            const isCurrent = summary.planCode === code
            const paid = code !== 'free'
            const saving = paid ? annualSaving(code as PaidPlanCode) : null
            const rank = PLAN_ORDER.indexOf(code)
            const currentRank = PLAN_ORDER.indexOf(summary.planCode)
            return (
              <article
                key={code}
                className={`relative overflow-hidden rounded-[26px] border bg-card p-5 shadow-card ${plan.highlight ? 'border-primary/50 ring-1 ring-primary/30' : 'border-border'}`}
              >
                {plan.badge && paid && (
                  <span className="absolute right-4 top-4 rounded-full bg-primary px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-primary-foreground">{plan.badge}</span>
                )}
                <h3 className="text-[18px] font-bold text-foreground">{plan.name}</h3>
                <p className="mt-0.5 pr-24 text-[12px] leading-relaxed text-muted-foreground">{plan.description}</p>
                <div className="mt-3 flex flex-wrap items-baseline gap-x-2">
                  {!paid ? (
                    <span className="text-[30px] font-bold tracking-tight text-foreground">₹0</span>
                  ) : period === 'annual' && saving ? (
                    <>
                      <span className="text-[30px] font-bold tracking-tight text-foreground">₹{Math.round(saving.perMonth)}</span>
                      <span className="text-[12px] text-muted-foreground">/month</span>
                      <span className="text-[12px] text-muted-foreground line-through">₹{plan.monthly.india.amount}</span>
                    </>
                  ) : (
                    <>
                      <span className="text-[30px] font-bold tracking-tight text-foreground">₹{plan.monthly.india.amount}</span>
                      <span className="text-[12px] text-muted-foreground">/month</span>
                    </>
                  )}
                </div>
                {paid && period === 'annual' && saving && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <span className="text-[12px] text-muted-foreground">₹{saving.annual} billed once a year</span>
                    <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-bold text-emerald-600">
                      Save ₹{saving.saved} · {saving.percent}% off
                    </span>
                  </div>
                )}
                {paid && period === 'monthly' && saving && (
                  <p className="mt-1.5 text-[12px] text-muted-foreground">
                    Pay yearly at ₹{saving.annual} and get {saving.monthsFree} months free.
                  </p>
                )}
                <ul className="mt-4 space-y-2">
                  {plan.perks.map((perk) => (
                    <li key={perk} className="flex items-start gap-2.5 text-[13px] text-foreground">
                      <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-emerald-500" aria-hidden="true" />
                      {perk}
                    </li>
                  ))}
                </ul>
                {isCurrent ? (
                  <p className="mt-5 rounded-2xl bg-secondary py-3 text-center text-[13px] font-semibold text-muted-foreground">Your current plan</p>
                ) : paid && rank > currentRank ? (
                  <button
                    type="button"
                    onClick={() => void openCheckout(code as PaidPlanCode)}
                    disabled={busy !== null}
                    className={`pf-cta ${code === 'pro' ? 'pf-cta-pro' : 'pf-cta-plus'} mt-5 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-[15px] font-bold disabled:opacity-70`}
                  >
                    {busy === 'checkout' && busyPlan === code
                      ? <RefreshCw className="h-[18px] w-[18px] animate-spin" aria-hidden="true" />
                      : code === 'pro'
                        ? <Crown className="pf-cta-crown pf-cta-icon h-[18px] w-[18px]" aria-hidden="true" />
                        : <Sparkles className="pf-cta-icon h-[18px] w-[18px]" aria-hidden="true" />}
                    <span>{user ? (summary.planCode === 'free' ? `Get ${plan.name}` : `Upgrade to ${plan.name}`) : 'Sign in to upgrade'}</span>
                    <ArrowUpRight className="pf-cta-icon h-4 w-4 opacity-90" aria-hidden="true" />
                  </button>
                ) : null}
              </article>
            )
          })}
          {summary.trialEligible && (
            <button
              type="button"
              onClick={() => void startTrial()}
              disabled={busy !== null}
              className="min-h-11 w-full rounded-2xl border border-border bg-background px-4 text-[13px] font-semibold text-foreground disabled:opacity-60"
            >
              {busy === 'trial' ? 'Starting trial…' : 'Try Plus free for 14 days. No card needed.'}
            </button>
          )}
          <p className="text-center text-[10px] leading-relaxed text-muted-foreground">Prices include taxes. Paid access starts only after the server verifies your payment.</p>
        </section>
      )}

      <section>
        <div className="mb-3 flex items-center justify-between px-1">
          <div>
            <h2 className="text-[16px] font-bold text-foreground">Compare access</h2>
            <p className="text-[11px] text-muted-foreground">The useful manual core stays free.</p>
          </div>
          <LockKeyhole className="h-4 w-4 text-muted-foreground" />
        </div>
        <div className="overflow-hidden rounded-[22px] border border-border bg-card shadow-card">
          <div className="grid grid-cols-[1fr_44px_44px_44px] border-b border-border bg-secondary/40 px-4 py-3 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            <span>Feature</span><span className="text-center">Free</span><span className="text-center text-primary">Plus</span><span className="text-center text-primary">Pro</span>
          </div>
          {comparisonFeatures.map((key, index) => (
            <div key={key} className={`grid min-h-12 grid-cols-[1fr_44px_44px_44px] items-center px-4 py-2.5 ${index < comparisonFeatures.length - 1 ? 'border-b border-border' : ''}`}>
              <span className="text-[12px] font-medium text-foreground">{FEATURE_CATALOG[key].label}</span>
              {PLAN_ORDER.map((code) => {
                const feature = PLAN_CATALOG[code].features[key]
                return (
                  <span key={code} className="flex justify-center text-[11px] font-semibold text-foreground">
                    {!feature.enabled
                      ? <X className="h-4 w-4 text-muted-foreground/50" />
                      : key === 'automation_rules' && feature.limit !== undefined
                        ? (feature.limit >= 200 ? '∞' : feature.limit)
                        : <Check className={`h-4 w-4 ${code === 'free' ? 'text-emerald-500' : 'text-primary'}`} />}
                  </span>
                )
              })}
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-center gap-2 px-1">
          <History className="h-4 w-4 text-muted-foreground" />
          <h2 className="text-[16px] font-bold text-foreground">Billing history</h2>
        </div>
        <div className="overflow-hidden rounded-[22px] border border-border bg-card shadow-card">
          {summary.payments.length === 0 ? (
            <div className="p-6 text-center">
              <ReceiptText className="mx-auto h-6 w-6 text-muted-foreground/60" />
              <p className="mt-2 text-[12px] text-muted-foreground">No verified payments yet.</p>
            </div>
          ) : summary.payments.map((payment, index) => (
            <div key={payment.id} className={`flex items-center justify-between px-4 py-3.5 ${index < summary.payments.length - 1 ? 'border-b border-border' : ''}`}>
              <div>
                <p className="text-[13px] font-semibold text-foreground">{payment.status.replaceAll('_', ' ')}</p>
                <p className="text-[10px] text-muted-foreground">{formatDate(payment.occurredAt)} · {payment.provider}</p>
              </div>
              <p className="text-[13px] font-bold text-foreground">{payment.currency} {payment.amount.toLocaleString()}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="grid grid-cols-2 gap-3">
        <div className="rounded-[20px] border border-border bg-card p-4">
          <Cloud className="h-5 w-5 text-primary" />
          <p className="mt-3 text-[12px] font-bold text-foreground">Data stays yours</p>
          <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">Downgrades never delete local financial history.</p>
        </div>
        <div className="rounded-[20px] border border-border bg-card p-4">
          <Landmark className="h-5 w-5 text-primary" />
          <p className="mt-3 text-[12px] font-bold text-foreground">Consent stays controllable</p>
          <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">You can revoke a bank consent even without Plus.</p>
        </div>
      </section>

      {cancelAvailable && (
        <button
          type="button"
          onClick={() => setShowCancel(true)}
          disabled={busy !== null}
          className="min-h-11 w-full rounded-2xl border border-red-500/20 bg-red-500/5 px-4 text-[13px] font-semibold text-red-500 disabled:opacity-60"
        >
          Cancel renewal
        </button>
      )}
      {summary.subscription?.cancelAtPeriodEnd && (
        <p className="rounded-2xl bg-secondary p-4 text-center text-[12px] text-muted-foreground">Renewal is cancelled. Your paid access continues through {formatDate(summary.subscription.currentPeriodEndsAt)}.</p>
      )}

      {(isOperator || summary.isAdmin) && onNavigateToTab && (
        <button
          type="button"
          onClick={() => onNavigateToTab('billingadmin')}
          className="pf-cta pf-cta-pro flex min-h-[60px] w-full items-center gap-3 rounded-2xl px-4 text-left"
        >
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-white/15 ring-1 ring-[#f6d889]/50">
            <ShieldCheck className="pf-cta-icon h-5 w-5 text-[#f6d889]" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-bold">Open billing administration</span>
            <span className="block text-[11px] font-medium text-white/75">Give access, manage plans and overrides</span>
          </span>
          <ArrowUpRight className="pf-cta-icon h-5 w-5 flex-shrink-0 opacity-90" aria-hidden="true" />
        </button>
      )}

      <ConfirmDialog
        isOpen={showCancel}
        title={`Cancel ${summary.planName} renewal?`}
        message={`${summary.planName} will stay active until ${formatDate(summary.subscription?.currentPeriodEndsAt)}. Your local data and free features remain available.`}
        confirmLabel="Cancel renewal"
        cancelLabel={`Keep ${summary.planName}`}
        variant="danger"
        onConfirm={() => void cancel()}
        onCancel={() => setShowCancel(false)}
      />
    </div>
  )
}
