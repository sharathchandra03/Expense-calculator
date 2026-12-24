import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { getBillingProvider } from '@/lib/billing/providers'
import { getBillingRequestUser } from '@/lib/billing/server/auth'
import { billingFail, billingJson, billingRateLimited, billingServerError, unauthenticated } from '@/lib/billing/server/http'
import { getBillingStore, isBillingStoreConfigured } from '@/lib/billing/server/store'
import { getProvider } from '@/lib/fin/providers/registry'
import { getConsentStore } from '@/lib/fin/server/store'

export const dynamic = 'force-dynamic'

const Body = z.object({ confirmation: z.literal('DELETE') })
const ACTIVE_PROVIDER_STATES = new Set(['incomplete', 'authenticated', 'trialing', 'active', 'past_due', 'paused'])

function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Account deletion storage is not configured.')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

function attachmentPaths(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const path = (item as { path?: unknown }).path
    return typeof path === 'string' && path.length > 0 && !path.includes('..') ? [path] : []
  })
}

/**
 * Permanently delete an authenticated PennyFlow account.
 *
 * External renewals and financial consents are stopped first. Database/storage
 * cleanup and auth deletion are idempotent, so an interrupted request can be
 * retried without creating a second charge or resurrecting data.
 */
export async function DELETE(request: Request) {
  const user = await getBillingRequestUser(request)
  if (!user) return unauthenticated()
  if (billingRateLimited(`account-delete:${user.id}`, 3, 60 * 60_000)) {
    return billingFail(429, 'rate_limited', 'Too many deletion attempts. Please wait before trying again.')
  }
  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return billingFail(400, 'confirmation_required', 'Type the required deletion confirmation.')

  try {
    // Stop every provider-managed renewal, not merely the subscription that
    // currently supplies entitlement access.
    if (isBillingStoreConfigured()) {
      const store = getBillingStore()
      const subscriptions = await store.subscriptions(user.id)
      const managed = subscriptions.filter(subscription =>
        subscription.provider === 'razorpay'
        && Boolean(subscription.providerSubscriptionId)
        && ACTIVE_PROVIDER_STATES.has(subscription.status),
      )
      for (const subscription of managed) {
        const remote = await getBillingProvider().cancelSubscription(subscription.providerSubscriptionId!, false)
        await store.updateSubscription(user.id, subscription.id, {
          status: remote.status === 'cancelled' ? 'cancelled' : 'expired',
          cancelAtPeriodEnd: false,
          cancelledAt: new Date().toISOString(),
          endedAt: remote.endedAt ?? new Date().toISOString(),
          currentPeriodEndsAt: remote.currentEnd ?? new Date().toISOString(),
        })
      }
      await store.audit({
        actorUserId: user.id,
        subjectUserId: user.id,
        action: 'account_deletion_started',
        detail: { providerSubscriptionsCancelled: managed.length },
      })
    }

    // Revoke each live financial consent before deleting its local registry.
    const consentStore = getConsentStore()
    const consents = await consentStore.list(user.id)
    for (const consent of consents) {
      if (consent.status === 'active' || consent.status === 'awaiting_consent') {
        await getProvider(consent.provider).revokeConsent(consent.providerConsentRef)
      }
      await consentStore.remove(user.id, consent.id)
    }

    const admin = adminClient()

    // Remove private support objects before their metadata rows disappear.
    const { data: tickets, error: ticketsReadError } = await admin
      .from('support_tickets')
      .select('attachments')
      .eq('user_id', user.id)
    if (ticketsReadError) throw new Error(`Support cleanup failed: ${ticketsReadError.message}`)
    const paths = (tickets ?? []).flatMap(ticket => attachmentPaths(ticket.attachments))
    for (let index = 0; index < paths.length; index += 100) {
      const { error } = await admin.storage.from('support-attachments').remove(paths.slice(index, index + 100))
      if (error) throw new Error(`Support attachment cleanup failed: ${error.message}`)
    }
    const { error: ticketDeleteError } = await admin.from('support_tickets').delete().eq('user_id', user.id)
    if (ticketDeleteError) throw new Error(`Support ticket cleanup failed: ${ticketDeleteError.message}`)

    // Explicit deletion makes the operation work even before auth cascades run.
    const { error: backupDeleteError } = await admin.from('user_backups').delete().eq('user_id', user.id)
    if (backupDeleteError && backupDeleteError.code !== '42P01') {
      throw new Error(`Cloud backup cleanup failed: ${backupDeleteError.message}`)
    }
    const { error: legacyDeleteError } = await admin.from('user_data').delete().eq('user_id', user.id)
    if (legacyDeleteError) throw new Error(`Legacy cloud cleanup failed: ${legacyDeleteError.message}`)

    const { error: authDeleteError } = await admin.auth.admin.deleteUser(user.id, false)
    if (authDeleteError) throw new Error(`Account identity cleanup failed: ${authDeleteError.message}`)

    return billingJson({ deleted: true })
  } catch (error) {
    return billingServerError('account-delete', error)
  }
}
