import { createHmac, timingSafeEqual } from 'node:crypto'

function safeEqualHex(expected: string, received: string): boolean {
  if (!/^[a-f0-9]+$/i.test(received)) return false
  const expectedBytes = Buffer.from(expected, 'hex')
  const receivedBytes = Buffer.from(received, 'hex')
  return expectedBytes.length === receivedBytes.length && timingSafeEqual(expectedBytes, receivedBytes)
}

export function signHmacSha256(message: string, secret: string): string {
  return createHmac('sha256', secret).update(message).digest('hex')
}

export function verifyHmacSha256(message: string, signature: string, secret: string): boolean {
  if (!secret) return false
  return safeEqualHex(signHmacSha256(message, secret), signature)
}

export function verifyRazorpayCheckoutSignature(input: {
  paymentId: string
  storedSubscriptionId: string
  signature: string
  secret: string
}): boolean {
  return verifyHmacSha256(
    `${input.paymentId}|${input.storedSubscriptionId}`,
    input.signature,
    input.secret,
  )
}
