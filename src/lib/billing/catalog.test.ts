import { describe, expect, it } from 'vitest'
import { FEATURE_KEYS } from './types'
import { PAID_PLANS, PLAN_CATALOG, PLAN_ORDER, PLAN_RANK, annualSaving, minimumPlanForFeature, publicPlans } from './catalog'
import { chooseEffectiveSubscription, resolveFeatureEntitlement } from './status'
import type { BillingSubscriptionRecord } from './types'

const sub = (patch: Partial<BillingSubscriptionRecord>): BillingSubscriptionRecord => ({
  id: 'x', userId: 'u', provider: 'razorpay', providerSubscriptionId: 'p', planCode: 'plus', billingPeriod: 'monthly',
  status: 'active', currentPeriodEndsAt: '2099-01-01T00:00:00.000Z', cancelAtPeriodEnd: false,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', ...patch,
})

describe('plan catalog', () => {
  it('has three plans in order', () => {
    expect(PLAN_ORDER).toEqual(['free', 'plus', 'pro'])
    expect(PLAN_RANK.pro).toBeGreaterThan(PLAN_RANK.plus)
  })
  it('keeps every monthly price under 100 rupees and yearly cheaper than twelve months', () => {
    for (const code of PAID_PLANS) {
      const plan = PLAN_CATALOG[code]
      expect(plan.monthly.india.amount).toBeGreaterThan(0)
      expect(plan.monthly.india.amount).toBeLessThan(100)
      expect(plan.annual.india.amount).toBeLessThan(plan.monthly.india.amount * 12)
    }
    expect(PLAN_CATALOG.pro.monthly.india.amount).toBeGreaterThan(PLAN_CATALOG.plus.monthly.india.amount)
  })
  it('reports yearly savings', () => {
    expect(annualSaving('plus')).toMatchObject({ monthlyTotal: 588, annual: 399, saved: 189, percent: 32, monthsFree: 4 })
    expect(annualSaving('pro')).toMatchObject({ monthlyTotal: 1188, annual: 799, saved: 389, percent: 33, monthsFree: 4 })
    expect(annualSaving('plus').perMonth).toBe(33.3)
  })
  it('never gives a lower plan a feature a higher plan lacks', () => {
    for (const key of FEATURE_KEYS) {
      const enabled = PLAN_ORDER.map((code) => PLAN_CATALOG[code].features[key].enabled)
      expect(enabled).toEqual([...enabled].sort((a, b) => Number(a) - Number(b)))
    }
  })
  it('lists the minimum plan correctly for each feature', () => {
    for (const key of FEATURE_KEYS) {
      const min = minimumPlanForFeature(key)
      const first = PLAN_ORDER.find((code) => PLAN_CATALOG[code].features[key].enabled)
      if (first) expect(first).toBe(min)
    }
    expect(minimumPlanForFeature('bank_sync')).toBe('pro')
    expect(minimumPlanForFeature('advanced_analytics')).toBe('plus')
  })
  it('limits rules by plan', () => {
    expect(PLAN_CATALOG.free.features.automation_rules.limit).toBe(3)
    expect(PLAN_CATALOG.plus.features.automation_rules.limit).toBe(25)
    expect(PLAN_CATALOG.pro.features.automation_rules.limit).toBe(200)
  })
  it('exposes marketing perks in the public plans', () => {
    for (const plan of publicPlans()) expect(plan.perks.length).toBeGreaterThan(3)
  })
})

describe('plan resolution with three plans', () => {
  const now = new Date('2026-12-27T00:00:00.000Z')
  it('prefers the higher plan when two are active', () => {
    const chosen = chooseEffectiveSubscription([sub({ planCode: 'plus' }), sub({ id: 'y', planCode: 'pro', providerSubscriptionId: 'q' })], now)
    expect(chosen?.planCode).toBe('pro')
  })
  it('keeps a complimentary creator grant with no end date active', () => {
    const creator = sub({ provider: 'manual', planCode: 'pro', currentPeriodEndsAt: undefined })
    expect(chooseEffectiveSubscription([creator], new Date('2040-01-01T00:00:00.000Z'))?.planCode).toBe('pro')
  })
  it('gates bank sync to Pro and keeps Plus out', () => {
    const enforced = (planCode: 'free' | 'plus' | 'pro', featureKey: (typeof FEATURE_KEYS)[number]) =>
      resolveFeatureEntitlement({ planCode, featureKey, enforcementEnabled: true, now }).enabled
    expect(enforced('plus', 'bank_sync')).toBe(false)
    expect(enforced('pro', 'bank_sync')).toBe(true)
    expect(enforced('plus', 'advanced_analytics')).toBe(true)
    expect(enforced('free', 'advanced_analytics')).toBe(false)
    expect(enforced('free', 'automation_rules')).toBe(true)
  })
  it('reports the rule limit and the plan that unlocks bank sync', () => {
    const rules = resolveFeatureEntitlement({ planCode: 'free', featureKey: 'automation_rules', enforcementEnabled: true, now })
    expect(rules.limit).toBe(3)
    const bank = resolveFeatureEntitlement({ planCode: 'plus', featureKey: 'bank_sync', enforcementEnabled: true, now })
    expect(bank.minimumPlan).toBe('pro')
  })
})
