'use client'

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { FEATURE_KEYS, type BillingSummary, type FeatureEntitlement, type FeatureKey } from '@/lib/billing/types'
import { PLAN_CATALOG } from '@/lib/billing/catalog'
import { resolveFeatureEntitlement } from '@/lib/billing/status'
import { billingRequest } from '@/lib/billing/client'
import { useAuth } from '@/providers/AuthProvider'
import { setAutomationRulesEntitled } from '@/lib/automation-rules'

interface SubscriptionContextValue {
  summary: BillingSummary
  loading: boolean
  error: string | null
  can: (featureKey: FeatureKey) => boolean
  entitlement: (featureKey: FeatureKey) => FeatureEntitlement
  refresh: () => Promise<void>
}

function freeSummary(enforcementEnabled = true): BillingSummary {
  const entitlements = Object.fromEntries(FEATURE_KEYS.map((featureKey) => [
    featureKey,
    resolveFeatureEntitlement({
      planCode: 'free',
      featureKey,
      enforcementEnabled,
    }),
  ])) as BillingSummary['entitlements']
  return {
    configured: false,
    mode: 'off',
    enforcementEnabled,
    planCode: 'free',
    planName: PLAN_CATALOG.free.name,
    subscription: null,
    managedSubscription: null,
    entitlements,
    payments: [],
    trialEligible: false,
  }
}

const SubscriptionContext = createContext<SubscriptionContextValue | null>(null)

export function SubscriptionProvider({ children }: { children: React.ReactNode }) {
  const { user, loading: authLoading } = useAuth()
  const [summary, setSummary] = useState<BillingSummary>(() => freeSummary(true))
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (authLoading) return
    setLoading(true)
    setError(null)
    try {
      if (user) {
        const result = await billingRequest<{ summary: BillingSummary }>('/summary')
        setSummary(result.summary)
      } else {
        const response = await fetch('/api/billing/plans', { cache: 'no-store' })
        const result = await response.json() as {
          mode?: BillingSummary['mode']
          checkoutConfigured?: boolean
          enforcementEnabled?: boolean
        }
        const next = freeSummary(result.enforcementEnabled ?? true)
        setSummary({
          ...next,
          mode: result.mode ?? 'off',
          configured: result.checkoutConfigured ?? false,
        })
      }
    } catch (caught) {
      setSummary(freeSummary(true))
      setError(caught instanceof Error ? caught.message : 'Could not check your plan.')
    } finally {
      setLoading(false)
    }
  }, [authLoading, user])

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh() }, 0)
    return () => window.clearTimeout(timer)
  }, [refresh])

  useEffect(() => {
    const onRefresh = () => { void refresh() }
    window.addEventListener('pennyflow:billing-refresh', onRefresh)
    return () => window.removeEventListener('pennyflow:billing-refresh', onRefresh)
  }, [refresh])

  const rulesEntitled = summary.entitlements.automation_rules.enabled
  const rulesLimit = summary.entitlements.automation_rules.limit
  useEffect(() => { setAutomationRulesEntitled(rulesEntitled, rulesLimit) }, [rulesEntitled, rulesLimit])
  const value = useMemo<SubscriptionContextValue>(() => ({
    summary,
    loading,
    error,
    can: (featureKey) => summary.entitlements[featureKey].enabled,
    entitlement: (featureKey) => summary.entitlements[featureKey],
    refresh,
  }), [summary, loading, error, refresh])

  return <SubscriptionContext.Provider value={value}>{children}</SubscriptionContext.Provider>
}

export function useSubscription(): SubscriptionContextValue {
  const value = useContext(SubscriptionContext)
  if (!value) throw new Error('useSubscription must be used within SubscriptionProvider.')
  return value
}
