import { describe, expect, it } from 'vitest'
import { signHmacSha256, verifyHmacSha256, verifyRazorpayCheckoutSignature } from './signatures'

describe('billing signatures', () => {
  it('verifies an exact raw-body webhook signature', () => {
    const raw = '{"event":"subscription.activated"}'
    const signature = signHmacSha256(raw, 'webhook-secret')
    expect(verifyHmacSha256(raw, signature, 'webhook-secret')).toBe(true)
    expect(verifyHmacSha256(`${raw} `, signature, 'webhook-secret')).toBe(false)
  })

  it('uses payment id then the server-stored subscription id for checkout', () => {
    const signature = signHmacSha256('pay_123|sub_server', 'key-secret')
    expect(verifyRazorpayCheckoutSignature({
      paymentId: 'pay_123', storedSubscriptionId: 'sub_server', signature, secret: 'key-secret',
    })).toBe(true)
    expect(verifyRazorpayCheckoutSignature({
      paymentId: 'pay_123', storedSubscriptionId: 'sub_browser_tampered', signature, secret: 'key-secret',
    })).toBe(false)
  })

  it('rejects malformed and empty-secret signatures', () => {
    expect(verifyHmacSha256('body', 'not-hex', 'secret')).toBe(false)
    expect(verifyHmacSha256('body', signHmacSha256('body', 'secret'), '')).toBe(false)
  })
})
