import { z } from 'zod'
import { getBillingProvider } from '@/lib/billing/providers'
import { getBillingRequestUser } from '@/lib/billing/server/auth'
import { requireRazorpayConfig } from '@/lib/billing/server/config'
import { billingFail, billingJson, billingRateLimited, billingServerError, unauthenticated } from '@/lib/billing/server/http'
import { getBillingStore } from '@/lib/billing/server/store'
import { providerStatusToInternal } from '@/lib/billing/webhook'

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
    const expectedPlanId = local.billingPeriod ? config.plans[local.billingPeriod] : undefined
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
        ? 'Plus is active.'
        : 'Payment was verified. PennyFlow is waiting for final provider confirmation.',
    })
  } catch (error) {
    return billingServerError('verify', error)
  }
}
