import { PLAN_CATALOG, PLAN_RANK, minimumPlanForFeature } from './catalog'
import type {
  BillingSubscriptionRecord,
  EntitlementOverrideRecord,
  FeatureEntitlement,
  FeatureKey,
  FeatureUsageRecord,
  PlanCode,
  UsagePeriod,
} from './types'

const at = (value?: string) => value ? Date.parse(value) : Number.NaN
const after = (value: string | undefined, nowMs: number) => Number.isFinite(at(value)) && at(value) > nowMs

export function subscriptionHasAccess(subscription: BillingSubscriptionRecord, now = new Date()): boolean {
  const nowMs = now.getTime()
  switch (subscription.status) {
    case 'trialing':
      return after(subscription.trialEndsAt ?? subscription.currentPeriodEndsAt, nowMs)
    case 'active':
      return !subscription.currentPeriodEndsAt || after(subscription.currentPeriodEndsAt, nowMs)
    case 'past_due':
      return after(subscription.gracePeriodEndsAt, nowMs)
    case 'cancelled':
    case 'completed':
      return after(subscription.currentPeriodEndsAt, nowMs)
    default:
      return false
  }
}

export function chooseEffectiveSubscription(
  subscriptions: BillingSubscriptionRecord[],
  now = new Date(),
): BillingSubscriptionRecord | null {
  return subscriptions
    .filter((subscription) => subscriptionHasAccess(subscription, now))
    .sort((a, b) => {
      const aEnd = at(a.currentPeriodEndsAt ?? a.trialEndsAt) || Number.MAX_SAFE_INTEGER
      const bEnd = at(b.currentPeriodEndsAt ?? b.trialEndsAt) || Number.MAX_SAFE_INTEGER
      if (a.planCode !== b.planCode) return PLAN_RANK[b.planCode] - PLAN_RANK[a.planCode]
      return bEnd - aEnd
    })[0] ?? null
}

/**
 * The provider-managed (cancellable) subscription, chosen independently of
 * whichever row currently grants access. A manual/legacy grant must never hide
 * a live Razorpay renewal from cancellation or checkout de-duplication.
 */
export function chooseManagedSubscription(
  subscriptions: BillingSubscriptionRecord[],
): BillingSubscriptionRecord | null {
  const live = new Set(['incomplete', 'authenticated', 'trialing', 'active', 'past_due', 'paused'])
  return subscriptions
    .filter((s) => s.provider === 'razorpay' && Boolean(s.providerSubscriptionId) && live.has(s.status))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0] ?? null
}

export function usagePeriodKey(period: UsagePeriod, now = new Date()): { key: string; resetAt?: string } {
  const year = now.getUTCFullYear()
  if (period === 'lifetime') return { key: 'lifetime' }
  if (period === 'year') {
    return {
      key: String(year),
      resetAt: new Date(Date.UTC(year + 1, 0, 1)).toISOString(),
    }
  }
  const month = now.getUTCMonth()
  return {
    key: `${year}-${String(month + 1).padStart(2, '0')}`,
    resetAt: new Date(Date.UTC(year, month + 1, 1)).toISOString(),
  }
}

function currentOverride(
  overrides: EntitlementOverrideRecord[],
  featureKey: FeatureKey,
  now: Date,
): EntitlementOverrideRecord | undefined {
  const nowMs = now.getTime()
  return overrides
    .filter((override) => {
      if (override.featureKey !== featureKey || override.revokedAt) return false
      if (at(override.startsAt) > nowMs) return false
      return !override.endsAt || at(override.endsAt) > nowMs
    })
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0]
}

export function resolveFeatureEntitlement(input: {
  planCode: PlanCode
  featureKey: FeatureKey
  overrides?: EntitlementOverrideRecord[]
  usage?: FeatureUsageRecord[]
  enforcementEnabled: boolean
  now?: Date
}): FeatureEntitlement {
  const now = input.now ?? new Date()
  const planFeature = PLAN_CATALOG[input.planCode].features[input.featureKey]
  const override = currentOverride(input.overrides ?? [], input.featureKey, now)
  const enabled = override ? override.allowed : (input.enforcementEnabled ? planFeature.enabled : true)
  const limit = override?.limitValue ?? planFeature.limit
  const usagePeriod = planFeature.usagePeriod
  const period = usagePeriod ? usagePeriodKey(usagePeriod, now) : undefined
  const used = period
    ? (input.usage ?? []).find((row) => row.featureKey === input.featureKey && row.periodKey === period.key)?.quantity ?? 0
    : undefined
  const remaining = typeof limit === 'number' && typeof used === 'number'
    ? Math.max(0, limit - used)
    : undefined

  return {
    featureKey: input.featureKey,
    enabled: enabled && (remaining === undefined || remaining > 0),
    limit,
    used,
    remaining,
    usagePeriod,
    periodKey: period?.key,
    resetAt: period?.resetAt,
    source: override ? 'override' : (!input.enforcementEnabled ? 'rollout' : input.planCode === 'free' ? 'free' : 'plan'),
    minimumPlan: minimumPlanForFeature(input.featureKey),
  }
}
