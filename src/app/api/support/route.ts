import { createHash } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { getBillingRequestUser } from '@/lib/billing/server/auth'
import { billingFail, billingJson, billingServerError } from '@/lib/billing/server/http'

export const dynamic = 'force-dynamic'

const MAX_BODY_BYTES = 6 * 1024 * 1024
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024

const Attachment = z.object({
  id: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  name: z.string().min(1).max(120),
  type: z.enum(ALLOWED_MIME as [string, ...string[]]),
  data: z.string().startsWith('data:'),
})

const Body = z.object({
  id: z.string().regex(/^PF-[A-Z0-9]{5}$/),
  guestId: z.string().regex(/^guest_[A-Za-z0-9-]{8,64}$/).optional(),
  category: z.enum(['bug', 'issue', 'feature_request', 'question', 'feedback']),
  subject: z.string().trim().min(3).max(160),
  description: z.string().max(10_000).optional(),
  stepsToReproduce: z.string().max(5_000).optional(),
  expectedBehaviour: z.string().max(2_000).optional(),
  actualBehaviour: z.string().max(2_000).optional(),
  problemToSolve: z.string().max(2_000).optional(),
  suggestion: z.string().max(5_000).optional(),
  rating: z.number().int().min(1).max(5).optional(),
  priority: z.enum(['low', 'medium', 'high', 'critical']).default('medium'),
  diagnostics: z.record(z.string(), z.unknown()).default({}),
  attachments: z.array(Attachment).max(3).default([]),
})

function admin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Support storage is not configured.')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

function decode(dataUrl: string, expectedType: string): Buffer | null {
  const match = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl)
  if (!match || match[1].toLowerCase() !== expectedType) return null
  const bytes = Buffer.from(match[2], 'base64')
  return bytes.length > 0 && bytes.length <= MAX_ATTACHMENT_BYTES ? bytes : null
}

/** Magic-number check so a mislabelled file cannot be stored as an image. */
function looksLikeImage(bytes: Buffer, type: string): boolean {
  if (type === 'image/png') return bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  if (type === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8
  if (type === 'image/gif') return bytes.subarray(0, 3).toString('ascii') === 'GIF'
  if (type === 'image/webp') return bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  return false
}

export async function POST(req: Request) {
  const declared = Number(req.headers.get('content-length') ?? 0)
  if (declared > MAX_BODY_BYTES) return billingFail(413, 'too_large', 'The ticket is too large.')
  const text = await req.text()
  if (text.length > MAX_BODY_BYTES) return billingFail(413, 'too_large', 'The ticket is too large.')

  let json: unknown
  try { json = JSON.parse(text) } catch { return billingFail(400, 'invalid_json', 'Invalid request body.') }
  const parsed = Body.safeParse(json)
  if (!parsed.success) return billingFail(400, 'invalid_request', 'The support ticket is not valid.')
  const ticket = parsed.data

  try {
    const user = await getBillingRequestUser(req)
    if (!user && !ticket.guestId) return billingFail(400, 'invalid_request', 'A guest identifier is required.')
    const db = admin()

    // Shared, database-backed rate limit (works across serverless instances).
    const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
    const subject = user?.id ?? `${ticket.guestId}|${forwarded}`
    const keyHash = createHash('sha256').update(subject).digest('hex')
    const { data: allowed, error: limitError } = await db.rpc('consume_support_submission', {
      p_key_hash: keyHash, p_limit: user ? 10 : 5, p_window_minutes: 60,
    })
    if (limitError) throw new Error(limitError.message)
    if (allowed === false) return billingFail(429, 'rate_limited', 'Too many support requests. Please try again later.')

    const owner = user?.id ?? ticket.guestId!
    const stored: Array<{ name: string; type: string; size: number; path: string }> = []
    for (const attachment of ticket.attachments) {
      const bytes = decode(attachment.data, attachment.type)
      if (!bytes || !looksLikeImage(bytes, attachment.type)) {
        return billingFail(400, 'invalid_attachment', 'An attachment is not a supported image under 2 MB.')
      }
      const safeName = attachment.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80)
      const path = `${owner}/${ticket.id}/${attachment.id}-${safeName}`
      const { error } = await db.storage.from('support-attachments').upload(path, bytes, {
        contentType: attachment.type, upsert: false,
      })
      // A retry after a partial failure may find the object already present.
      if (error && !/already exists|Duplicate/i.test(error.message)) throw new Error(error.message)
      stored.push({ name: attachment.name, type: attachment.type, size: bytes.length, path })
    }

    const { error } = await db.from('support_tickets').upsert({
      id: ticket.id,
      user_id: user?.id ?? null,
      user_email: user?.email ?? null,
      guest_id: user ? null : ticket.guestId,
      category: ticket.category,
      subject: ticket.subject,
      description: ticket.description ?? null,
      steps_to_reproduce: ticket.stepsToReproduce ?? null,
      expected_behaviour: ticket.expectedBehaviour ?? null,
      actual_behaviour: ticket.actualBehaviour ?? null,
      problem_to_solve: ticket.problemToSolve ?? null,
      suggestion: ticket.suggestion ?? null,
      rating: ticket.rating ?? null,
      attachments: stored,
      diagnostics: ticket.diagnostics,
      priority: ticket.priority,
    }, { onConflict: 'id', ignoreDuplicates: true })
    if (error) throw new Error(error.message)
    return billingJson({ received: true, id: ticket.id }, 201)
  } catch (error) {
    return billingServerError('support', error)
  }
}
