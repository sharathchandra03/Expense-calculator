import { describe, expect, it } from 'vitest'
import { normalizeRazorpayRefundWebhook, normalizeRazorpayWebhook, providerStatusToInternal } from './webhook'

describe('Razorpay webhook normalization', () => {
  it('normalizes an activated subscription and charge', () => {
    const event = normalizeRazorpayWebhook({
      providerEventId: 'evt-1',
      payloadHash: 'hash',
      payload: {
        event: 'subscription.charged',
        created_at: 1798027200,
        payload: {
          subscription: { entity: {
            id: 'sub_123', status: 'active', customer_id: 'cust_1',
            current_start: 1798027200, current_end: 1800705600,
            cancel_at_cycle_end: false,
          } },
          payment: { entity: {
            id: 'pay_123', invoice_id: 'inv_1', amount: 12900,
            currency: 'INR', status: 'captured', created_at: 1798027200,
            amount_refunded: 0,
          } },
        },
      },
    })
    expect(event.providerSubscriptionId).toBe('sub_123')
    expect(event.internalStatus).toBe('active')
    expect(event.providerPaymentId).toBe('pay_123')
    expect(event.amountMinor).toBe(12900)
    expect(event.gracePeriodEndsAt).toBeUndefined()
  })

  it('adds a three-day grace window to pending charges', () => {
    const event = normalizeRazorpayWebhook({
      providerEventId: 'evt-2',
      payloadHash: 'hash',
      receivedAt: new Date('2026-12-23T12:00:00.000Z'),
      payload: {
        event: 'subscription.pending',
        payload: { subscription: { entity: { id: 'sub_123', status: 'pending' } } },
      },
    })
    expect(event.internalStatus).toBe('past_due')
    expect(event.gracePeriodEndsAt).toBe('2026-12-26T12:00:00.000Z')
  })

  it('normalizes refund events without requiring a subscription entity', () => {
    const event = normalizeRazorpayRefundWebhook({
      providerEventId: 'evt-refund',
      payloadHash: 'hash',
      receivedAt: new Date('2026-12-23T12:00:00.000Z'),
      payload: {
        event: 'refund.processed',
        payload: {
          payment: { entity: { id: 'pay_123', amount_refunded: 12900 } },
          refund: { entity: { id: 'rfnd_1', payment_id: 'pay_123', amount: 12900 } },
        },
      },
    })
    expect(event.providerPaymentId).toBe('pay_123')
    expect(event.refundAmountMinor).toBe(12900)
    expect(event.totalRefundedAmountMinor).toBe(12900)
  })

  it('rejects malformed provider events', () => {
    expect(() => normalizeRazorpayWebhook({
      providerEventId: 'evt-bad', payloadHash: 'hash', payload: { event: 'subscription.active' },
    })).toThrow(/subscription entity/i)
  })

  it('maps terminal and recovery states deliberately', () => {
    expect(providerStatusToInternal('halted')).toBe('expired')
    expect(providerStatusToInternal('cancelled')).toBe('cancelled')
    expect(providerStatusToInternal('resumed')).toBe('active')
    expect(providerStatusToInternal('active', 'refund.processed')).toBe('refunded')
  })
})
