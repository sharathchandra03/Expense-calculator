import 'server-only'
import { RazorpayBillingProvider } from './razorpay'
import type { BillingProvider } from './types'

let provider: BillingProvider | null = null

export function getBillingProvider(): BillingProvider {
  provider ??= new RazorpayBillingProvider()
  return provider
}
