'use client'

import React, { createContext, useContext, useState, useEffect } from 'react'
import { supabase, isSupabaseConfigured, checkSupabaseReachable } from '@/lib/supabase'
import { db } from '@/db/schema'
import { User, Session } from '@supabase/supabase-js'

interface AuthContextType {
  user: User | null
  session: Session | null
  loading: boolean
  isConfigured: boolean
  /** null = not yet checked, true/false = reachability of the Supabase project. */
  reachable: boolean | null
  signInWithGoogle: () => Promise<{ error?: string }>
  signOut: () => Promise<void>
  checkReachability: () => Promise<boolean>
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  session: null,
  loading: true,
  isConfigured: false,
  reachable: null,
  signInWithGoogle: async () => ({}),
  signOut: async () => {},
  checkReachability: async () => false,
})

/**
 * Clear all local user data (IndexedDB + localStorage preferences).
 * Called on sign-out so the next user gets a clean slate.
 * Auth-related keys (supabase session) are handled by supabase.auth.signOut().
 */
async function clearLocalUserData() {
  try {
    // Keep one canonical cleanup boundary so newly added tables cannot leak into
    // the next account on the same browser.
    await db.transaction('rw', db.tables, async () => {
      for (const table of db.tables) await table.clear()
    })
  } catch (error) {
    throw new Error(`Could not clear local user data: ${error instanceof Error ? error.message : 'unknown error'}`)
  }

  // Remove every PennyFlow user preference, including future keys. Supabase's
  // auth session is cleared by auth.signOut before this runs.
  const keysToRemove: string[] = []
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (key && (key.startsWith('finance-os-') || key.startsWith('pennyflow-'))) keysToRemove.push(key)
  }
  keysToRemove.forEach((key) => localStorage.removeItem(key))

  // Authenticated API responses must never survive an account switch.
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: 'CLEAR_USER_CACHES' })
    if ('caches' in window) {
      const names = await caches.keys()
      await Promise.all(names.map((name) => caches.delete(name)))
    }
  } catch {
    // Cache cleanup is defense-in-depth; API responses are also excluded by sw.js.
  }
}

/**
 * Remove OAuth artifacts (?code=, ?state=, #access_token=...) from the URL
 * after the session has been established, without triggering a navigation.
 * Preserves any legitimate app params (e.g. ?tab=, ?action=).
 */
function cleanOAuthParamsFromUrl() {
  try {
    const url = new URL(window.location.href)
    const oauthParams = ['code', 'state', 'error', 'error_description', 'provider_token']
    let changed = false
    oauthParams.forEach((p) => {
      if (url.searchParams.has(p)) {
        url.searchParams.delete(p)
        changed = true
      }
    })
    // Implicit-flow tokens land in the hash fragment.
    if (url.hash && /access_token|refresh_token|expires_in/.test(url.hash)) {
      url.hash = ''
      changed = true
    }
    if (changed) {
      window.history.replaceState({}, '', url.toString())
    }
  } catch {
    // Non-fatal — URL cleanup is cosmetic.
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [reachable, setReachable] = useState<boolean | null>(null)

  const checkReachability = async (): Promise<boolean> => {
    const ok = await checkSupabaseReachable()
    setReachable(ok)
    return ok
  }

  useEffect(() => {
    if (!isSupabaseConfigured) {
      // No credentials — run fully local, don't attempt any auth calls.
      setLoading(false)
      setReachable(false)
      return
    }

    // In the background, confirm the configured project is actually online.
    // If it's not (deleted/paused project, typo'd URL, or offline), the UI
    // can warn the user instead of bouncing them to a dead login page.
    checkSupabaseReachable().then(setReachable)

    // Get initial session. With detectSessionInUrl + PKCE, the client
    // exchanges the OAuth `?code=` here before resolving the session.
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session)
      setUser(session?.user ?? null)
      setLoading(false)
      if (session) cleanOAuthParamsFromUrl()
    }).catch(() => {
      // A failed getSession (e.g. dead project) shouldn't hang the app.
      setLoading(false)
    })

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session)
      setUser(session?.user ?? null)
      setLoading(false)
      if (session) cleanOAuthParamsFromUrl()
    })

    return () => subscription.unsubscribe()
  }, [])

  const signInWithGoogle = async (): Promise<{ error?: string }> => {
    if (!isSupabaseConfigured) {
      return { error: 'Cloud sync is not configured. Missing Supabase credentials.' }
    }

    // Verify the project is reachable BEFORE redirecting, so we don't send the
    // user to a dead domain (the DNS_PROBE_FINISHED_NXDOMAIN screen).
    const ok = await checkSupabaseReachable()
    setReachable(ok)
    if (!ok) {
      return {
        error:
          'Can\'t reach the cloud server. The Supabase project may be paused, deleted, or the URL is misconfigured. Your data is still saved locally.',
      }
    }

    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        // Return to a clean origin so the OAuth code param doesn't collide
        // with the app's own ?tab= / ?action= handling.
        redirectTo: window.location.origin,
        queryParams: {
          access_type: 'offline',
          prompt: 'consent',
        },
      },
    })
    if (error) {
      return { error: error.message }
    }
    // On success the browser redirects to Google; nothing else to do here.
    return {}
  }

  const signOut = async () => {
    // Never clear a finance database until at least one recoverable backup has
    // completed. Plus users try cloud first; Free users automatically receive a
    // local backup file because cloud writes may be unavailable by design.
    let backedUp = false
    if (user) {
      const { SyncService } = await import('@/services/SyncService')
      const cloud = await SyncService.pushToCloud(user.id).catch(() => ({ success: false }))
      backedUp = cloud.success
    }
    if (!backedUp) {
      const { DataExportService } = await import('@/services/DataExportService')
      const local = await DataExportService.downloadFullBackup().catch(() => ({ success: false }))
      backedUp = local.success
    }
    if (!backedUp) throw new Error('Sign-out stopped because PennyFlow could not create a safety backup.')

    if (isSupabaseConfigured) {
      const { error } = await supabase.auth.signOut()
      if (error) throw new Error(`Could not sign out: ${error.message}`)
    }

    await clearLocalUserData()
    setUser(null)
    setSession(null)
    window.location.reload()
  }

  return (
    <AuthContext.Provider value={{ user, session, loading, isConfigured: isSupabaseConfigured, reachable, signInWithGoogle, signOut, checkReachability }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
