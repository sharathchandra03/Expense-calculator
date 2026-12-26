import { z } from 'zod'
import { FEATURE_KEYS } from '@/lib/billing/types'
import { getBillingRequestUser } from '@/lib/billing/server/auth'
import { billingFail, billingJson, billingRateLimited, billingServerError, unauthenticated } from '@/lib/billing/server/http'
import { getBillingStore } from '@/lib/billing/server/store'

export const dynamic = 'force-dynamic'

const Body = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('assign_plan'),
    userId: z.string().uuid(),
    planCode: z.enum(['plus', 'pro']),
    /** Omit for access with no expiry (creator and complimentary accounts). */
    endsAt: z.string().datetime().optional(),
    reason: z.string().trim().min(3).max(500),
  }),
  z.object({
    action: z.literal('grant_access'),
    email: z.string().trim().toLowerCase().email().max(254),
    planCode: z.enum(['plus', 'pro']),
    /** 7, 14, 30 or any 1-365; null means no expiry. Counted from the person's first sign-in. */
    durationDays: z.number().int().min(1).max(365).nullable(),
    reason: z.string().trim().min(3).max(500),
  }),
  z.object({
    action: z.literal('revoke_grant'),
    grantId: z.string().uuid(),
    reason: z.string().trim().min(3).max(500),
  }),
  z.object({
    action: z.literal('remove_manual_plan'),
    userId: z.string().uuid(),
    reason: z.string().trim().min(3).max(500),
  }),
  z.object({
    action: z.literal('create_override'),
    userId: z.string().uuid(),
    featureKey: z.enum(FEATURE_KEYS),
    allowed: z.boolean(),
    limitValue: z.number().int().min(0).optional(),
    endsAt: z.string().datetime().optional(),
    reason: z.string().trim().min(3).max(500),
  }),
  z.object({
    action: z.literal('revoke_override'),
    overrideId: z.string().uuid(),
    reason: z.string().trim().min(3).max(500),
  }),
])

async function admin(req: Request, write = false) {
  const user = await getBillingRequestUser(req)
  if (!user) return { response: unauthenticated() }
  const store = getBillingStore()
  if (!await store.isAdmin(user.id, write)) {
    return { response: billingFail(403, 'forbidden', 'Billing administrator access is required.') }
  }
  return { user, store }
}

export async function GET(req: Request) {
  try {
    const auth = await admin(req)
    if ('response' in auth) return auth.response
    const [customers, events, overrides, grants] = await Promise.all([
      auth.store.adminCustomers(),
      auth.store.adminEvents(),
      auth.store.adminOverrides(),
      auth.store.adminAccessGrants(),
    ])
    return billingJson({ customers, events, overrides, grants })
  } catch (error) {
    return billingServerError('admin:list', error)
  }
}

export async function POST(req: Request) {
  try {
    const auth = await admin(req, true)
    if ('response' in auth) return auth.response
    if (billingRateLimited(`billing-admin:${auth.user.id}`, 30)) {
      return billingFail(429, 'rate_limited', 'Too many administrative changes. Please wait a moment.')
    }
    const parsed = Body.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return billingFail(400, 'invalid_request', 'Invalid administrative request.')
    const body = parsed.data

    if (body.action === 'grant_access') {
      const result = await auth.store.createAccessGrant({
        actorUserId: auth.user.id,
        email: body.email,
        planCode: body.planCode,
        durationDays: body.durationDays,
        reason: body.reason,
      })
      return billingJson({ updated: true, claimed: result.claimed, grantId: result.grantId })
    } else if (body.action === 'revoke_grant') {
      await auth.store.revokeAccessGrant({ actorUserId: auth.user.id, grantId: body.grantId, reason: body.reason })
    } else if (body.action === 'assign_plan') {
      if (body.endsAt && Date.parse(body.endsAt) <= Date.now()) return billingFail(400, 'invalid_expiry', 'Expiry must be in the future.')
      await auth.store.assignManualPlan({
        actorUserId: auth.user.id,
        userId: body.userId,
        planCode: body.planCode,
        endsAt: body.endsAt ?? null,
        reason: body.reason,
      })
    } else if (body.action === 'remove_manual_plan') {
      await auth.store.removeManualPlan({
        actorUserId: auth.user.id,
        userId: body.userId,
        reason: body.reason,
      })
    } else if (body.action === 'create_override') {
      if (body.endsAt && Date.parse(body.endsAt) <= Date.now()) return billingFail(400, 'invalid_expiry', 'Expiry must be in the future.')
      await auth.store.createOverride({
        actorUserId: auth.user.id,
        userId: body.userId,
        featureKey: body.featureKey,
        allowed: body.allowed,
        limitValue: body.limitValue,
        endsAt: body.endsAt,
        reason: body.reason,
      })
    } else {
      await auth.store.revokeOverride({
        actorUserId: auth.user.id,
        overrideId: body.overrideId,
        reason: body.reason,
      })
    }

    return billingJson({ updated: true })
  } catch (error) {
    return billingServerError('admin:mutate', error)
  }
}
