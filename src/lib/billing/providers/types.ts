import type { BillingPeriod, PlanCode } from '../types'

export interface CreateProviderSubscriptionInput {
  userId: string
  email?: string
  planCode: PlanCode
  billingPeriod: BillingPeriod
  providerPlanId: string
  totalCount: number
}

export interface ProviderSubscription {
  id: string
  status: string
  planId: string
  shortUrl?: string
  customerId?: string
  currentStart?: string
  currentEnd?: string
  endedAt?: string
  cancelAtPeriodEnd?: boolean
  notes: Record<string, string>
  rawUpdatedAt?: string
}

export interface BillingProvider {
  readonly name: 'razorpay'
  createSubscription(input: CreateProviderSubscriptionInput): Promise<ProviderSubscription>
  fetchSubscription(id: string): Promise<ProviderSubscription>
  cancelSubscription(id: string, atPeriodEnd: boolean): Promise<ProviderSubscription>
  verifyCheckoutSignature(input: {
    storedSubscriptionId: string
    paymentId: string
    signature: string
  }): boolean
  verifyWebhookSignature(rawBody: string, signature: string): boolean
}
