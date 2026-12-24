import { describe, expect, it } from 'vitest'
import { chooseManagedSubscription, chooseEffectiveSubscription, resolveFeatureEntitlement, subscriptionHasAccess, usagePeriodKey } from './status'
import type { BillingSubscriptionRecord, EntitlementOverrideRecord } from './types'

const now = new Date('2026-12-23T12:00:00.000Z')

function subscription(patch: Partial<BillingSubscriptionRecord> = {}): BillingSubscriptionRecord {
  return {
    id: 'sub-1',
    userId: 'user-1',
    provider: 'razorpay',
    providerSubscriptionId: 'sub_provider',
    planCode: 'plus',
    billingPeriod: 'annual',
    status: 'active',
    currentPeriodStartsAt: '2026-01-01T00:00:00.000Z',
    currentPeriodEndsAt: '2027-01-01T00:00:00.000Z',
    cancelAtPeriodEnd: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...patch,
  }
}

function override(patch: Partial<EntitlementOverrideRecord> = {}): EntitlementOverrideRecord {
  return {
    id: 'override-1',
    userId: 'user-1',
    featureKey: 'advanced_export',
    allowed: true,
    startsAt: '2026-12-01T00:00:00.000Z',
    reason: 'Support grant',
    createdBy: 'admin-1',
    createdAt: '2026-12-01T00:00:00.000Z',
    ...patch,
  }
}

describe('subscription access windows', () => {
  it('grants active access only through the paid period', () => {
    expect(subscriptionHasAccess(subscription(), now)).toBe(true)
    expect(subscriptionHasAccess(subscription(), new Date('2027-01-01T00:00:00.001Z'))).toBe(false)
  })

  it('grants a trial until its trial end', () => {
    const trial = subscription({ status: 'trialing', trialEndsAt: '2026-12-24T00:00:00.000Z' })
    expect(subscriptionHasAccess(trial, now)).toBe(true)
    expect(subscriptionHasAccess(trial, new Date('2026-12-24T00:00:00.000Z'))).toBe(false)
  })

  it('grants past-due access only during grace', () => {
    const pastDue = subscription({ status: 'past_due', gracePeriodEndsAt: '2026-12-26T12:00:00.000Z' })
    expect(subscriptionHasAccess(pastDue, now)).toBe(true)
    expect(subscriptionHasAccess(pastDue, new Date('2026-12-27T00:00:00.000Z'))).toBe(false)
  })

  it('keeps cancelled access through the paid-through date', () => {
    const cancelled = subscription({ status: 'cancelled', cancelAtPeriodEnd: true })
    expect(subscriptionHasAccess(cancelled, now)).toBe(true)
    expect(subscriptionHasAccess(cancelled, new Date('2027-01-02T00:00:00.000Z'))).toBe(false)
  })

  it('never grants incomplete, paused, expired or refunded states', () => {
    for (const status of ['incomplete', 'authenticated', 'paused', 'expired', 'refunded'] as const) {
      expect(subscriptionHasAccess(subscription({ status }), now)).toBe(false)
    }
  })

  it('selects the effective Plus grant instead of an expired row', () => {
    const expired = subscription({ id: 'old', status: 'expired', updatedAt: '2026-12-22T00:00:00.000Z' })
    const trial = subscription({ id: 'trial', provider: 'internal_trial', status: 'trialing', trialEndsAt: '2026-12-30T00:00:00.000Z' })
    expect(chooseEffectiveSubscription([expired, trial], now)?.id).toBe('trial')
  })
})

describe('feature resolution', () => {
  it('keeps the complete core free and locks maintained services', () => {
    expect(resolveFeatureEntitlement({ planCode: 'free', featureKey: 'core_tracking', enforcementEnabled: true, now }).enabled).toBe(true)
    expect(resolveFeatureEntitlement({ planCode: 'free', featureKey: 'advanced_export', enforcementEnabled: true, now }).enabled).toBe(false)
  })
  it('includes cloud sync in the free plan so every user can restore their data', () => {
    expect(resolveFeatureEntitlement({ planCode: 'free', featureKey: 'cloud_sync', enforcementEnabled: true, now }).enabled).toBe(true)
  })

  it('allows rollout access without representing it as a paid plan', () => {
    const result = resolveFeatureEntitlement({ planCode: 'free', featureKey: 'advanced_export', enforcementEnabled: false, now })
    expect(result.enabled).toBe(true)
    expect(result.source).toBe('rollout')
  })

  it('lets an explicit deny override a paid plan', () => {
    const result = resolveFeatureEntitlement({
      planCode: 'plus',
      featureKey: 'advanced_export',
      enforcementEnabled: true,
      overrides: [override({ allowed: false })],
      now,
    })
    expect(result.enabled).toBe(false)
    expect(result.source).toBe('override')
  })

  it('lets a temporary allow override Free and ignores an expired override', () => {
    expect(resolveFeatureEntitlement({
      planCode: 'free', featureKey: 'advanced_export', enforcementEnabled: true,
      overrides: [override({ endsAt: '2026-12-24T00:00:00.000Z' })], now,
    }).enabled).toBe(true)
    expect(resolveFeatureEntitlement({
      planCode: 'free', featureKey: 'advanced_export', enforcementEnabled: true,
      overrides: [override({ endsAt: '2026-12-20T00:00:00.000Z' })], now,
    }).enabled).toBe(false)
  })

  it('enforces the monthly sync allowance and reports reset time', () => {
    const result = resolveFeatureEntitlement({
      planCode: 'plus',
      featureKey: 'bank_sync_runs',
      enforcementEnabled: true,
      usage: [{ featureKey: 'bank_sync_runs', periodKey: '2026-12', quantity: 30 }],
      now,
    })
    expect(result.enabled).toBe(false)
    expect(result.remaining).toBe(0)
    expect(result.resetAt).toBe('2027-01-01T00:00:00.000Z')
  })

  it('uses stable UTC usage periods', () => {
    expect(usagePeriodKey('month', now)).toEqual({ key: '2026-12', resetAt: '2027-01-01T00:00:00.000Z' })
    expect(usagePeriodKey('year', now)).toEqual({ key: '2026', resetAt: '2027-01-01T00:00:00.000Z' })
    expect(usagePeriodKey('lifetime', now)).toEqual({ key: 'lifetime' })
  })
})

describe('managed subscription selection', () => {
  it('still finds a live Razorpay renewal when a longer manual grant is the access source', () => {
    const grant = subscription({
      id: 'grant', provider: 'manual', providerSubscriptionId: 'legacy:user-1', status: 'trialing',
      trialEndsAt: '2027-03-01T00:00:00.000Z', currentPeriodEndsAt: '2027-03-01T00:00:00.000Z',
    })
    const paid = subscription({ id: 'paid', status: 'active', currentPeriodEndsAt: '2027-01-15T00:00:00.000Z' })
    expect(chooseEffectiveSubscription([grant, paid], now)?.id).toBe('grant')
    expect(chooseManagedSubscription([grant, paid])?.id).toBe('paid')
  })
  it('ignores ended or manual rows', () => {
    expect(chooseManagedSubscription([subscription({ status: 'expired' }), subscription({ provider: 'manual' })])).toBeNull()
  })
})
