import { z } from 'zod'
import { FEATURE_KEYS } from '@/lib/billing/types'
import { getBillingRequestUser } from '@/lib/billing/server/auth'
import { billingFail, billingJson, billingRateLimited, billingServerError, unauthenticated } from '@/lib/billing/server/http'
import { getBillingStore } from '@/lib/billing/server/store'

export const dynamic = 'force-dynamic'

const Body = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('assign_plus'),
    userId: z.string().uuid(),
    endsAt: z.string().datetime(),
    reason: z.string().trim().min(3).max(500),
  }),
  z.object({
    action: z.literal('remove_manual_plus'),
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
    const [customers, events, overrides] = await Promise.all([
      auth.store.adminCustomers(),
      auth.store.adminEvents(),
      auth.store.adminOverrides(),
    ])
    return billingJson({ customers, events, overrides })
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

    if (body.action === 'assign_plus') {
      if (Date.parse(body.endsAt) <= Date.now()) return billingFail(400, 'invalid_expiry', 'Expiry must be in the future.')
      await auth.store.assignManualPlus({
        actorUserId: auth.user.id,
        userId: body.userId,
        endsAt: body.endsAt,
        reason: body.reason,
      })
    } else if (body.action === 'remove_manual_plus') {
      await auth.store.removeManualPlus({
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
