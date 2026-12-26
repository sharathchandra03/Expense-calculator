'use client'
import { useEffect, useState } from 'react'
import { useAuth } from '@/providers/AuthProvider'
import { isOperatorEmail } from '@/lib/admin-config'
import { isSupabaseConfigured, supabase } from '@/lib/supabase'

const cache = new Map<string, boolean>()

/**
 * True when the signed-in account may use the Support inbox. Decided by the
 * server (support_admins, via is_support_operator()); the optional email
 * allowlist in NEXT_PUBLIC_OPERATOR_EMAILS only shows the menu sooner.
 */
/** `null` while the server check is still running. */
export function useSupportOperator(): boolean | null {
  const { user } = useAuth()
  const byEmail = isOperatorEmail(user?.email)
  const [state, setState] = useState<{ id: string; ok: boolean } | null>(null)
  useEffect(() => {
    if (!user || !isSupabaseConfigured || cache.has(user.id)) return
    let active = true
    supabase.rpc('is_support_operator').then(({ data, error }) => {
      const ok = !error && data === true
      cache.set(user.id, ok)
      if (active) setState({ id: user.id, ok })
    })
    return () => { active = false }
  }, [user])
  if (!user) return false
  if (byEmail) return true
  const known = cache.get(user.id) ?? (state?.id === user.id ? state.ok : undefined)
  if (known === undefined) return isSupabaseConfigured ? null : false
  return known
}
