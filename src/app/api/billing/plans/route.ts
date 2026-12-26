import { publicPlans } from '@/lib/billing/catalog'
import { billingMode, entitlementEnforcementRequested, razorpayConfig } from '@/lib/billing/server/config'
import { billingJson } from '@/lib/billing/server/http'
import { getBillingStore, isBillingStoreConfigured } from '@/lib/billing/server/store'

export const dynamic = 'force-dynamic'

export async function GET() {
  const mode = billingMode()
  let checkoutConfigured = false
  let databaseEnforcement = false
  try {
    checkoutConfigured = razorpayConfig().configured
    if (isBillingStoreConfigured()) databaseEnforcement = await getBillingStore().enforcementEnabled()
  } catch {
    checkoutConfigured = false
    databaseEnforcement = false
  }
  return billingJson({
    plans: publicPlans(),
    trialDays: 14,
    mode,
    checkoutConfigured,
    enforcementEnabled: mode !== 'off' && entitlementEnforcementRequested() && databaseEnforcement,
    // True when the server can read plan records (SUPABASE_SERVICE_ROLE_KEY is set). No secret is exposed.
    serverStorage: isBillingStoreConfigured(),
  })
}
