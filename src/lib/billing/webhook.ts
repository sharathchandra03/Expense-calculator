import type { BillingSubscriptionStatus } from './types'
import type { NormalizedProviderEvent, NormalizedRefundEvent } from './server/store'

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function bool(value: unknown): boolean {
  return value === true || value === 1
}

function isoSeconds(value: unknown): string | undefined {
  const seconds = number(value)
  return seconds === undefined ? undefined : new Date(seconds * 1000).toISOString()
}

export function providerStatusToInternal(status: string, eventType?: string): BillingSubscriptionStatus {
  if (eventType?.includes('refund')) return 'refunded'
  switch (status) {
    case 'authenticated': return 'authenticated'
    case 'active':
    case 'resumed': return 'active'
    case 'pending': return 'past_due'
    case 'paused': return 'paused'
    case 'cancelled': return 'cancelled'
    case 'completed': return 'completed'
    case 'halted':
    case 'expired': return 'expired'
    case 'created':
    default: return 'incomplete'
  }
}

export function normalizeRazorpayWebhook(input: {
  payload: unknown
  providerEventId: string
  payloadHash: string
  receivedAt?: Date
}): NormalizedProviderEvent {
  const root = object(input.payload)
  const eventType = text(root?.event)
  const payload = object(root?.payload)
  const subscription = object(object(payload?.subscription)?.entity)
  if (!eventType || !subscription) throw new Error('Webhook is missing a subscription entity.')

  const providerSubscriptionId = text(subscription.id)
  if (!providerSubscriptionId) throw new Error('Webhook is missing a subscription id.')

  const eventCreatedAt = isoSeconds(root?.created_at) ?? (input.receivedAt ?? new Date()).toISOString()
  const providerStatus = text(subscription.status) ?? eventType.split('.').at(-1) ?? 'created'
  const internalStatus = providerStatusToInternal(providerStatus, eventType)
  const payment = object(object(payload?.payment)?.entity)
  const refund = object(object(payload?.refund)?.entity)
  const eventMs = Date.parse(eventCreatedAt)
  const gracePeriodEndsAt = internalStatus === 'past_due'
    ? new Date(eventMs + 3 * 24 * 60 * 60 * 1000).toISOString()
    : undefined

  return {
    providerEventId: input.providerEventId,
    eventType,
    eventCreatedAt,
    payloadHash: input.payloadHash,
    providerSubscriptionId,
    internalStatus,
    currentPeriodStartsAt: isoSeconds(subscription.current_start),
    currentPeriodEndsAt: isoSeconds(subscription.current_end),
    gracePeriodEndsAt,
    cancelAtPeriodEnd: bool(subscription.cancel_at_cycle_end),
    cancelledAt: isoSeconds(subscription.cancelled_at),
    endedAt: isoSeconds(subscription.ended_at),
    providerCustomerId: text(subscription.customer_id),
    providerPaymentId: text(payment?.id) ?? text(refund?.payment_id),
    providerInvoiceId: text(payment?.invoice_id),
    amountMinor: number(payment?.amount) ?? number(refund?.amount),
    currency: text(payment?.currency) ?? text(refund?.currency),
    paymentStatus: text(payment?.status) ?? (refund ? 'refunded' : undefined),
    paymentOccurredAt: isoSeconds(payment?.created_at) ?? isoSeconds(refund?.created_at),
    refundedAmountMinor: number(payment?.amount_refunded) ?? number(refund?.amount) ?? 0,
  }
}

export function normalizeRazorpayRefundWebhook(input: {
  payload: unknown
  providerEventId: string
  payloadHash: string
  receivedAt?: Date
}): NormalizedRefundEvent {
  const root = object(input.payload)
  const eventType = text(root?.event)
  const payload = object(root?.payload)
  const payment = object(object(payload?.payment)?.entity)
  const refund = object(object(payload?.refund)?.entity)
  const providerPaymentId = text(payment?.id) ?? text(refund?.payment_id)
  const refundAmountMinor = number(refund?.amount) ?? 0
  if (!eventType || !providerPaymentId || refundAmountMinor <= 0) {
    throw new Error('Refund webhook is missing payment or amount data.')
  }
  return {
    providerEventId: input.providerEventId,
    eventType,
    eventCreatedAt: isoSeconds(root?.created_at) ?? (input.receivedAt ?? new Date()).toISOString(),
    payloadHash: input.payloadHash,
    providerPaymentId,
    refundAmountMinor,
    totalRefundedAmountMinor: number(payment?.amount_refunded),
  }
}
