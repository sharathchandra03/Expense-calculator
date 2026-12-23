import 'server-only'
import type { BillingPeriod } from '../types'

export type BillingMode = 'off' | 'test' | 'live'

export class BillingConfigurationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BillingConfigurationError'
  }
}

export function billingMode(): BillingMode {
  const value = process.env.PENNYFLOW_BILLING_MODE?.trim().toLowerCase()
  return value === 'test' || value === 'live' ? value : 'off'
}

export function entitlementEnforcementRequested(): boolean {
  return process.env.PENNYFLOW_ENTITLEMENTS_ENFORCED === 'true'
}

export function razorpayConfig() {
  const mode = billingMode()
  const keyId = process.env.RAZORPAY_KEY_ID?.trim() ?? ''
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim() ?? ''
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim() ?? ''
  const plans: Record<BillingPeriod, string> = {
    monthly: process.env.RAZORPAY_PLAN_PLUS_MONTHLY_ID?.trim() ?? '',
    annual: process.env.RAZORPAY_PLAN_PLUS_ANNUAL_ID?.trim() ?? '',
  }

  const configured = mode !== 'off' && Boolean(keyId && keySecret && webhookSecret && plans.monthly && plans.annual)
  if (mode === 'test' && keyId && !keyId.startsWith('rzp_test_')) {
    throw new BillingConfigurationError('Test billing mode requires a Razorpay test key.')
  }
  if (mode === 'live' && keyId && !keyId.startsWith('rzp_live_')) {
    throw new BillingConfigurationError('Live billing mode requires a Razorpay live key.')
  }

  return { mode, keyId, keySecret, webhookSecret, plans, configured }
}

export function requireRazorpayConfig() {
  const config = razorpayConfig()
  if (!config.configured) {
    throw new BillingConfigurationError('Billing is not configured for this environment.')
  }
  return config
}
