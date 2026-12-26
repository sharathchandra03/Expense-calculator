import { z } from 'zod'
import { PAID_PLANS, PLAN_CATALOG, PLAN_RANK } from '@/lib/billing/catalog'
import { getBillingProvider } from '@/lib/billing/providers'
import { getBillingRequestUser } from '@/lib/billing/server/auth'
import { requireRazorpayConfig } from '@/lib/billing/server/config'
import { billingFail, billingJson, billingRateLimited, billingServerError, unauthenticated } from '@/lib/billing/server/http'
import { getBillingStore, isBillingStoreConfigured } from '@/lib/billing/server/store'
import { chooseManagedSubscription } from '@/lib/billing/status'

export const dynamic = 'force-dynamic'

const Body = z.object({
  planCode: z.enum(PAID_PLANS as ['plus', 'pro']),
  billingPeriod: z.enum(['monthly', 'annual']),
})

export async function POST(req: Request) {
  const user = await getBillingRequestUser(req)
  if (!user) return unauthenticated()
  if (billingRateLimited(`checkout:${user.id}`, 5, 10 * 60_000)) {
    return billingFail(429, 'rate_limited', 'Too many checkout attempts. Please wait before trying again.')
  }
  const parsed = Body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return billingFail(400, 'invalid_request', 'Choose a valid plan and billing period.')
  if (!isBillingStoreConfigured()) return billingFail(503, 'billing_not_configured', 'Billing storage is not configured yet.')

  try {
    const config = requireRazorpayConfig()
    const store = getBillingStore()
    await store.upsertCustomer(user.id, user.email)
    const existing = await store.subscriptions(user.id)
    const effective = chooseManagedSubscription(existing)
    const planCode = parsed.data.planCode
    // Moving up (Plus to Pro) is allowed. The same or a lower plan is not.
    if (effective && PLAN_RANK[effective.planCode] >= PLAN_RANK[planCode]
      && ['trialing', 'active', 'past_due', 'paused'].includes(effective.status)) {
      return billingFail(409, 'already_subscribed', `${PLAN_CATALOG[effective.planCode].name} is already active on this account.`)
    }

    const recentIncomplete = existing.find((subscription) =>
      subscription.provider === 'razorpay'
      && Boolean(subscription.providerSubscriptionId)
      && (subscription.status === 'incomplete' || subscription.status === 'authenticated')
      && subscription.billingPeriod === parsed.data.billingPeriod
      && Date.now() - Date.parse(subscription.createdAt) < 20 * 60_000,
    )
    if (recentIncomplete?.providerSubscriptionId) {
      return billingJson({
        keyId: config.keyId,
        subscriptionId: recentIncomplete.providerSubscriptionId,
        planCode,
        billingPeriod: parsed.data.billingPeriod,
        price: PLAN_CATALOG[planCode][parsed.data.billingPeriod].india,
      })
    }

    const provider = getBillingProvider()
    const providerSubscription = await provider.createSubscription({
      userId: user.id,
      email: user.email,
      planCode,
      billingPeriod: parsed.data.billingPeriod,
      providerPlanId: config.plans[planCode][parsed.data.billingPeriod],
      totalCount: parsed.data.billingPeriod === 'monthly' ? 120 : 10,
    })

    try {
      await store.createPendingSubscription({
        userId: user.id,
        providerSubscriptionId: providerSubscription.id,
        planCode,
        billingPeriod: parsed.data.billingPeriod,
        providerStatus: providerSubscription.status,
        currentPeriodStartsAt: providerSubscription.currentStart,
        currentPeriodEndsAt: providerSubscription.currentEnd,
        shortUrl: providerSubscription.shortUrl,
      })
    } catch (storageError) {
      await provider.cancelSubscription(providerSubscription.id, false).catch(() => undefined)
      throw storageError
    }

    await store.audit({
      actorUserId: user.id,
      subjectUserId: user.id,
      action: 'checkout_created',
      detail: { provider: 'razorpay', planCode, billingPeriod: parsed.data.billingPeriod },
    })

    return billingJson({
      keyId: config.keyId,
      subscriptionId: providerSubscription.id,
      planCode,
      billingPeriod: parsed.data.billingPeriod,
      price: PLAN_CATALOG[planCode][parsed.data.billingPeriod].india,
    }, 201)
  } catch (error) {
    return billingServerError('checkout', error)
  }
}
