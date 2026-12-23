import 'server-only'
import { requireRazorpayConfig } from '../server/config'
import { verifyHmacSha256, verifyRazorpayCheckoutSignature } from '../signatures'
import type {
  BillingProvider,
  CreateProviderSubscriptionInput,
  ProviderSubscription,
} from './types'

interface RazorpaySubscriptionEntity {
  id: string
  status: string
  plan_id: string
  short_url?: string
  customer_id?: string | null
  current_start?: number | null
  current_end?: number | null
  ended_at?: number | null
  cancel_at_cycle_end?: boolean
  notes?: Record<string, string | number | null>
  updated_at?: number
  created_at?: number
}

function iso(seconds?: number | null): string | undefined {
  return typeof seconds === 'number' ? new Date(seconds * 1000).toISOString() : undefined
}

function normalize(entity: RazorpaySubscriptionEntity): ProviderSubscription {
  const notes = Object.fromEntries(
    Object.entries(entity.notes ?? {}).map(([key, value]) => [key, value == null ? '' : String(value)]),
  )
  return {
    id: entity.id,
    status: entity.status,
    planId: entity.plan_id,
    shortUrl: entity.short_url,
    customerId: entity.customer_id ?? undefined,
    currentStart: iso(entity.current_start),
    currentEnd: iso(entity.current_end),
    endedAt: iso(entity.ended_at),
    cancelAtPeriodEnd: entity.cancel_at_cycle_end,
    notes,
    rawUpdatedAt: iso(entity.updated_at ?? entity.created_at),
  }
}

export class RazorpayBillingProvider implements BillingProvider {
  readonly name = 'razorpay' as const

  private async request(path: string, init: RequestInit = {}): Promise<RazorpaySubscriptionEntity> {
    const config = requireRazorpayConfig()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15_000)
    try {
      const response = await fetch(`https://api.razorpay.com/v1${path}`, {
        ...init,
        cache: 'no-store',
        signal: controller.signal,
        headers: {
          Authorization: `Basic ${Buffer.from(`${config.keyId}:${config.keySecret}`).toString('base64')}`,
          'Content-Type': 'application/json',
          ...init.headers,
        },
      })
      const body = await response.json().catch(() => null) as RazorpaySubscriptionEntity | { error?: { description?: string } } | null
      if (!response.ok) {
        const description = body && 'error' in body ? body.error?.description : undefined
        throw new Error(`Razorpay request failed (${response.status})${description ? `: ${description}` : ''}`)
      }
      if (!body || !('id' in body)) throw new Error('Razorpay returned an invalid subscription response.')
      return body
    } finally {
      clearTimeout(timer)
    }
  }

  async createSubscription(input: CreateProviderSubscriptionInput): Promise<ProviderSubscription> {
    const entity = await this.request('/subscriptions', {
      method: 'POST',
      body: JSON.stringify({
        plan_id: input.providerPlanId,
        total_count: input.totalCount,
        quantity: 1,
        customer_notify: 1,
        notes: {
          pennyflow_user_id: input.userId,
          pennyflow_plan_code: input.planCode,
          pennyflow_billing_period: input.billingPeriod,
          pennyflow_email: input.email ?? '',
        },
      }),
    })
    return normalize(entity)
  }

  async fetchSubscription(id: string): Promise<ProviderSubscription> {
    return normalize(await this.request(`/subscriptions/${encodeURIComponent(id)}`))
  }

  async cancelSubscription(id: string, atPeriodEnd: boolean): Promise<ProviderSubscription> {
    return normalize(await this.request(`/subscriptions/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ cancel_at_cycle_end: atPeriodEnd ? 1 : 0 }),
    }))
  }

  verifyCheckoutSignature(input: { storedSubscriptionId: string; paymentId: string; signature: string }): boolean {
    const { keySecret } = requireRazorpayConfig()
    return verifyRazorpayCheckoutSignature({ ...input, secret: keySecret })
  }

  verifyWebhookSignature(rawBody: string, signature: string): boolean {
    const { webhookSecret } = requireRazorpayConfig()
    return verifyHmacSha256(rawBody, signature, webhookSecret)
  }
}
