import { z } from 'zod'
import { getBillingProvider } from '@/lib/billing/providers'
import { getBillingRequestUser } from '@/lib/billing/server/auth'
import { requireRazorpayConfig } from '@/lib/billing/server/config'
import { billingFail, billingJson, billingRateLimited, billingServerError, unauthenticated } from '@/lib/billing/server/http'
import { getBillingStore } from '@/lib/billing/server/store'
import { providerStatusToInternal } from '@/lib/billing/webhook'
import { PLAN_CATALOG, PLAN_RANK, isPaidPlan } from '@/lib/billing/catalog'

export const dynamic = 'force-dynamic'

const Body = z.object({
  razorpayPaymentId: z.string().min(4).max(100),
  razorpaySubscriptionId: z.string().min(4).max(100),
  razorpaySignature: z.string().regex(/^[a-f0-9]+$/i).max(256),
})

export async function POST(req: Request) {
  const user = await getBillingRequestUser(req)
  if (!user) return unauthenticated()
  if (billingRateLimited(`verify:${user.id}`, 10)) {
    return billingFail(429, 'rate_limited', 'Too many verification attempts. Please wait a moment.')
  }
  const parsed = Body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return billingFail(400, 'invalid_request', 'The checkout response is invalid.')

  try {
    const store = getBillingStore()
    const local = await store.subscriptionByProviderId(user.id, parsed.data.razorpaySubscriptionId)
    if (!local?.providerSubscriptionId) return billingFail(404, 'subscription_not_found', 'Subscription not found.')

    const provider = getBillingProvider()
    const valid = provider.verifyCheckoutSignature({
      storedSubscriptionId: local.providerSubscriptionId,
      paymentId: parsed.data.razorpayPaymentId,
      signature: parsed.data.razorpaySignature,
    })
    if (!valid) return billingFail(400, 'invalid_signature', 'Payment verification failed.')

    const remote = await provider.fetchSubscription(local.providerSubscriptionId)
    const config = requireRazorpayConfig()
    const expectedPlanId = local.billingPeriod && isPaidPlan(local.planCode)
      ? config.plans[local.planCode][local.billingPeriod]
      : undefined
    if (!expectedPlanId || remote.planId !== expectedPlanId) {
      return billingFail(409, 'plan_mismatch', 'The provider subscription does not match this plan.')
    }

    const status = providerStatusToInternal(remote.status)
    await store.updateSubscription(user.id, local.id, {
      status,
      currentPeriodStartsAt: remote.currentStart,
      currentPeriodEndsAt: remote.currentEnd,
      cancelAtPeriodEnd: remote.cancelAtPeriodEnd,
      endedAt: remote.endedAt,
    })
    // Upgrading (for example Plus to Pro): stop the lower plan's renewal so the
    // customer is never billed for both. Access for the new plan is already
    // confirmed above; a failure here is logged and can be fixed by cancelling manually.
    if (status === 'active') {
      const others = (await store.subscriptions(user.id)).filter((row) =>
        row.id !== local.id
        && row.provider === 'razorpay'
        && Boolean(row.providerSubscriptionId)
        && ['authenticated', 'trialing', 'active', 'past_due', 'paused'].includes(row.status)
        && PLAN_RANK[row.planCode] < PLAN_RANK[local.planCode])
      for (const old of others) {
        try {
          const cancelled = await provider.cancelSubscription(old.providerSubscriptionId!, false)
          await store.updateSubscription(user.id, old.id, {
            status: providerStatusToInternal(cancelled.status),
            currentPeriodEndsAt: cancelled.currentEnd,
            cancelAtPeriodEnd: false,
            endedAt: cancelled.endedAt ?? new Date().toISOString(),
          })
          await store.audit({ actorUserId: user.id, subjectUserId: user.id, action: 'plan_upgrade_cancelled_previous', detail: { from: old.planCode, to: local.planCode } })
        } catch (cancelError) {
          console.error('[billing:upgrade-cancel]', cancelError instanceof Error ? cancelError.message : 'cancel failed')
        }
      }
    }
    await store.audit({
      actorUserId: user.id,
      subjectUserId: user.id,
      action: 'checkout_signature_verified',
      detail: { provider: 'razorpay', providerStatus: remote.status },
    })

    return billingJson({
      verified: true,
      active: status === 'active',
      status,
      message: status === 'active'
        ? `${PLAN_CATALOG[local.planCode].name} is active.`
        : 'Payment was verified. PennyFlow is waiting for final provider confirmation.',
    })
  } catch (error) {
    return billingServerError('verify', error)
  }
}
