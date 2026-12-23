import { getBillingRequestUser } from '@/lib/billing/server/auth'
import { getBillingStore, isBillingStoreConfigured } from '@/lib/billing/server/store'
import { billingFail, billingJson, billingRateLimited, billingServerError, unauthenticated } from '@/lib/billing/server/http'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const user = await getBillingRequestUser(req)
  if (!user) return unauthenticated()
  if (billingRateLimited(`trial:${user.id}`, 3, 60 * 60_000)) {
    return billingFail(429, 'rate_limited', 'Too many trial requests. Please try again later.')
  }
  if (!isBillingStoreConfigured()) {
    return billingFail(503, 'billing_not_configured', 'Trials are not configured yet.')
  }
  try {
    await getBillingStore().startTrial(user.id, user.email)
    return billingJson({ started: true }, 201)
  } catch (error) {
    const message = error instanceof Error ? error.message.toLowerCase() : ''
    if (message.includes('trial already used') || message.includes('paid access already exists')) {
      return billingFail(409, 'trial_not_available', 'This account is not eligible for another trial.')
    }
    return billingServerError('trial', error)
  }
}
