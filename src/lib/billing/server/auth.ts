import 'server-only'
import { createClient } from '@supabase/supabase-js'

export interface BillingRequestUser {
  id: string
  email?: string
  name?: string
}

export async function getBillingRequestUser(req: Request): Promise<BillingRequestUser | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  if (!url || !anon || !token) return null

  const client = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await client.auth.getUser(token)
  if (error || !data.user) return null
  const metadata = data.user.user_metadata as Record<string, unknown> | undefined
  return {
    id: data.user.id,
    email: data.user.email,
    name: typeof metadata?.full_name === 'string' ? metadata.full_name : undefined,
  }
}
