import { getBillingRequestUser } from '@/lib/billing/server/auth'
import { getBillingSummary } from '@/lib/billing/server/entitlements'
import { billingJson, billingServerError, entitlementFailure, unauthenticated } from '@/lib/billing/server/http'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const user = await getBillingRequestUser(req)
  if (!user) return unauthenticated()
  try {
    return billingJson({ summary: await getBillingSummary(user.id, user.email) })
  } catch (error) {
    return entitlementFailure(error) ?? billingServerError('summary', error)
  }
}
