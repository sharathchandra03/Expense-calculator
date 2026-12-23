import { z } from 'zod'
import { getBillingProvider } from '@/lib/billing/providers'
import { getBillingRequestUser } from '@/lib/billing/server/auth'
import { billingFail, billingJson, billingRateLimited, billingServerError, unauthenticated } from '@/lib/billing/server/http'
import { getBillingStore } from '@/lib/billing/server/store'
import { chooseEffectiveSubscription } from '@/lib/billing/status'
import { providerStatusToInternal } from '@/lib/billing/webhook'

export const dynamic = 'force-dynamic'

const Body = z.object({ action: z.literal('cancel'), atPeriodEnd: z.boolean().default(true) })

export async function POST(req: Request) {
  const user = await getBillingRequestUser(req)
  if (!user) return unauthenticated()
  if (billingRateLimited(`manage:${user.id}`, 10, 10 * 60_000)) {
    return billingFail(429, 'rate_limited', 'Too many plan changes. Please wait before trying again.')
  }
  const parsed = Body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return billingFail(400, 'invalid_request', 'Invalid subscription action.')

  try {
    const store = getBillingStore()
    const effective = chooseEffectiveSubscription(await store.subscriptions(user.id))
    if (!effective?.providerSubscriptionId || effective.provider !== 'razorpay') {
      return billingFail(409, 'not_provider_managed', 'This access grant is not a cancellable provider subscription.')
    }
    const remote = await getBillingProvider().cancelSubscription(effective.providerSubscriptionId, parsed.data.atPeriodEnd)
    await store.updateSubscription(user.id, effective.id, {
      status: providerStatusToInternal(remote.status),
      currentPeriodStartsAt: remote.currentStart,
      currentPeriodEndsAt: remote.currentEnd,
      cancelAtPeriodEnd: remote.cancelAtPeriodEnd ?? parsed.data.atPeriodEnd,
      endedAt: remote.endedAt,
    })
    await store.audit({
      actorUserId: user.id,
      subjectUserId: user.id,
      action: 'cancellation_requested',
      detail: { atPeriodEnd: parsed.data.atPeriodEnd },
    })
    return billingJson({
      cancelled: remote.status === 'cancelled' || Boolean(remote.cancelAtPeriodEnd),
      atPeriodEnd: remote.cancelAtPeriodEnd ?? parsed.data.atPeriodEnd,
      currentPeriodEndsAt: remote.currentEnd,
    })
  } catch (error) {
    return billingServerError('manage', error)
  }
}
