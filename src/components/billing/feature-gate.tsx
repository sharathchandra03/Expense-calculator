'use client'

import React from 'react'
import { LockKeyhole, RefreshCw, Sparkles } from 'lucide-react'
import { FEATURE_CATALOG, PLAN_CATALOG } from '@/lib/billing/catalog'
import type { FeatureKey } from '@/lib/billing/types'
import { useSubscription } from '@/providers/SubscriptionProvider'
import { BackButton } from '@/components/ui/back-button'

interface FeatureGateProps {
  feature: FeatureKey
  children: React.ReactNode
  onUpgrade?: () => void
  title?: string
  description?: string
  compact?: boolean
}

export function FeatureGate({
  feature,
  children,
  onUpgrade,
  title,
  description,
  compact = false,
}: FeatureGateProps) {
  const { entitlement, loading, error, refresh } = useSubscription()
  const access = entitlement(feature)
  if (loading) {
    return (
      <>
        <BackButton className="mb-4" />
        <div className="flex min-h-40 items-center justify-center rounded-[24px] border border-border bg-card" role="status">
          <RefreshCw className="h-5 w-5 animate-spin text-primary" />
          <span className="sr-only">Checking plan access</span>
        </div>
      </>
    )
  }
  if (access.enabled) return <>{children}</>

  const featureInfo = FEATURE_CATALOG[feature]
  const minimumPlan = PLAN_CATALOG[access.minimumPlan]
  const limitReached = typeof access.limit === 'number'
    && typeof access.used === 'number'
    && access.used >= access.limit

  return (
    <>
    <BackButton className="mb-4" />
    <section className={`overflow-hidden rounded-[26px] border border-primary/15 bg-card shadow-card ${compact ? 'p-5' : 'p-6'}`} aria-labelledby={`gate-${feature}`}>
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
        <LockKeyhole className="h-5 w-5" aria-hidden="true" />
      </div>
      <p className="mt-5 text-[11px] font-bold uppercase tracking-[0.18em] text-primary">
        {limitReached ? 'Limit reached' : `${minimumPlan.name} feature`}
      </p>
      <h2 id={`gate-${feature}`} className="mt-1 text-[22px] font-bold tracking-tight text-foreground">
        {title ?? featureInfo.label}
      </h2>
      <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
        {description ?? (limitReached
          ? `You used ${access.used} of ${access.limit} this period. Your allowance resets${access.resetAt ? ` on ${new Date(access.resetAt).toLocaleDateString()}` : ' next period'}.`
          : featureInfo.description)}
      </p>
      {error && <p className="mt-3 text-[12px] text-amber-600 dark:text-amber-400">{error}</p>}
      <div className="mt-5 flex gap-2.5">
        <button
          type="button"
          onClick={onUpgrade ?? (() => window.dispatchEvent(new CustomEvent('pennyflow:navigate-billing')))}
          className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-2xl bg-primary px-4 text-[13px] font-bold text-primary-foreground active:scale-[0.98]"
        >
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          View {minimumPlan.name}
        </button>
        {error && (
          <button type="button" onClick={() => void refresh()} className="min-h-11 rounded-2xl border border-border px-4 text-[13px] font-semibold text-foreground">
            Retry
          </button>
        )}
      </div>
      <p className="mt-4 text-[11px] leading-relaxed text-muted-foreground">
        Your existing financial data stays on this device if your plan changes.
      </p>
    </section>
    </>
  )
}

export function PlanLock({ feature }: { feature: FeatureKey }) {
  const { entitlement, loading } = useSubscription()
  if (loading || entitlement(feature).enabled) return null
  return <LockKeyhole className="h-3.5 w-3.5 text-amber-500" aria-label={`${PLAN_CATALOG[entitlement(feature).minimumPlan].name} feature`} />
}
