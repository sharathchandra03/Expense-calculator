import 'server-only'
import { FEATURE_KEYS, type BillingSummary, type FeatureEntitlement, type FeatureKey, type PlanCode } from '../types'
import { PLAN_CATALOG } from '../catalog'
import { chooseEffectiveSubscription, chooseManagedSubscription, resolveFeatureEntitlement } from '../status'
import { billingMode, entitlementEnforcementRequested, razorpayConfig } from './config'
import { getBillingStore, isBillingStoreConfigured } from './store'

export class EntitlementError extends Error {
  constructor(
    public readonly code: 'feature_not_available' | 'usage_limit_reached' | 'billing_not_configured',
    message: string,
    public readonly status: number,
    public readonly entitlement?: FeatureEntitlement,
  ) {
    super(message)
    this.name = 'EntitlementError'
  }
}

function entitlementRecord(entries: FeatureEntitlement[]): Record<FeatureKey, FeatureEntitlement> {
  return Object.fromEntries(entries.map((entry) => [entry.featureKey, entry])) as Record<FeatureKey, FeatureEntitlement>
}

export async function getBillingSummary(userId: string, email?: string): Promise<BillingSummary> {
  const mode = billingMode()
  const storeReady = isBillingStoreConfigured()
  const enforcementRequested = mode !== 'off' && entitlementEnforcementRequested()
  if (!storeReady && enforcementRequested) {
    throw new EntitlementError(
      'billing_not_configured',
      'Billing storage is not configured.',
      503,
    )
  }

  let subscriptions = [] as Awaited<ReturnType<ReturnType<typeof getBillingStore>['subscriptions']>>
  let overrides = [] as Awaited<ReturnType<ReturnType<typeof getBillingStore>['overrides']>>
  let usage = [] as Awaited<ReturnType<ReturnType<typeof getBillingStore>['usage']>>
  let payments = [] as Awaited<ReturnType<ReturnType<typeof getBillingStore>['payments']>>
  let customer: Awaited<ReturnType<ReturnType<typeof getBillingStore>['customer']>> = null
  let databaseEnforcement = false
  let isAdmin = false
  let storeOperational = false

  if (storeReady) {
    try {
      const store = getBillingStore()
      await store.upsertCustomer(userId, email)
      // Email grants wait for the person to sign in; claim them now that they have.
      await store.claimAccessGrants(userId)
      ;[subscriptions, overrides, usage, payments, customer, databaseEnforcement] = await Promise.all([
        store.subscriptions(userId),
        store.overrides(userId),
        store.usage(userId),
        store.payments(userId),
        store.customer(userId),
        store.enforcementEnabled(),
      ])
      isAdmin = await getBillingStore().isAdmin(userId).catch(() => false)
      storeOperational = true
    } catch (error) {
      if (enforcementRequested) {
        throw new EntitlementError(
          'billing_not_configured',
          'Billing storage is not ready for enforcement.',
          503,
        )
      }
      console.warn('[billing:rollout]', error instanceof Error ? error.message : 'billing tables unavailable')
    }
  }

  const enforcementEnabled = enforcementRequested && databaseEnforcement
  const effective = chooseEffectiveSubscription(subscriptions)
  const latest = effective ?? subscriptions[0] ?? null
  const planCode: PlanCode = effective?.planCode ?? 'free'
  const entitlements = entitlementRecord(FEATURE_KEYS.map((featureKey) => resolveFeatureEntitlement({
    planCode,
    featureKey,
    overrides,
    usage,
    enforcementEnabled,
  })))

  let providerConfigured = false
  try {
    providerConfigured = storeOperational && razorpayConfig().configured
  } catch {
    providerConfigured = false
  }

  return {
    configured: providerConfigured,
    mode,
    enforcementEnabled,
    planCode,
    planName: PLAN_CATALOG[planCode].name,
    subscription: latest,
    managedSubscription: chooseManagedSubscription(subscriptions),
    entitlements,
    payments,
    trialEligible: storeOperational && !customer?.trialStartedAt && !subscriptions.some((row) => row.status === 'trialing' || row.status === 'active'),
    customerEmail: customer?.email ?? email,
    isAdmin,
    serverStorage: storeOperational,
  }
}

export async function requireEntitlement(userId: string, featureKey: FeatureKey): Promise<FeatureEntitlement> {
  const summary = await getBillingSummary(userId)
  const entitlement = summary.entitlements[featureKey]
  if (entitlement.enabled) return entitlement

  const limitReached = typeof entitlement.limit === 'number'
    && typeof entitlement.used === 'number'
    && entitlement.used >= entitlement.limit
  if (limitReached) {
    throw new EntitlementError(
      'usage_limit_reached',
      `You have used this period's ${entitlement.limit} ${featureKey.replaceAll('_', ' ')} allowance.`,
      429,
      entitlement,
    )
  }
  throw new EntitlementError(
    'feature_not_available',
    `${PLAN_CATALOG[entitlement.minimumPlan].name} is required for this feature.`,
    403,
    entitlement,
  )
}

export async function consumeEntitlementUsage(userId: string, featureKey: FeatureKey, quantity = 1): Promise<FeatureEntitlement> {
  const entitlement = await requireEntitlement(userId, featureKey)
  if (entitlement.source === 'rollout' || !entitlement.periodKey || quantity <= 0) return entitlement
  const result = await getBillingStore().changeUsage({
    userId,
    featureKey,
    periodKey: entitlement.periodKey,
    delta: quantity,
    limit: entitlement.limit,
  })
  if (!result.allowed) {
    throw new EntitlementError(
      'usage_limit_reached',
      `You have reached this period's ${entitlement.limit ?? 0} use limit.`,
      429,
      { ...entitlement, used: result.currentQuantity, remaining: 0, enabled: false },
    )
  }
  return {
    ...entitlement,
    used: result.currentQuantity,
    remaining: typeof entitlement.limit === 'number'
      ? Math.max(0, entitlement.limit - result.currentQuantity)
      : undefined,
  }
}

export async function refundEntitlementUsage(userId: string, featureKey: FeatureKey, periodKey: string, quantity = 1): Promise<void> {
  if (quantity <= 0 || !isBillingStoreConfigured()) return
  await getBillingStore().changeUsage({
    userId,
    featureKey,
    periodKey,
    delta: -quantity,
  })
}
