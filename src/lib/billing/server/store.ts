import 'server-only'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type {
  BillingPeriod,
  BillingProviderName,
  BillingSubscriptionRecord,
  BillingSubscriptionStatus,
  EntitlementOverrideRecord,
  FeatureKey,
  FeatureUsageRecord,
  PaymentHistoryItem,
  PaidPlanCode,
  PlanCode,
} from '../types'

export class BillingStoreConfigurationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BillingStoreConfigurationError'
  }
}

type SubscriptionRow = {
  id: string
  user_id: string
  provider: BillingProviderName
  provider_subscription_id: string | null
  plan_code: PlanCode
  billing_period: BillingPeriod | null
  status: BillingSubscriptionStatus
  trial_starts_at: string | null
  trial_ends_at: string | null
  current_period_starts_at: string | null
  current_period_ends_at: string | null
  grace_period_ends_at: string | null
  cancel_at_period_end: boolean
  cancelled_at: string | null
  ended_at: string | null
  provider_event_at: string | null
  created_at: string
  updated_at: string
}

type OverrideRow = {
  id: string
  user_id: string
  feature_key: FeatureKey
  allowed: boolean
  limit_value: number | null
  starts_at: string
  ends_at: string | null
  reason: string
  created_by: string
  created_at: string
  revoked_at: string | null
}

type UsageRow = {
  feature_key: FeatureKey
  period_key: string
  quantity: number
}

type PaymentRow = {
  id: string
  provider: BillingProviderName
  provider_payment_id: string | null
  amount_minor: number
  currency: string
  status: string
  occurred_at: string
  refunded_amount_minor: number
}

export interface NormalizedProviderEvent {
  providerEventId: string
  eventType: string
  eventCreatedAt: string
  payloadHash: string
  providerSubscriptionId: string
  internalStatus: BillingSubscriptionStatus
  currentPeriodStartsAt?: string
  currentPeriodEndsAt?: string
  gracePeriodEndsAt?: string
  cancelAtPeriodEnd: boolean
  cancelledAt?: string
  endedAt?: string
  providerCustomerId?: string
  providerPaymentId?: string
  providerInvoiceId?: string
  amountMinor?: number
  currency?: string
  paymentStatus?: string
  paymentOccurredAt?: string
  refundedAmountMinor?: number
}

export interface NormalizedRefundEvent {
  providerEventId: string
  eventType: string
  eventCreatedAt: string
  payloadHash: string
  providerPaymentId: string
  refundAmountMinor: number
  totalRefundedAmountMinor?: number
}

export interface AdminCustomerSummary {
  userId: string
  email?: string
  planCode: PlanCode
  status?: BillingSubscriptionStatus
  provider?: BillingProviderName
  currentPeriodEndsAt?: string
  cancelAtPeriodEnd: boolean
}

export interface AdminAccessGrant {
  id: string
  email: string
  planCode: PaidPlanCode
  /** null = no expiry. Days count from the moment the person first signs in. */
  durationDays: number | null
  reason: string
  createdAt: string
  claimedAt?: string
  expiresAt?: string
  revokedAt?: string
  /** waiting = nobody has signed in with that email yet. */
  state: 'waiting' | 'active' | 'expired' | 'revoked'
}
export interface AdminBillingEvent {
  id: string
  eventType: string
  status: string
  detail?: string
  receivedAt: string
  processedAt?: string
}

export interface AdminOverrideSummary {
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

function subscriptionFromRow(row: SubscriptionRow): BillingSubscriptionRecord {
  return {
    id: row.id,
    userId: row.user_id,
    provider: row.provider,
    providerSubscriptionId: row.provider_subscription_id ?? undefined,
    planCode: row.plan_code,
    billingPeriod: row.billing_period ?? undefined,
    status: row.status,
    trialStartsAt: row.trial_starts_at ?? undefined,
    trialEndsAt: row.trial_ends_at ?? undefined,
    currentPeriodStartsAt: row.current_period_starts_at ?? undefined,
    currentPeriodEndsAt: row.current_period_ends_at ?? undefined,
    gracePeriodEndsAt: row.grace_period_ends_at ?? undefined,
    cancelAtPeriodEnd: row.cancel_at_period_end,
    cancelledAt: row.cancelled_at ?? undefined,
    endedAt: row.ended_at ?? undefined,
    providerEventAt: row.provider_event_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function overrideFromRow(row: OverrideRow): EntitlementOverrideRecord {
  return {
    id: row.id,
    userId: row.user_id,
    featureKey: row.feature_key,
    allowed: row.allowed,
    limitValue: row.limit_value ?? undefined,
    startsAt: row.starts_at,
    endsAt: row.ends_at ?? undefined,
    reason: row.reason,
    createdBy: row.created_by,
    createdAt: row.created_at,
    revokedAt: row.revoked_at ?? undefined,
  }
}

function paymentFromRow(row: PaymentRow): PaymentHistoryItem {
  return {
    id: row.id,
    provider: row.provider,
    providerPaymentId: row.provider_payment_id ?? undefined,
    amount: row.amount_minor / 100,
    currency: row.currency,
    status: row.status,
    occurredAt: row.occurred_at,
    refundedAmount: row.refunded_amount_minor / 100,
  }
}

export function isBillingStoreConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY)
}

export class BillingStore {
  constructor(private readonly db: SupabaseClient) {}

  async enforcementEnabled(): Promise<boolean> {
    const { data, error } = await this.db
      .from('billing_settings')
      .select('value')
      .eq('key', 'entitlements_enforced')
      .maybeSingle()
    if (error) throw new Error(`billing setting read failed: ${error.message}`)
    const value = data?.value
    return value === true || value === 'true'
  }

  async upsertCustomer(userId: string, email?: string): Promise<void> {
    const row: Record<string, unknown> = {
      user_id: userId,
      updated_at: new Date().toISOString(),
    }
    if (email) row.email = email
    const { error } = await this.db.from('billing_customers').upsert(row, { onConflict: 'user_id' })
    if (error) throw new Error(`billing customer write failed: ${error.message}`)
  }

  async customer(userId: string): Promise<{ email?: string; trialStartedAt?: string } | null> {
    const { data, error } = await this.db
      .from('billing_customers')
      .select('email, trial_started_at')
      .eq('user_id', userId)
      .maybeSingle()
    if (error) throw new Error(`billing customer read failed: ${error.message}`)
    if (!data) return null
    return {
      email: data.email ?? undefined,
      trialStartedAt: data.trial_started_at ?? undefined,
    }
  }

  async subscriptions(userId: string): Promise<BillingSubscriptionRecord[]> {
    const { data, error } = await this.db
      .from('billing_subscriptions')
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false })
    if (error) throw new Error(`billing subscriptions read failed: ${error.message}`)
    return ((data ?? []) as SubscriptionRow[]).map(subscriptionFromRow)
  }

  async subscriptionByProviderId(userId: string, providerId: string): Promise<BillingSubscriptionRecord | null> {
    const { data, error } = await this.db
      .from('billing_subscriptions')
      .select('*')
      .eq('user_id', userId)
      .eq('provider', 'razorpay')
      .eq('provider_subscription_id', providerId)
      .maybeSingle()
    if (error) throw new Error(`billing subscription read failed: ${error.message}`)
    return data ? subscriptionFromRow(data as SubscriptionRow) : null
  }

  async createPendingSubscription(input: {
    userId: string
    providerSubscriptionId: string
    planCode: PlanCode
    billingPeriod: BillingPeriod
    providerStatus: string
    currentPeriodStartsAt?: string
    currentPeriodEndsAt?: string
    shortUrl?: string
  }): Promise<BillingSubscriptionRecord> {
    const now = new Date().toISOString()
    const { data, error } = await this.db
      .from('billing_subscriptions')
      .insert({
        user_id: input.userId,
        provider: 'razorpay',
        provider_subscription_id: input.providerSubscriptionId,
        plan_code: input.planCode,
        billing_period: input.billingPeriod,
        status: input.providerStatus === 'authenticated' ? 'authenticated' : 'incomplete',
        current_period_starts_at: input.currentPeriodStartsAt ?? null,
        current_period_ends_at: input.currentPeriodEndsAt ?? null,
        metadata: { short_url: input.shortUrl ?? null },
        created_at: now,
        updated_at: now,
      })
      .select('*')
      .single()
    if (error) throw new Error(`billing subscription create failed: ${error.message}`)
    return subscriptionFromRow(data as SubscriptionRow)
  }

  async updateSubscription(userId: string, id: string, patch: {
    status?: BillingSubscriptionStatus
    currentPeriodStartsAt?: string
    currentPeriodEndsAt?: string
    gracePeriodEndsAt?: string | null
    cancelAtPeriodEnd?: boolean
    cancelledAt?: string
    endedAt?: string
    providerEventAt?: string
  }): Promise<BillingSubscriptionRecord | null> {
    const row: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (patch.status !== undefined) row.status = patch.status
    if (patch.currentPeriodStartsAt !== undefined) row.current_period_starts_at = patch.currentPeriodStartsAt
    if (patch.currentPeriodEndsAt !== undefined) row.current_period_ends_at = patch.currentPeriodEndsAt
    if (patch.gracePeriodEndsAt !== undefined) row.grace_period_ends_at = patch.gracePeriodEndsAt
    if (patch.cancelAtPeriodEnd !== undefined) row.cancel_at_period_end = patch.cancelAtPeriodEnd
    if (patch.cancelledAt !== undefined) row.cancelled_at = patch.cancelledAt
    if (patch.endedAt !== undefined) row.ended_at = patch.endedAt
    if (patch.providerEventAt !== undefined) row.provider_event_at = patch.providerEventAt

    const { data, error } = await this.db
      .from('billing_subscriptions')
      .update(row)
      .eq('id', id)
      .eq('user_id', userId)
      .select('*')
      .maybeSingle()
    if (error) throw new Error(`billing subscription update failed: ${error.message}`)
    return data ? subscriptionFromRow(data as SubscriptionRow) : null
  }

  async overrides(userId: string): Promise<EntitlementOverrideRecord[]> {
    const { data, error } = await this.db
      .from('admin_entitlement_overrides')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
    if (error) throw new Error(`entitlement overrides read failed: ${error.message}`)
    return ((data ?? []) as OverrideRow[]).map(overrideFromRow)
  }

  async usage(userId: string): Promise<FeatureUsageRecord[]> {
    const { data, error } = await this.db
      .from('feature_usage')
      .select('feature_key, period_key, quantity')
      .eq('user_id', userId)
    if (error) throw new Error(`feature usage read failed: ${error.message}`)
    return ((data ?? []) as UsageRow[]).map((row) => ({
      featureKey: row.feature_key,
      periodKey: row.period_key,
      quantity: row.quantity,
    }))
  }

  async payments(userId: string, limit = 25): Promise<PaymentHistoryItem[]> {
    const { data, error } = await this.db
      .from('billing_payments')
      .select('id, provider, provider_payment_id, amount_minor, currency, status, occurred_at, refunded_amount_minor')
      .eq('user_id', userId)
      .order('occurred_at', { ascending: false })
      .limit(limit)
    if (error) throw new Error(`billing payments read failed: ${error.message}`)
    return ((data ?? []) as PaymentRow[]).map(paymentFromRow)
  }

  async startTrial(userId: string, email?: string): Promise<string> {
    const { data, error } = await this.db.rpc('start_billing_trial', {
      p_user_id: userId,
      p_email: email ?? null,
      p_days: 14,
    })
    if (error) throw new Error(`trial start failed: ${error.message}`)
    return String(data)
  }

  async changeUsage(input: {
    userId: string
    featureKey: FeatureKey
    periodKey: string
    delta: number
    limit?: number
  }): Promise<{ allowed: boolean; currentQuantity: number }> {
    const { data, error } = await this.db.rpc('consume_feature_usage', {
      p_user_id: input.userId,
      p_feature_key: input.featureKey,
      p_period_key: input.periodKey,
      p_delta: input.delta,
      p_limit: input.limit ?? null,
    })
    if (error) throw new Error(`feature usage update failed: ${error.message}`)
    const row = Array.isArray(data) ? data[0] : data
    return {
      allowed: Boolean(row?.allowed),
      currentQuantity: Number(row?.current_quantity ?? 0),
    }
  }

  async applyProviderEvent(event: NormalizedProviderEvent): Promise<string> {
    const { data, error } = await this.db.rpc('apply_razorpay_billing_event', {
      p_provider_event_id: event.providerEventId,
      p_event_type: event.eventType,
      p_event_created_at: event.eventCreatedAt,
      p_payload_hash: event.payloadHash,
      p_provider_subscription_id: event.providerSubscriptionId,
      p_internal_status: event.internalStatus,
      p_current_period_starts_at: event.currentPeriodStartsAt ?? null,
      p_current_period_ends_at: event.currentPeriodEndsAt ?? null,
      p_grace_period_ends_at: event.gracePeriodEndsAt ?? null,
      p_cancel_at_period_end: event.cancelAtPeriodEnd,
      p_cancelled_at: event.cancelledAt ?? null,
      p_ended_at: event.endedAt ?? null,
      p_provider_customer_id: event.providerCustomerId ?? null,
      p_provider_payment_id: event.providerPaymentId ?? null,
      p_provider_invoice_id: event.providerInvoiceId ?? null,
      p_amount_minor: event.amountMinor ?? null,
      p_currency: event.currency ?? null,
      p_payment_status: event.paymentStatus ?? null,
      p_payment_occurred_at: event.paymentOccurredAt ?? null,
      p_refunded_amount_minor: event.refundedAmountMinor ?? 0,
    })
    if (error) throw new Error(`billing webhook apply failed: ${error.message}`)
    return String(data)
  }

  async applyRefundEvent(event: NormalizedRefundEvent): Promise<string> {
    const { data, error } = await this.db.rpc('apply_razorpay_refund_event', {
      p_provider_event_id: event.providerEventId,
      p_event_type: event.eventType,
      p_event_created_at: event.eventCreatedAt,
      p_payload_hash: event.payloadHash,
      p_provider_payment_id: event.providerPaymentId,
      p_refund_amount_minor: event.refundAmountMinor,
      p_total_refunded_amount_minor: event.totalRefundedAmountMinor ?? null,
    })
    if (error) throw new Error(`billing refund webhook apply failed: ${error.message}`)
    return String(data)
  }

  async audit(input: {
    actorUserId?: string
    subjectUserId?: string
    action: string
    detail?: Record<string, unknown>
  }): Promise<void> {
    const { error } = await this.db.from('billing_audit_log').insert({
      actor_user_id: input.actorUserId ?? null,
      subject_user_id: input.subjectUserId ?? null,
      action: input.action,
      detail: input.detail ?? {},
    })
    if (error) throw new Error(`billing audit write failed: ${error.message}`)
  }

  async isAdmin(userId: string, write = false): Promise<boolean> {
    const { data, error } = await this.db
      .from('billing_admins')
      .select('role')
      .eq('user_id', userId)
      .maybeSingle()
    if (error) throw new Error(`billing admin read failed: ${error.message}`)
    if (!data) return false
    return write ? data.role === 'billing_admin' : true
  }

  async adminCustomers(limit = 100): Promise<AdminCustomerSummary[]> {
    const { data: customers, error: customerError } = await this.db
      .from('billing_customers')
      .select('user_id, email')
      .order('updated_at', { ascending: false })
      .limit(limit)
    if (customerError) throw new Error(`billing customers list failed: ${customerError.message}`)
    const ids = (customers ?? []).map((row) => row.user_id as string)
    if (ids.length === 0) return []
    const { data: subscriptions, error: subscriptionError } = await this.db
      .from('billing_subscriptions')
      .select('*')
      .in('user_id', ids)
      .order('updated_at', { ascending: false })
    if (subscriptionError) throw new Error(`billing subscriptions list failed: ${subscriptionError.message}`)
    const byUser = new Map<string, BillingSubscriptionRecord>()
    for (const row of (subscriptions ?? []) as SubscriptionRow[]) {
      if (!byUser.has(row.user_id)) byUser.set(row.user_id, subscriptionFromRow(row))
    }
    return (customers ?? []).map((row) => {
      const subscription = byUser.get(row.user_id as string)
      return {
        userId: row.user_id as string,
        email: (row.email as string | null) ?? undefined,
        planCode: subscription?.planCode ?? 'free',
        status: subscription?.status,
        provider: subscription?.provider,
        currentPeriodEndsAt: subscription?.currentPeriodEndsAt,
        cancelAtPeriodEnd: subscription?.cancelAtPeriodEnd ?? false,
      }
    })
  }

  /** Turns any waiting email grants for this verified user into access. Never throws. */
  async claimAccessGrants(userId: string): Promise<number> {
    const { data, error } = await this.db.rpc('billing_claim_access_grants', { p_user_id: userId })
    if (error) {
      console.warn('[billing:claim]', error.message)
      return 0
    }
    return typeof data === 'number' ? data : 0
  }
  async createAccessGrant(input: {
    actorUserId: string
    email: string
    planCode: PaidPlanCode
    durationDays: number | null
    reason: string
  }): Promise<{ grantId: string; claimed: boolean }> {
    const { data, error } = await this.db.rpc('billing_create_access_grant', {
      p_actor: input.actorUserId,
      p_email: input.email,
      p_plan: input.planCode,
      p_days: input.durationDays,
      p_reason: input.reason,
    })
    if (error) throw new Error(`access grant creation failed: ${error.message}`)
    const row = (Array.isArray(data) ? data[0] : data) as { grant_id: string; claimed: boolean } | null
    if (!row) throw new Error('access grant creation returned no row')
    return { grantId: row.grant_id, claimed: Boolean(row.claimed) }
  }
  async revokeAccessGrant(input: { actorUserId: string; grantId: string; reason: string }): Promise<void> {
    const { error } = await this.db.rpc('billing_revoke_access_grant', {
      p_actor: input.actorUserId,
      p_grant_id: input.grantId,
      p_reason: input.reason,
    })
    if (error) throw new Error(`access grant revoke failed: ${error.message}`)
  }
  async adminAccessGrants(limit = 100): Promise<AdminAccessGrant[]> {
    const { data, error } = await this.db
      .from('billing_access_grants')
      .select('id, email, plan_code, duration_days, reason, created_at, claimed_at, expires_at, revoked_at')
      .order('created_at', { ascending: false })
      .limit(limit)
    if (error) throw new Error(`access grants list failed: ${error.message}`)
    const now = Date.now()
    return (data ?? []).map((row) => {
      const revokedAt = (row.revoked_at as string | null) ?? undefined
      const claimedAt = (row.claimed_at as string | null) ?? undefined
      const expiresAt = (row.expires_at as string | null) ?? undefined
      const state: AdminAccessGrant['state'] = revokedAt
        ? 'revoked'
        : !claimedAt
          ? 'waiting'
          : expiresAt && Date.parse(expiresAt) <= now
            ? 'expired'
            : 'active'
      return {
        id: String(row.id),
        email: String(row.email),
        planCode: row.plan_code as PaidPlanCode,
        durationDays: row.duration_days == null ? null : Number(row.duration_days),
        reason: String(row.reason),
        createdAt: String(row.created_at),
        claimedAt,
        expiresAt,
        revokedAt,
        state,
      }
    })
  }
  async adminEvents(limit = 50): Promise<AdminBillingEvent[]> {
    const { data, error } = await this.db
      .from('billing_webhook_events')
      .select('id, event_type, processing_status, detail, received_at, processed_at')
      .order('received_at', { ascending: false })
      .limit(limit)
    if (error) throw new Error(`billing events list failed: ${error.message}`)
    return (data ?? []).map((row) => ({
      id: String(row.id),
      eventType: String(row.event_type),
      status: String(row.processing_status),
      detail: (row.detail as string | null) ?? undefined,
      receivedAt: String(row.received_at),
      processedAt: (row.processed_at as string | null) ?? undefined,
    }))
  }

  async adminOverrides(limit = 100): Promise<AdminOverrideSummary[]> {
    const { data, error } = await this.db
      .from('admin_entitlement_overrides')
      .select('id, user_id, feature_key, allowed, limit_value, ends_at, reason, created_at, revoked_at')
      .order('created_at', { ascending: false })
      .limit(limit)
    if (error) throw new Error(`entitlement overrides list failed: ${error.message}`)
    return (data ?? []).map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      featureKey: row.feature_key as FeatureKey,
      allowed: Boolean(row.allowed),
      limitValue: row.limit_value == null ? undefined : Number(row.limit_value),
      endsAt: (row.ends_at as string | null) ?? undefined,
      reason: String(row.reason),
      createdAt: String(row.created_at),
      revokedAt: (row.revoked_at as string | null) ?? undefined,
    }))
  }

  /**
   * Gives a user a plan without payment. `endsAt: null` means no expiry (used
   * for the creator and other complimentary accounts). One manual grant exists
   * per user; assigning again replaces it.
   */
  async assignManualPlan(input: {
    actorUserId: string
    userId: string
    planCode: PaidPlanCode
    endsAt: string | null
    reason: string
  }): Promise<void> {
    const now = new Date().toISOString()
    const { error } = await this.db.from('billing_subscriptions').upsert({
      user_id: input.userId,
      provider: 'manual',
      provider_subscription_id: `manual:${input.userId}`,
      plan_code: input.planCode,
      billing_period: null,
      status: 'active',
      current_period_starts_at: now,
      current_period_ends_at: input.endsAt,
      ended_at: null,
      cancel_at_period_end: false,
      metadata: { reason: input.reason, complimentary: true },
      updated_at: now,
    }, { onConflict: 'provider,provider_subscription_id' })
    if (error) throw new Error(`manual plan assignment failed: ${error.message}`)
    await this.audit({
      actorUserId: input.actorUserId,
      subjectUserId: input.userId,
      action: 'admin_plan_assigned',
      detail: { planCode: input.planCode, endsAt: input.endsAt, reason: input.reason },
    })
  }

  async removeManualPlan(input: {
    actorUserId: string
    userId: string
    reason: string
  }): Promise<void> {
    const now = new Date().toISOString()
    const { error } = await this.db
      .from('billing_subscriptions')
      .update({ status: 'expired', ended_at: now, current_period_ends_at: now, updated_at: now })
      .eq('user_id', input.userId)
      .eq('provider', 'manual')
    if (error) throw new Error(`manual plan removal failed: ${error.message}`)
    await this.audit({
      actorUserId: input.actorUserId,
      subjectUserId: input.userId,
      action: 'admin_manual_plan_removed',
      detail: { reason: input.reason },
    })
  }

  async createOverride(input: {
    actorUserId: string
    userId: string
    featureKey: FeatureKey
    allowed: boolean
    limitValue?: number
    endsAt?: string
    reason: string
  }): Promise<void> {
    const { error } = await this.db.from('admin_entitlement_overrides').insert({
      user_id: input.userId,
      feature_key: input.featureKey,
      allowed: input.allowed,
      limit_value: input.limitValue ?? null,
      ends_at: input.endsAt ?? null,
      reason: input.reason,
      created_by: input.actorUserId,
    })
    if (error) throw new Error(`entitlement override create failed: ${error.message}`)
    await this.audit({
      actorUserId: input.actorUserId,
      subjectUserId: input.userId,
      action: 'admin_entitlement_override_created',
      detail: {
        featureKey: input.featureKey,
        allowed: input.allowed,
        limitValue: input.limitValue,
        endsAt: input.endsAt,
        reason: input.reason,
      },
    })
  }

  async revokeOverride(input: { actorUserId: string; overrideId: string; reason: string }): Promise<void> {
    const now = new Date().toISOString()
    const { data, error } = await this.db
      .from('admin_entitlement_overrides')
      .update({ revoked_at: now, revoked_by: input.actorUserId })
      .eq('id', input.overrideId)
      .is('revoked_at', null)
      .select('user_id, feature_key')
      .maybeSingle()
    if (error) throw new Error(`entitlement override revoke failed: ${error.message}`)
    if (data) {
      await this.audit({
        actorUserId: input.actorUserId,
        subjectUserId: data.user_id,
        action: 'admin_entitlement_override_revoked',
        detail: { overrideId: input.overrideId, featureKey: data.feature_key, reason: input.reason },
      })
    }
  }
}

let cached: BillingStore | null = null

export function getBillingStore(): BillingStore {
  if (cached) return cached
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    throw new BillingStoreConfigurationError('Billing store is not configured.')
  }
  cached = new BillingStore(createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  }))
  return cached
}
