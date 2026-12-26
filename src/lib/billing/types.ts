export const FEATURE_KEYS = [
  'core_tracking',
  'basic_analytics',
  'advanced_analytics',
  'advanced_insights',
  'cloud_sync',
  'bank_sync',
  'bank_sync_runs',
  'automation_rules',
  'advanced_export',
  'family_collaboration',
  'api_access',
] as const

export type FeatureKey = (typeof FEATURE_KEYS)[number]
export type PlanCode = 'free' | 'plus' | 'pro'
/** Plans a customer can pay for. */
export type PaidPlanCode = Exclude<PlanCode, 'free'>
export type BillingPeriod = 'monthly' | 'annual'
export type UsagePeriod = 'month' | 'year' | 'lifetime'

export type BillingSubscriptionStatus =
  | 'incomplete'
  | 'authenticated'
  | 'trialing'
  | 'active'
  | 'past_due'
  | 'paused'
  | 'cancelled'
  | 'completed'
  | 'expired'
  | 'refunded'

export type BillingProviderName = 'razorpay' | 'manual' | 'internal_trial'

export interface PlanFeature {
  enabled: boolean
  limit?: number
  usagePeriod?: UsagePeriod
}

export interface MoneyPrice {
  amount: number
  currency: 'INR' | 'USD'
}

export interface PlanDefinition {
  code: PlanCode
  name: string
  description: string
  monthly: { india: MoneyPrice; international: MoneyPrice }
  annual: { india: MoneyPrice; international: MoneyPrice }
  features: Record<FeatureKey, PlanFeature>
  highlight?: boolean
  /** Short label shown on the plan card, for example "Most popular". */
  badge?: string
  /** Plain-language benefits shown on the plan card, in order. */
  perks: string[]
}

export interface BillingSubscriptionRecord {
  id: string
  userId: string
  provider: BillingProviderName
  providerSubscriptionId?: string
  planCode: PlanCode
  billingPeriod?: BillingPeriod
  status: BillingSubscriptionStatus
  trialStartsAt?: string
  trialEndsAt?: string
  currentPeriodStartsAt?: string
  currentPeriodEndsAt?: string
  gracePeriodEndsAt?: string
  cancelAtPeriodEnd: boolean
  cancelledAt?: string
  endedAt?: string
  providerEventAt?: string
  createdAt: string
  updatedAt: string
}

export interface EntitlementOverrideRecord {
  id: string
  userId: string
  featureKey: FeatureKey
  allowed: boolean
  limitValue?: number
  startsAt: string
  endsAt?: string
  reason: string
  createdBy: string
  createdAt: string
  revokedAt?: string
}

export interface FeatureUsageRecord {
  featureKey: FeatureKey
  periodKey: string
  quantity: number
}

export interface PaymentHistoryItem {
  id: string
  provider: BillingProviderName
  providerPaymentId?: string
  amount: number
  currency: string
  status: string
  occurredAt: string
  refundedAmount: number
}

export type EntitlementSource = 'plan' | 'override' | 'rollout' | 'free'

export interface FeatureEntitlement {
  featureKey: FeatureKey
  enabled: boolean
  limit?: number
  used?: number
  remaining?: number
  usagePeriod?: UsagePeriod
  periodKey?: string
  resetAt?: string
  source: EntitlementSource
  minimumPlan: PlanCode
}

export interface BillingSummary {
  configured: boolean
  mode: 'off' | 'test' | 'live'
  enforcementEnabled: boolean
  planCode: PlanCode
  planName: string
  subscription: BillingSubscriptionRecord | null
  /** Live provider-managed renewal (cancellable), independent of the access grant. */
  managedSubscription: BillingSubscriptionRecord | null
  entitlements: Record<FeatureKey, FeatureEntitlement>
  payments: PaymentHistoryItem[]
  trialEligible: boolean
  customerEmail?: string
  /** True for billing administrators. Shows the administration entry without any client email list. */
  isAdmin?: boolean
  /** False when the server cannot read plan records, so the plan shown is only the Free default. */
  serverStorage?: boolean
}

export interface PublicPlan {
  code: PlanCode
  name: string
  description: string
  monthly: PlanDefinition['monthly']
  annual: PlanDefinition['annual']
  highlight?: boolean
  badge?: string
  perks: string[]
  features: Array<{
    key: FeatureKey
    label: string
    enabled: boolean
    limit?: number
    usagePeriod?: UsagePeriod
  }>
}
