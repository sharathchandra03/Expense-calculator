import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { getBillingRequestUser } from '@/lib/billing/server/auth'
import { billingFail, billingJson, billingRateLimited, billingServerError } from '@/lib/billing/server/http'

/**
 * Status and replies for the caller's own support tickets.
 * A ticket is returned only when it belongs to the signed-in user, or when
 * the request names both the ticket ID and the guest ID that created it.
 */
export const dynamic = 'force-dynamic'

const Body = z.object({
  tickets: z.array(z.object({
    id: z.string().regex(/^PF-[A-Z0-9]{5}$/),
    guestId: z.string().regex(/^guest_[A-Za-z0-9-]{8,64}$/).optional(),
  })).min(1).max(50),
})

function admin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Support storage is not configured.')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return billingFail(400, 'invalid_request', 'Invalid request.')
  try {
    const user = await getBillingRequestUser(req)
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
    if (billingRateLimited(`support-updates:${user?.id ?? ip}`, 30)) {
      return billingFail(429, 'rate_limited', 'Too many requests. Please try again shortly.')
    }
    const ids = [...new Set(parsed.data.tickets.map(t => t.id))]
    const guestOf = new Map(parsed.data.tickets.filter(t => t.guestId).map(t => [t.id, t.guestId!]))
    const db = admin()
    const { data: rows, error } = await db
      .from('support_tickets')
      .select('id, status, updated_at, user_id, guest_id')
      .in('id', ids)
    if (error) throw new Error(error.message)
    const owned = (rows ?? []).filter(r =>
      (user && r.user_id === user.id)
      || (r.guest_id && guestOf.get(r.id) === r.guest_id))
    if (!owned.length) return billingJson({ tickets: [] })
    const { data: replies, error: replyError } = await db
      .from('support_ticket_replies')
      .select('id, ticket_id, body, created_at')
      .in('ticket_id', owned.map(r => r.id))
      .order('created_at', { ascending: true })
    if (replyError) throw new Error(replyError.message)
    return billingJson({
      tickets: owned.map(r => ({
        id: r.id,
        status: r.status,
        updatedAt: r.updated_at,
        replies: (replies ?? []).filter(x => x.ticket_id === r.id).map(x => ({ id: x.id, body: x.body, createdAt: x.created_at })),
      })),
    })
  } catch (error) {
    return billingServerError('support-updates', error)
  }
}
